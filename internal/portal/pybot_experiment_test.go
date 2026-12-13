package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestPyBotExperimentRoutesOnceAndKeepsAllOutputs(t *testing.T) {
	var shellCalls, otherCalls atomic.Int32
	var variant atomic.Value
	variant.Store("stop")
	text := strings.Repeat("😀甲\n", 110_000)
	shell := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		shellCalls.Add(1)
		var input struct {
			Model           string
			Messages        []modelMessage
			PyBotExperiment pyBotExperimentOptions `json:"pybot_experiment"`
		}
		var raw json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
			t.Error(err)
		}
		if err := json.Unmarshal(raw, &input); err != nil {
			t.Error(err)
		}
		for _, field := range []string{`"tools"`, `"tool_choice"`, `"max_tokens"`, `"max_completion_tokens"`, `"stop"`} {
			if strings.Contains(string(raw), field) {
				t.Errorf("unexpected field %s in %s", field, raw)
			}
		}
		if !input.PyBotExperiment.Debug || !input.PyBotExperiment.FAQ {
			t.Errorf("incorrect experiment flags: %+v", input)
		}
		if strings.Contains(input.Messages[len(input.Messages)-1].Content, "分流到") {
			t.Error("standalone PyBot request was not converted to a greeting")
		}
		write := func(delta event, reason string) {
			line, _ := json.Marshal(event{"choices": []event{{"delta": delta, "finish_reason": reason}}})
			fmt.Fprintf(w, "data: %s\n\n", line)
		}
		write(event{"pybot_faq": event{"text": "FAQ answer", "fragment": 0}}, "")
		write(event{"pybot_round": event{"round": 1, "area": "meta", "selected": 0}}, "")
		if variant.Load() == "interrupted" {
			write(event{"tool_calls": []event{{"name": "escalate_model"}}, "content": "partial"}, "")
			return
		}
		for count, runes := 0, []rune(text); len(runes) != 0; count++ {
			n := min(len(runes), 2048)
			chunk := string(runes[:n])
			write(event{"pybot_round": event{"round": 1, "area": "candidate", "candidate": 0, "fragment": count, "text": chunk}, "content": chunk}, "")
			runes = runes[n:]
		}
		write(event{}, "stop")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer shell.Close()
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { otherCalls.Add(1) }))
	defer other.Close()

	config := fixtureConfig(t)
	config.Mock = false
	config.AnswerRouting = answerRoutingConfig{
		PyBotOnly: true, PyBotFAQ: true, Debug: true, Mode: "rules", SigningKey: strings.Repeat("test", 8),
		PyBot: target{Model: "pybot", BaseURL: shell.URL},
	}
	config.Chat = target{BaseURL: other.URL, Model: "chat"}
	config.Research = config.Chat
	config.ResearchAgent = true
	config.SummaryToken = "configured"
	portal := fixtureServer(t, config)

	cases := []struct {
		question, effort string
		tier             answerTier
	}{
		{"你好", "low", answerLow}, {"你好", "high", answerLow},
		{"分流到 PyBot", "high", answerLow}, {"为什么？", "low", answerLow},
		{"为什么？", "high", answerStandard}, {healthQuestion, "high", answerLow},
		{"What is the latest release of Armorial-Core?", "low", answerHigh},
	}
	call := func(question, effort string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(event{
			"messages":        []event{{"id": "q", "role": "user", "parts": []event{{"type": "text", "text": question}}}},
			"reasoningEffort": effort, "conversationId": "test-thread", "streamPyBotEscalation": true,
		})
		req := httptest.NewRequest("POST", "/api/chat", strings.NewReader(string(body)))
		// Isolate scenarios from the HTTP rate limiter.
		req.RemoteAddr = fmt.Sprintf("192.0.2.%d:50000", shellCalls.Load()+1)
		w := httptest.NewRecorder()
		portal.ServeHTTP(w, req)
		return w
	}
	for _, item := range cases {
		w := call(item.question, item.effort)
		if w.Code != 200 || w.Header().Get("X-Portal-PyBot-Only") != "true" {
			t.Fatalf("%q: HTTP %d - %.500s", item.question, w.Code, w.Body.String())
		}
		var output, candidate strings.Builder
		var faq, selected string
		finish := 0
		err := scanSSE(w.Body, func(data string) error {
			if data == "[DONE]" {
				return nil
			}
			var chunk struct {
				Type, Delta string
				Data        struct{ Kind, Model, Text, Area string }
			}
			if err := json.Unmarshal([]byte(data), &chunk); err != nil {
				return err
			}
			switch chunk.Type {
			case "data-pybot-debug":
				if chunk.Data.Kind == "route" {
					selected = chunk.Data.Model
				}
			case "data-pybot-faq":
				faq += chunk.Data.Text
			case "data-pybot-round":
				if chunk.Data.Area == "candidate" {
					candidate.WriteString(chunk.Data.Text)
				}
			case "text-delta":
				output.WriteString(chunk.Delta)
			case "finish":
				finish++
			case "data-pybot-escalation":
				t.Error("unexpected escalation")
			}
			return nil
		})
		if err != nil || faq != "FAQ answer" || selected != pyBotExperimentModels[item.tier] || output.String() != text || candidate.String() != text || finish != 1 {
			t.Fatalf("%q: model=%q FAQ=%q content bytes=%d candidate bytes=%d finish=%d error=%v",
				item.question, selected, faq, output.Len(), candidate.Len(), finish, err)
		}
	}
	variant.Store("interrupted")
	response := call("A plain question about gardening", "high")
	for _, fragment := range []string{"FAQ answer", "data-pybot-round", "partial", "unexpected-tool-call", "incomplete", "[DONE]"} {
		if !strings.Contains(response.Body.String(), fragment) {
			t.Errorf("partial response lacks %q", fragment)
		}
	}
	w := httptest.NewRecorder()
	portal.ServeHTTP(w, httptest.NewRequest("POST", "/api/chat", strings.NewReader(`{"purpose":"summary"}`)))
	if w.Code != 503 || w.Header().Get("X-Portal-Summary-State") != "disabled" {
		t.Errorf("summary not disabled: %d %s", w.Code, w.Body.String())
	}
	if otherCalls.Load() != 0 || shellCalls.Load() != int32(len(cases)+1) {
		t.Errorf("requests: PyBot=%d other=%d", shellCalls.Load(), otherCalls.Load())
	}
}

func TestPyBotExperimentStartsWithoutLocalProjects(t *testing.T) {
	config := fixtureConfig(t)
	config.Mock = false
	config.DataRoot = t.TempDir()
	config.AnswerRouting = answerRoutingConfig{
		PyBotOnly: true, Mode: "rules", SigningKey: strings.Repeat("test", 8),
		PyBot: target{Model: "pybot", BaseURL: "http://127.0.0.1:2801/v1"},
	}
	service, err := newServer(config)
	if err != nil {
		t.Fatal(err)
	}
	question := "Compare Vicar and Armorial-Core"
	messages := []message{{Role: "user", Parts: []part{{Type: "text", Text: question}}}}
	decision := service.experimentDecision(messages, question, "high", answerConversation{}, false)
	if decision.Tier != answerStandard || decision.Reason != "references-unavailable" {
		t.Fatalf("degraded route = %+v", decision)
	}
}
