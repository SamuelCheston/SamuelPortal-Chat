package portal

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestAnswerShadowRehearsalPreservesTheRules(t *testing.T) {
	const question = "这个组件无法读到标签时会怎样？"
	var classifierCalls atomic.Int64
	var version atomic.Value
	version.Store("frozen-model-v1")
	var candidate atomic.Value
	candidate.Store(answerHigh)
	sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		classifierCalls.Add(1)
		var request map[string]string
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request["question"] != question || len(request) != 1 {
			t.Errorf("unexpected classifier input: %v, %v", request, err)
		}
		if version.Load() == "simulate-timeout" {
			<-r.Context().Done()
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"version": version.Load(), "tier": candidate.Load(), "gray": true, "confidence": .52,
		})
	}))
	defer sidecar.Close()
	answer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request modelRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request.Model != "rules-answer" {
			t.Errorf("unexpected rules endpoint call: %v, %v", request, err)
		}
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"rule reply\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
	}))
	defer answer.Close()
	config := fixtureConfig(t)
	config.Mock = false
	config.Chat = target{BaseURL: answer.URL, Model: "rules-answer"}
	config.AnswerRouting = answerRoutingConfig{
		Mode: "shadow", SigningKey: strings.Repeat("k", 32), High: target{BaseURL: answer.URL, Model: "high"},
		ShadowURL: sidecar.URL, ShadowVersion: "frozen-model-v1",
	}
	runSnapshot := func(entry snapshotInput) *answerDecision {
		t.Helper()
		input, err := json.Marshal(entry)
		if err != nil {
			t.Fatal(err)
		}
		var out strings.Builder
		if err := Snapshots(t.Context(), config, strings.NewReader(string(input)), &out, true); err != nil {
			t.Fatal(err)
		}
		var result snapshot
		if err := json.Unmarshal([]byte(out.String()), &result); err != nil {
			t.Fatal(err)
		}
		return result.Result.AnswerRouting
	}
	run := func(question string) *answerDecision {
		return runSnapshot(snapshotInput{ID: "shadow", Question: question, Locale: "zh-CN"})
	}
	actual := run(question)
	if actual.Tier != answerStandard || actual.Shadow == nil || actual.Shadow.Tier != answerHigh ||
		actual.Shadow.RulesTier != answerStandard || !actual.Shadow.Gray || classifierCalls.Load() != 1 ||
		actual.ActiveRehearsal == nil || *actual.ActiveRehearsal != (rehearsedAnswer{answerHigh, "model-classifier"}) {
		t.Fatalf("unexpected shadow result: %+v", actual)
	}
	focused := run(healthQuestion)
	if focused.Tier != answerLow || focused.Shadow != nil || classifierCalls.Load() != 1 ||
		focused.ActiveRehearsal == nil || *focused.ActiveRehearsal != (rehearsedAnswer{answerLow, "focused"}) {
		t.Fatalf("hard rule tried classifier: %+v", focused)
	}
	version.Store("another-model")
	if decision := run(question); decision.Tier != answerStandard || decision.Shadow.FallbackReason != "version-mismatch" ||
		*decision.ActiveRehearsal != (rehearsedAnswer{answerStandard, "default"}) {
		t.Fatalf("version mismatch did not preserve rules: %+v", decision)
	}
	version.Store("simulate-timeout")
	if decision := run(question); decision.Tier != answerStandard || decision.Shadow.FallbackReason != "timeout" {
		t.Fatalf("timeout did not preserve rules: %+v", decision)
	}
	service := fixtureServer(t, config)
	response := post(t, service, payload(t, question, nil), "zh-CN")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "rule reply") || classifierCalls.Load() != 3 {
		t.Fatalf("live chat called shadow or changed the answer: HTTP %d, %s", response.Code, response.Body)
	}
	candidate.Store(answerLow)
	local := []reference{{DocumentID: "local-sample", Content: "Local evidence."}}
	remote := []reference{{DocumentID: "web-sample", Content: "Remote evidence."}}
	dropped := []reference{{DocumentID: "web-sample", Content: " "}}
	receipt := config.AnswerRouting.seal("test-conversation", answerHigh)
	for _, test := range []struct {
		name, version, receipt string
		evidence               []reference
		want                   rehearsedAnswer
	}{
		{"local evidence", "frozen-model-v1", "", local, rehearsedAnswer{answerLow, "model-classifier"}},
		{"retained remote evidence", "frozen-model-v1", "", remote, rehearsedAnswer{answerHigh, "remote-evidence"}},
		{"discarded remote evidence", "frozen-model-v1", "", dropped, rehearsedAnswer{answerLow, "model-classifier"}},
		{"valid T2 receipt", "frozen-model-v1", receipt, local, rehearsedAnswer{answerHigh, "conversation-floor"}},
		{"wrong conversation receipt", "frozen-model-v1", config.AnswerRouting.seal("other", answerHigh), local, rehearsedAnswer{answerLow, "model-classifier"}},
		{"sidecar fallback", "another-model", "", remote, rehearsedAnswer{answerStandard, "default"}},
		{"sidecar fallback with T2 receipt", "another-model", receipt, local, rehearsedAnswer{answerHigh, "conversation-floor"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			version.Store(test.version)
			decision := runSnapshot(snapshotInput{Question: question, Evidence: &test.evidence,
				ConversationID: "test-conversation", RouteReceipt: test.receipt})
			if decision.Tier != answerStandard || decision.ActiveRehearsal == nil || *decision.ActiveRehearsal != test.want {
				t.Fatalf("unexpected decision: %+v, rehearsal = %v", decision, decision.ActiveRehearsal)
			}
		})
	}
	config.AnswerRouting.ShadowURL = "http://192.0.2.1:1234"
	if _, err := New(config); err == nil {
		t.Fatal("non-loopback classifier endpoint was accepted")
	}
	config.AnswerRouting.ShadowURL = ""
	service = fixtureServer(t, config)
	if result := service.shadowAnswer(context.Background(), question, answerStandard); result.FallbackReason != "unconfigured" {
		t.Fatalf("missing classifier result: %+v", result)
	}
}
