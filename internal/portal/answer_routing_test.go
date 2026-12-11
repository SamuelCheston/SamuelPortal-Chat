package portal

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAnswerRoutingRulesAndReceipt(t *testing.T) {
	config := fixtureConfig(t)
	config.AnswerRouting = answerRoutingConfig{Mode: "rules", SigningKey: strings.Repeat("k", 32)}
	service := fixtureServer(t, config)
	corpus, err := loadCorpus(service.config.DataRoot)
	if err != nil {
		t.Fatal(err)
	}
	entry := func(question string) message {
		return message{Role: "user", Parts: []part{{Type: "text", Text: question}}}
	}
	focused := func(conversation answerConversation, questions ...message) *answerDecision {
		return service.prepare(context.Background(), corpus, questions, healthQuestion, "en", "",
			preparationOptions{offline: true, conversation: conversation}).AnswerRouting
	}

	receipt := config.AnswerRouting.seal("thread-a", answerHigh)
	for _, tt := range []struct {
		name         string
		conversation answerConversation
		history      []message
		want         answerTier
		source       string
	}{
		{"focused", answerConversation{}, nil, answerLow, "new"},
		{"receipt", answerConversation{"thread-a", receipt}, nil, answerHigh, "receipt"},
		{"other-thread", answerConversation{"thread-b", receipt}, nil, answerLow, "new"},
		{"tampered", answerConversation{"thread-a", strings.Replace(receipt, "T2", "T1", 1)}, nil, answerLow, "new"},
		{"replay", answerConversation{}, []message{entry("What is the latest release of Armorial-Core?")}, answerHigh, "replayed"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got := focused(tt.conversation, append(tt.history, entry(healthQuestion))...)
			if got.Tier != tt.want || got.HistorySource != tt.source || got.PreTier != answerLow {
				t.Fatalf("decision = %+v", got)
			}
		})
	}

	decision := &answerDecision{Tier: answerStandard, PreTier: answerStandard}
	decision.applyEvidence([]reference{{DocumentID: "generated-armorial.api"}})
	if decision.Tier != answerStandard {
		t.Fatal("snapshot evidence raised the tier")
	}
	decision.applyEvidence([]reference{{DocumentID: "web-candidate"}})
	if decision.Tier != answerHigh {
		t.Fatal("selected remote evidence did not raise the tier")
	}
}

func TestAnswerRoutingStreamingFallback(t *testing.T) {
	for _, tt := range []struct {
		name      string
		code      int
		sse       string
		wantCalls []string
		wantTiers []string
		wantError bool
	}{
		{"temporary HTTP error", 503, "", []string{"low", "high"}, []string{"T0", "T2"}, false},
		{"empty stream", 200, "data: [DONE]\n\n", []string{"low", "high"}, []string{"T0", "T2"}, false},
		{"blank stream", 200, "data: {\"choices\":[{\"delta\":{\"content\":\"  \"}}]}\n\ndata: [DONE]\n\n", []string{"low", "high"}, []string{"T0", "T2"}, false},
		{"upstream stream rejection", 200, "data: {\"error\":{\"code\":\"content_policy_violation\"}}\n\n", []string{"low"}, []string{"T0"}, true},
		{"terminal HTTP error", 401, "", []string{"low"}, []string{"T0"}, true},
		{"broken after delta", 200, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\ndata: broken\n\n", []string{"low"}, []string{"T0"}, true},
		{"content filter", 200, "data: {\"choices\":[{\"finish_reason\":\"content_filter\"}]}\n\ndata: [DONE]\n\n", []string{"low"}, []string{"T0"}, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var mu sync.Mutex
			var calls []string
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var input modelRequest
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Error(err)
				}
				mu.Lock()
				calls = append(calls, input.Model)
				mu.Unlock()
				if input.Model == "low" {
					w.WriteHeader(tt.code)
					fmt.Fprint(w, tt.sse)
					return
				}
				fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"high answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
			}))
			defer upstream.Close()

			config := fixtureConfig(t)
			config.Mock = false
			config.Chat = target{BaseURL: upstream.URL, Model: "standard"}
			config.AnswerRouting = answerRoutingConfig{
				Mode: "rules", SigningKey: strings.Repeat("k", 32),
				Low: target{BaseURL: upstream.URL, Model: "low"}, High: target{BaseURL: upstream.URL, Model: "high"},
			}
			service := fixtureServer(t, config)
			body := func(receipt string) []byte {
				raw, err := json.Marshal(map[string]any{
					"conversationId": "thread-a", "answerRouteReceipt": receipt,
					"messages": []message{{ID: "question", Role: "user", Parts: []part{{Type: "text", Text: healthQuestion}}}},
				})
				if err != nil {
					t.Fatal(err)
				}
				return raw
			}
			response := post(t, service, body(""), "en")
			events, done := eventsFrom(t, response.Body)
			var tiers []string
			var receipt string
			var streamError bool
			for _, value := range events {
				switch value["type"] {
				case "data-answer-route":
					data := value["data"].(map[string]any)
					tiers = append(tiers, data["tier"].(string))
					receipt = data["receipt"].(string)
				case "error":
					streamError = true
				}
			}
			mu.Lock()
			actualCalls := slices.Clone(calls)
			mu.Unlock()
			if response.Code != http.StatusOK || !done || streamError != tt.wantError ||
				!slices.Equal(tiers, tt.wantTiers) || !slices.Equal(actualCalls, tt.wantCalls) {
				t.Fatalf("events = %#v, upstream calls = %v", events, actualCalls)
			}
			if len(tt.wantTiers) == 2 {
				next := post(t, service, body(receipt), "en")
				if !strings.Contains(next.Body.String(), "high answer") || service.answerRouting.Fallbacks != 1 {
					t.Fatalf("confirmed high tier did not survive the next turn: %s", next.Body)
				}
				mu.Lock()
				defer mu.Unlock()
				if !slices.Equal(calls, []string{"low", "high", "high"}) {
					t.Fatalf("next turn called %v", calls)
				}
			}
		})
	}
}

func TestCancelBeforeTextSkipsHighTarget(t *testing.T) {
	low := make(chan struct{})
	high := make(chan struct{}, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input modelRequest
		_ = json.NewDecoder(r.Body).Decode(&input)
		if input.Model == "high" {
			high <- struct{}{}
			return
		}
		close(low)
		<-r.Context().Done()
	}))
	defer upstream.Close()
	config := fixtureConfig(t)
	config.Mock = false
	config.Chat = target{BaseURL: upstream.URL, Model: "low"}
	config.AnswerRouting = answerRoutingConfig{Mode: "rules", SigningKey: strings.Repeat("k", 32),
		High: target{BaseURL: upstream.URL, Model: "high"}}
	service := fixtureServer(t, config)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	request := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/chat", bytes.NewReader(payload(t, healthQuestion, nil)))
	finished := make(chan struct{})
	go func() {
		service.ServeHTTP(httptest.NewRecorder(), request)
		close(finished)
	}()
	select {
	case <-low:
	case <-time.After(3 * time.Second):
		t.Fatal("low target was never called")
	}
	cancel()
	select {
	case <-finished:
	case <-time.After(3 * time.Second):
		t.Fatal("request did not stop")
	}
	select {
	case <-high:
		t.Fatal("canceled request reached the high target")
	default:
	}
}
