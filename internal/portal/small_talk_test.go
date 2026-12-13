package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestSmallTalkRouting(t *testing.T) {
	for _, tc := range []struct {
		question, effort string
		want             bool
	}{
		{"Hi, how are you?", "", true},
		{"How have you been?", "low", true},
		{"早啊，今天过得怎么样？", "low", true},
		{"最近怎么样？", "low", true},
		{"在吗呀？", "low", true},
		{"你在干嘛？", "low", true},
		{"早啊，Vicar 最近怎么样？", "low", false},
		{"你是谁？", "low", false},
		{"请深度思考：你好呀！", "high", true},
		{"Tell me a joke", "low", true},
		{"请 PyBot 讲个笑话", "low", true},
		{"Please ask PyBot to tell me a joke", "low", true},
		{"请 PyBot 穷举 FAQ 资料库条目", "low", false},
		{"请 PyBot，讲个笑话。再解释一下 /api/health", "low", false},
		{"PyBot 是什么？", "low", false},
		{"PyBot，讲个笑话", "low", true},
		{"  ALL   RIGHT? ", "low", true},
		{"okay，sure", "low", true},
		{"好啊，行。真的吗？为什么？然后呢？", "low", true},
		{"my name is Ana-María O’Neill", "low", true},
		{"i am samuel cheston", "low", true},
		{"我叫小林", "low", true},
		{"为什么？", "high", false},
		{"我叫小林", "high", false},
		{"我叫你重启", "low", false},
		{"我叫什么？", "low", false},
		{"I am debugging the API", "low", false},
		{"I am Samuel Cheston. What does /api/health return?", "low", false},
		{"I am Samuel Cheston. Don’t request to escalate model.", "low", false},
		{"Tell me a joke", "high", false},
		{"陪我聊会儿吧", "low", true},
		{"陪我聊会儿吧", "high", false},
		{"Hello, what does /api/health return?", "low", false},
		{"你好，今天服务器还能进吗？", "low", false},
		{"为什么 HRPAuth 会返回 503？", "low", false},
		{"然后呢？继续查服务日志", "low", false},
		{"谢谢，服务器地址是什么？", "low", false},
		{"What's up with Vicar?", "low", false},
		{" ！", "low", false},
	} {
		if got := isSmallTalk(tc.question, tc.effort); got != tc.want {
			t.Errorf("isSmallTalk(%q, %q) = %v, want %v", tc.question, tc.effort, got, tc.want)
		}
	}
}

