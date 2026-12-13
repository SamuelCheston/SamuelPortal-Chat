package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPyBotFAQRoutedHTTP(t *testing.T) {
	const faqHit = `{"role":"assistant","content":"FAQ answer"}`
	const faqMiss = `{"role":"assistant","content":null,"tool_calls":[{"id":"call_1","type":"function","function":{"name":"escalate_model","arguments":"{}"}}]}`
	const invalidCall = `{"role":"assistant","content":null,"tool_calls":[{"id":"call_1","type":"function","function":{"name":"escalate_model","arguments":"{\"tier\":2}"}}]}`
	const pyBotPrefix = "当前消息已分流到 pybot。\n\n"
	const standardPrefix = "当前消息已分流到 standard。\n\n"
	const escalationPrefix = pyBotPrefix + "escalate_model called\n\n"
	for _, tc := range []struct {
		name, reply, outcome, finish string
		wantAnswer, prefix           string
		llmFallback                  bool
		wantFallback                 int
		streamEscalation             bool
		reasoning                    string
	}{
		{"hit", faqHit, "answered", "stop", "FAQ answer", "", false, 0, false, ""},
		{"miss", faqMiss, "faq-miss", "tool_calls", "standard answer", "", false, 0, false, ""},
		{"invalid call", invalidCall, "invalid-tool", "tool_calls", "standard answer", "", false, 1, false, ""},
		{"truncated hit", faqHit, "truncated", "length", "standard answer", standardPrefix, false, 1, false, ""},
		{"filtered hit", faqHit, "filtered", "content_filter", "standard answer", standardPrefix, false, 1, false, ""},
		{"unfinished escalation", faqMiss, "invalid-tool", "stop", "standard answer", standardPrefix, false, 1, true, ""},
		{"debug hit", faqHit, "answered", "", "FAQ answer", pyBotPrefix, false, 0, false, ""},
		{"debug miss", faqMiss, "faq-miss", "", "standard answer", escalationPrefix + standardPrefix, false, 0, false, ""},
		{"debug invalid call", invalidCall, "invalid-tool", "", "standard answer", standardPrefix, false, 1, false, ""},
		{"debug LLM fallback", faqMiss, "faq-miss", "tool_calls", "high answer", escalationPrefix + "当前消息已分流到 high。\n\n", true, 0, false, ""},
		{"Vicar without reasoning", faqMiss, "faq-miss", "tool_calls", "standard answer", "", false, 0, true, ""},
		{"Vicar with reasoning", strings.Replace(faqMiss, `"content":null`, `"content":null,"reasoning_content":"FAQ 查无结果"`, 1), "faq-miss", "tool_calls", "high answer", "", true, 0, true, "FAQ 查无结果"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var input modelRequest
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Error(err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				switch input.Model {
				case "pybot":
					if input.Stream || input.PyBotMode != pyBotModeFAQ || len(input.Tools) != 1 || input.ToolChoice != "auto" || len(input.Messages) != 1 || input.Messages[0].Content != "Where is the site?" {
						t.Errorf("unexpected FAQ request: %+v", input)
					}
					fmt.Fprintf(w, `{"choices":[{"message":%s,"finish_reason":%q}]}`, tc.reply, tc.finish)
				case "standard":
					if tc.outcome == "answered" {
						t.Error("FAQ hit reached the standard model")
					}
					if tc.llmFallback {
						w.WriteHeader(http.StatusServiceUnavailable)
						return
					}
					fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"standard answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
				case "high":
					fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"high answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
				default:
					t.Errorf("unexpected model %q", input.Model)
				}
			}))
			defer upstream.Close()
			config := fixtureConfig(t)
			config.Mock = false
			config.Chat = target{BaseURL: upstream.URL, Model: "standard"}
			config.AnswerRouting.PyBot = target{BaseURL: upstream.URL, Model: "pybot"}
			config.AnswerRouting.PyBotFAQ = true
			config.AnswerRouting.Debug = tc.prefix != "" || tc.streamEscalation
			if tc.llmFallback {
				config.AnswerRouting.Mode = "rules"
				config.AnswerRouting.SigningKey = strings.Repeat("k", 32)
				config.AnswerRouting.High = target{BaseURL: upstream.URL, Model: "high"}
			}
			config.RouteAuditPairingCode = "faq-test-code"
			s := fixtureServer(t, config)
			question := "Where is the site?"
			if tc.name == "debug hit" {
				question = "请 PyBot " + question
			}
			raw, err := json.Marshal(map[string]any{
				"messages":              []message{{ID: "question", Role: "user", Parts: []part{{Type: "text", Text: question}}}},
				"improvementStatistics": improvementConsent{Version: improvementVersion, Enabled: true},
				"streamPyBotEscalation": tc.streamEscalation,
			})
			if err != nil {
				t.Fatal(err)
			}
			response := post(t, s, raw, "zh-CN")
			events, done := eventsFrom(t, response.Body)
			var text strings.Builder
			var prefix string
			var escalations int
			for _, event := range events {
				switch event["type"] {
				case "data-pybot-escalation":
					escalations++
					if event["data"] != tc.reasoning || event["transient"] != true || text.Len() != 0 {
						t.Fatalf("unexpected escalation event: %+v", event)
					}
				case "text-start":
					metadata, _ := event["providerMetadata"].(map[string]any)
					portal, _ := metadata["portal"].(map[string]any)
					prefix, _ = portal["routeDebug"].(string)
				case "text-delta":
					text.WriteString(event["delta"].(string))
				}
			}
			wantEscalations := 0
			if tc.streamEscalation && tc.outcome == pyBotFAQMiss {
				wantEscalations = 1
			}
			if escalations != wantEscalations {
				t.Fatalf("received %d escalation events, want %d", escalations, wantEscalations)
			}
			if response.Code != http.StatusOK || !done || text.String() != tc.wantAnswer || prefix != tc.prefix {
				t.Fatalf("unexpected reply: status=%d, done=%v, text=%q, prefix=%q", response.Code, done, text.String(), prefix)
			}
			if got := s.answerRouting.PyBotFallbacks; got != tc.wantFallback {
				t.Fatalf("fallbacks = %d, want %d", got, tc.wantFallback)
			}
			if got := s.routeAudit.turns[0].Attempts[0].Outcome; got != tc.outcome {
				t.Fatalf("outcome = %q, want %q", got, tc.outcome)
			}
		})
	}
}
