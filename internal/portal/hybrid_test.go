package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const hybridFAQHit = `{"choices":[{"message":{"role":"assistant","content":"FAQ answer","pybot_rounds":[{"round":1,"reply":"FAQ answer"}]},"finish_reason":"stop"}]}`
const hybridFAQMiss = `{"choices":[{"message":{"role":"assistant","content":null,"tool_calls":[{"id":"call_1","type":"function","function":{"name":"escalate_model","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`

type hybridUpstream struct {
	mu       sync.Mutex
	requests []modelRequest
	faq      string
}

func (u *hybridUpstream) serve(t *testing.T) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request modelRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		u.mu.Lock()
		u.requests = append(u.requests, request)
		u.mu.Unlock()
		switch {
		case !request.Stream && request.PyBotMode == pyBotModeFAQ:
			fmt.Fprint(w, u.faq)
		case request.Stream && request.PyBotMode == pyBotModeChat:
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"pybot_round\":{\"round\":1,\"area\":\"meta\",\"selected\":0}}}]}\n\n")
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"pybot_round\":{\"round\":1,\"area\":\"reply\",\"candidate\":0,\"fragment\":0,\"text\":\"pybot reply\"},\"content\":\"pybot reply\"},\"finish_reason\":\"stop\"}]}\n\n")
			fmt.Fprint(w, "data: [DONE]\n\n")
		default:
			fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%q},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n", request.Model+" reply")
		}
	}))
}

func (u *hybridUpstream) calls() []modelRequest {
	u.mu.Lock()
	defer u.mu.Unlock()
	return append([]modelRequest(nil), u.requests...)
}

func hybridService(t *testing.T, upstream *hybridUpstream, debug bool) *server {
	t.Helper()
	config := fixtureConfig(t)
	config.Mock = false
	config.Chat = target{BaseURL: upstream.serve(t).URL, Model: "site-chat"}
	config.AnswerRouting.PyBot = target{BaseURL: config.Chat.BaseURL, Model: "pybot"}
	config.AnswerRouting.PyBotFAQ = true
	config.AnswerRouting.Debug = debug
	return fixtureServer(t, config)
}

func hybridChat(t *testing.T, service *server, question, effort string) string {
	t.Helper()
	body, err := json.Marshal(map[string]any{
		"messages":        []message{{ID: "q", Role: "user", Parts: []part{{Type: "text", Text: question}}}},
		"reasoningEffort": effort,
	})
	if err != nil {
		t.Fatal(err)
	}
	response := post(t, service, body, "en")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "[DONE]") {
		t.Fatalf("%q: HTTP %d: %s", question, response.Code, response.Body.String())
	}
	return response.Body.String()
}