func TestSmallTalkHTTP(t *testing.T) {
	for _, tc := range []struct {
		name, question, effort, pyBotResponse string
		wantModels                            []string
		wantAnswer                            string
		wantPyBotHistory                      bool
		noCorpus                              bool
	}{
		{"Vicar greeting with high effort", "请深度思考：你好呀", "high", "reply", []string{"pybot"}, "pybot reply", true, true},
		{"casual check-in", "最近怎么样？", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"omitted effort", "alright?", "", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"casual confirmation", "sure", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"English introduction", "I am Samuel Cheston", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"name recall", "what’s my name", "low", "reply", []string{"pybot"}, "pybot reply", true, true},
		{"Chinese introduction", "我叫小林", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"follow-up with portal history", "why?", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"Chinese follow-up with portal history", "然后呢？", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"high effort follow-up", "why?", "high", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"high effort introduction", "I am Samuel Cheston", "high", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"specific question", "Why is the server offline?", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"introduction with question", "I am Samuel Cheston. What does /api/health return?", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"introduction with instruction", "I am Samuel Cheston. Don’t request to escalate model.", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"addressed small talk", "请 PyBot 讲个笑话", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"explicit PyBot route from Vicar", "请分流到 pybot", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"explicit PyBot route with high effort", "Please route to PyBot!", "high", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"explicit PyBot route with empty stream", "请分流到pybot", "low", "empty", []string{"pybot"}, "", false, true},
		{"addressed task", "请 PyBot 穷举 FAQ 资料库条目", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"route instruction with a task", "请分流到 pybot：服务器地址是什么？", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"PyBot as question object", "PyBot 是什么？", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"English addressed small talk", "Please ask PyBot to tell me a joke", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"greeting with task", "你好，今天服务器还能进吗？", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"specific failure question", "为什么 HRPAuth 会返回 503？", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"portal question", "What does /api/health return?", "low", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"borderline with low effort", "Tell me a joke", "low", "reply", []string{"pybot"}, "pybot reply", false, true},
		{"borderline with high effort", "Tell me a joke", "high", "reply", []string{"faq", "site-chat"}, "site-chat reply", false, false},
		{"empty PyBot stream", "Hello", "low", "empty", []string{"pybot", "site-chat"}, "site-chat reply", false, true},
		{"PyBot breaks after text", "Hello", "low", "partial", []string{"pybot"}, "pybot reply", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requests := make(chan modelRequest, 8)
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var request modelRequest
				if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
					t.Error(err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				requests <- request
				switch {
				case !request.Stream && request.Model == "pybot":
					fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","tool_calls":[{"id":"call_1","type":"function","function":{"name":"escalate_model","arguments":"{}"}}]}}]}`)
				case !request.Stream:
					t.Errorf("unexpected non-streaming call to %q", request.Model)
				case request.Model == "pybot" && tc.pyBotResponse == "empty":
					fmt.Fprint(w, "data: [DONE]\n\n")
				case request.Model == "pybot" && tc.pyBotResponse == "partial":
					fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"pybot reply\"}}]}\n\ndata: broken\n\n")
				default:
					fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%q},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n", request.Model+" reply")
				}
			}))
			defer upstream.Close()

			config := fixtureConfig(t)
			config.Mock = false
			config.Chat = target{BaseURL: upstream.URL, Model: "site-chat"}
			config.AnswerRouting.PyBot = target{BaseURL: upstream.URL, Model: "pybot"}
			config.AnswerRouting.PyBotFAQ = true
			config.AnswerRouting.Debug = true
			config.RouteAuditPairingCode = "small-talk-test-code"
			service := fixtureServer(t, config)
			if tc.noCorpus {
				if err := os.Remove(filepath.Join(config.Root, "content", "references", "portal.en.md")); err != nil {
					t.Fatal(err)
				}
				if err := os.Remove(filepath.Join(config.Root, "content", "skills", "portal-fixed", "SKILL.md")); err != nil {
					t.Fatal(err)
				}
			}

			msg := func(id, role, text string) message {
				return message{ID: id, Role: role, Parts: []part{{Type: "text", Text: text}}}
			}
			history := []message{
				msg("q0", "user", "Why is the server offline?"),
				msg("a0", "assistant", "The server is undergoing maintenance."),
			}
			if tc.wantPyBotHistory {
				history = append(history, msg("q1", "user", "Hello"), msg("a1", "assistant", "Hi!"))
				if tc.name == "name recall" {
					history[len(history)-2] = msg("q1", "user", "I am Samuel Cheston.")
					history[len(history)-1] = msg("a1", "assistant", "Nice to meet you, Samuel.")
				}
			}
			chat := map[string]any{
				"messages":              append(history, msg("q", "user", tc.question)),
				"improvementStatistics": map[string]any{"version": 1, "enabled": true},
			}
			if tc.effort != "" {
				chat["reasoningEffort"] = tc.effort
			}
			body, err := json.Marshal(chat)
			if err != nil {
				t.Fatal(err)
			}
			response := post(t, service, body, "en")
			got := response.Body.String()
			if response.Code != http.StatusOK || !strings.Contains(got, tc.wantAnswer) ||
				!strings.Contains(got, "[DONE]") || strings.Count(got, `"type":"start-step"`) != 1 {
				t.Fatalf("HTTP %d: %s", response.Code, got)
			}
			if hasError := strings.Contains(got, `"type":"error"`); hasError != (tc.pyBotResponse == "partial" || tc.wantAnswer == "") {
				t.Fatalf("unexpected error event: %s", got)
			}
			wantPrefix := "This message was routed to " + tc.wantModels[len(tc.wantModels)-1] + ".\n\n"
			if tc.wantModels[0] == "faq" {
				wantPrefix = "This message was routed to pybot.\n\nescalate_model called\n\n" + wantPrefix
			}
			if tc.wantAnswer != "" && (!strings.Contains(got, fmt.Sprintf(`"delta":%q`, tc.wantAnswer)) ||
				!strings.Contains(got, fmt.Sprintf(`"routeDebug":%q`, wantPrefix))) {
				t.Fatalf("unexpected answer text or route metadata: %s", got)
			}
			var models []string
			wantQuestion := tc.question
			wantReason := "small-talk"
			switch tc.name {
			case "addressed task":
				wantQuestion = "穷举 FAQ 资料库条目"
			case "route instruction with a task":
				wantQuestion = "服务器地址是什么？"
			case "explicit PyBot route from Vicar", "explicit PyBot route with high effort", "explicit PyBot route with empty stream":
				wantQuestion = "Hello"
				wantReason = "pybot-requested"
			}
			close(requests)
			for request := range requests {
				if !request.Stream {
					models = append(models, "faq")
					if len(request.Messages) != 1 || request.Messages[0].Content != wantQuestion {
						t.Errorf("FAQ question = %+v, want %q", request.Messages, wantQuestion)
					}
					continue
				}
				models = append(models, request.Model)
				if tc.noCorpus {
					want := []modelMessage{{Role: "user", Content: smallTalkText(wantQuestion)}}
					if tc.wantPyBotHistory {
						want = append([]modelMessage{{Role: "user", Content: history[len(history)-2].Parts[0].Text},
							{Role: "assistant", Content: history[len(history)-1].Parts[0].Text}}, want...)
					}
					if len(request.Messages) != len(want) {
						t.Fatalf("messages = %+v, want %+v", request.Messages, want)
					}
					for i, item := range request.Messages {
						if item.Role != want[i].Role || item.Content != want[i].Content {
							t.Errorf("message %d = %+v, want %+v", i, item, want[i])
						}
					}
				} else if len(request.Messages) == 0 || request.Messages[0].Role != "system" {
					t.Errorf("portal prompt missing system instructions: %+v", request.Messages)
				} else if wantQuestion != tc.question && strings.Contains(request.Messages[len(request.Messages)-1].Content, tc.question) {
					t.Errorf("portal prompt retained the routing directive: %+v", request.Messages[len(request.Messages)-1])
				}
			}
			attempts := service.routeAudit.turns[0].Attempts
			if tc.wantModels[0] == "faq" {
				if len(attempts) != 2 || attempts[0].Outcome != "faq-miss" ||
					attempts[1].Model != "site-chat" || attempts[1].Outcome != "answered" {
					t.Errorf("unexpected FAQ handoff audit: %+v", attempts)
				}
			} else if tc.pyBotResponse == "reply" {
				if len(attempts) != 1 || attempts[0].Reason != wantReason || attempts[0].Outcome != "answered" {
					t.Errorf("unexpected small-talk audit: %+v", attempts)
				}
			}
			if !slices.Equal(models, tc.wantModels) {
				t.Errorf("models = %v, want %v", models, tc.wantModels)
			}
		})
	}
}