func TestHybridRoutingCalls(t *testing.T) {
	for _, tc := range []struct {
		question, effort string
		wantModels       []string
		wantMode         string
		wantAnswer       string
	}{
		{"在吗", "", []string{"pybot"}, pyBotModeChat, "pybot reply"},
		{"哈哈哈，行啊", "", []string{"pybot"}, pyBotModeChat, "pybot reply"},
		{"我叫小林", "", []string{"pybot"}, pyBotModeChat, "pybot reply"},
		{"hey, what's up?", "", []string{"pybot"}, pyBotModeChat, "pybot reply"},
		{"讲个笑话", "high", []string{"pybot-thinking"}, pyBotModeChat, "pybot reply"},
		{"你好！我叫小林。讲个笑话吧", "high", []string{"pybot-deep-thinking"}, pyBotModeChat, "pybot reply"},
		{"你好，官网在哪", "", []string{"pybot"}, pyBotModeFAQ, "FAQ answer"},
		{"Where is the website?", "", []string{"pybot"}, pyBotModeFAQ, "FAQ answer"},
		{"PyBot 是什么？", "", []string{"pybot"}, pyBotModeFAQ, "FAQ answer"},
		{"官网在哪", "high", []string{"pybot-thinking"}, pyBotModeFAQ, "FAQ answer"},
		{"麻烦你告诉我官网在哪", "high", []string{"pybot-thinking"}, pyBotModeFAQ, "FAQ answer"},
		{"这个门户是什么？官网在哪？", "", []string{"site-chat"}, "", "site-chat reply"},
		{"请 PyBot 穷举 FAQ 资料库条目", "", []string{"site-chat"}, "", "site-chat reply"},
		{"你好，今天服务器还能进吗", "", []string{"site-chat"}, "", "site-chat reply"},
		{"Vicar 2027 年支持哪些平台", "", []string{"site-chat"}, "", "site-chat reply"},
		{"Vicar 不支持哪些平台，为什么？", "", []string{"site-chat"}, "", "site-chat reply"},
		{"Why is the server offline?", "", []string{"site-chat"}, "", "site-chat reply"},
		{"法国首都是哪", "", []string{"site-chat"}, "", "site-chat reply"},
		{"Vicar 的官网在哪", "", []string{"site-chat"}, "", "site-chat reply"},
		{"Where is the website for Vicar?", "", []string{"site-chat"}, "", "site-chat reply"},
	} {
		t.Run(tc.question+tc.effort, func(t *testing.T) {
			upstream := &hybridUpstream{faq: hybridFAQHit}
			service := hybridService(t, upstream, false)
			body := hybridChat(t, service, tc.question, tc.effort)
			var models []string
			for _, request := range upstream.calls() {
				models = append(models, request.Model)
				if request.PyBotMode != tc.wantMode {
					t.Errorf("pybot_mode = %q, want %q", request.PyBotMode, tc.wantMode)
				}
			}
			if strings.Join(models, ",") != strings.Join(tc.wantModels, ",") {
				t.Fatalf("models = %v, want %v", models, tc.wantModels)
			}
			if !strings.Contains(body, `"delta":`+tc.wantAnswer) && !strings.Contains(body, `"delta":"`+tc.wantAnswer) {
				t.Fatalf("answer %q missing: %s", tc.wantAnswer, body)
			}
			if tc.wantMode == "" && strings.Contains(body, "FAQ answer") {
				t.Fatalf("direct answer path reached FAQ: %s", body)
			}
			// A single round without thinking never builds a process area.
			if wantRounds := tc.wantMode != "" && tc.wantModels[0] != "pybot"; wantRounds != strings.Contains(body, "data-pybot-round") {
				t.Fatalf("round visibility = %v, want %v: %s", strings.Contains(body, "data-pybot-round"), wantRounds, body)
			}
			if tc.wantMode != "" && !strings.Contains(body, `"showPyBotRoundsInGroup":false`) {
				t.Fatalf("missing group visibility metadata: %s", body)
			}
		})
	}
}

func TestHybridFAQHandoff(t *testing.T) {
	upstream := &hybridUpstream{faq: hybridFAQMiss}
	service := hybridService(t, upstream, true)
	body := hybridChat(t, service, "官网在哪", "high")
	var models []string
	for _, request := range upstream.calls() {
		models = append(models, request.Model)
	}
	if strings.Join(models, ",") != "pybot-thinking,site-chat" {
		t.Fatalf("models = %v", models)
	}
	if !strings.Contains(body, `"delta":"site-chat reply"`) || strings.Contains(body, "FAQ answer") {
		t.Fatalf("handoff kept the trial answer: %s", body)
	}
	if !strings.Contains(body, `"kind":"handoff"`) || strings.Contains(body, "data-pybot-round") {
		t.Fatalf("missing handoff diagnostics: %s", body)
	}
}

func TestHybridDebugDoesNotChangeRouting(t *testing.T) {
	results := map[bool]string{}
	for _, debug := range []bool{false, true} {
		upstream := &hybridUpstream{faq: hybridFAQHit}
		service := hybridService(t, upstream, debug)
		results[debug] = hybridChat(t, service, "你好！我叫小林。讲个笑话吧", "high")
		var models []string
		for _, request := range upstream.calls() {
			models = append(models, request.Model)
		}
		if strings.Join(models, ",") != "pybot-deep-thinking" {
			t.Fatalf("debug=%v models = %v", debug, models)
		}
	}
	if !strings.Contains(results[true], "data-pybot-round") || !strings.Contains(results[false], "data-pybot-round") {
		t.Fatal("rounds are missing from the web stream")
	}
	if !strings.Contains(results[true], `"kind":"route"`) || strings.Contains(results[false], `"kind":"route"`) {
		t.Fatal("route diagnostics do not follow the debug switch")
	}
}

func TestHybridWithoutPyBot(t *testing.T) {
	config := fixtureConfig(t)
	config.Mock = false
	upstream := &hybridUpstream{faq: hybridFAQHit}
	config.Chat = target{BaseURL: upstream.serve(t).URL, Model: "site-chat"}
	config.AnswerRouting.PyBotFAQ = false
	service := fixtureServer(t, config)
	body := hybridChat(t, service, "在吗", "")
	if !strings.Contains(body, `"delta":"site-chat reply"`) {
		t.Fatalf("small talk did not fall back to the answer path: %s", body)
	}
	if len(upstream.calls()) != 1 {
		t.Fatalf("unexpected upstream calls: %+v", upstream.calls())
	}
}