func TestSmallTalkDebugToggle(t *testing.T) {
	for _, debug := range []bool{false, true} {
		t.Run(fmt.Sprintf("debug=%v", debug), func(t *testing.T) {
			requests := make(chan modelRequest, 4)
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var request modelRequest
				if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
					t.Error(err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				requests <- request
				fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%q},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n", request.Model+" reply")
			}))
			defer upstream.Close()

			config := fixtureConfig(t)
			config.Mock = false
			config.Chat = target{BaseURL: upstream.URL, Model: "site-chat"}
			config.AnswerRouting.PyBot = target{BaseURL: upstream.URL, Model: "pybot"}
			config.AnswerRouting.PyBotFAQ = true
			config.AnswerRouting.Debug = debug
			service := fixtureServer(t, config)
			body := []byte(`{"reasoningEffort":"low","messages":[{"id":"q","role":"user","parts":[{"type":"text","text":"请 PyBot 讲个笑话"}]}]}`)
			response := post(t, service, body, "en")
			got := response.Body.String()
			if response.Code != http.StatusOK || !strings.Contains(got, `"delta":"pybot reply"`) || !strings.Contains(got, "[DONE]") {
				t.Fatalf("HTTP %d: %s", response.Code, got)
			}
			if strings.Contains(got, `"routeDebug"`) != debug {
				t.Fatalf("routeDebug presence does not match debug=%v: %s", debug, got)
			}
			close(requests)
			var models []string
			for request := range requests {
				models = append(models, request.Model)
			}
			if !slices.Equal(models, []string{"pybot"}) {
				t.Errorf("models = %v, want [pybot]", models)
			}
		})
	}
}
