package portal

import (
	"testing"
)

func TestFrontRouteDecisions(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	for _, tc := range []struct {
		question, effort string
		wantRoute        frontRoute
		wantReason       string
		wantModel        string
	}{
		{"在吗", "", frontChat, "small-talk", "pybot"},
		{"哈哈哈，行啊", "", frontChat, "small-talk", "pybot"},
		{"我叫小林", "", frontChat, "small-talk", "pybot"},
		{"hey, what's up?", "", frontChat, "small-talk", "pybot"},
		{"好无聊，陪我聊会儿", "", frontChat, "small-talk", "pybot"},
		{"讲个笑话", "high", frontChat, "small-talk", "pybot-thinking"},
		{"你好！我叫小林。讲个笑话吧", "high", frontChat, "small-talk", "pybot-deep-thinking"},
		{"随便说点有意思的", "", frontChat, "borderline-chat", "pybot"},
		{"随便说点有意思的", "high", frontLLM, "borderline-thinking", ""},
		{"你好，官网在哪", "", frontFAQ, "faq-candidate", "pybot"},
		{"Where is the website?", "", frontFAQ, "faq-candidate", "pybot"},
		{"PyBot 是什么？", "", frontFAQ, "faq-candidate", "pybot"},
		{"官网在哪", "high", frontFAQ, "faq-candidate", "pybot-thinking"},
		{"麻烦你告诉我官网在哪", "high", frontFAQ, "faq-candidate", "pybot-thinking"},
		{"这个门户是什么？官网在哪？", "", frontLLM, "multi-question", ""},
		{"你好，官网在哪，今天能打开吗", "", frontLLM, "multi-question", ""},
		{"请 PyBot 穷举 FAQ 资料库条目", "", frontLLM, "needs-verification", ""},
		{"你好，今天服务器还能进吗", "", frontLLM, "needs-verification", ""},
		{"Vicar 2027 年支持哪些平台", "", frontLLM, "needs-verification", ""},
		{"Vicar 不支持哪些平台，为什么？", "", frontLLM, "needs-verification", ""},
		{"Why is the server offline?", "", frontLLM, "needs-verification", ""},
		{"法国首都是哪", "", frontLLM, "default", ""},
		{"Vicar 的官网在哪", "", frontLLM, "default", ""},
		{"Where is the website for Vicar?", "", frontLLM, "default", ""},
		{"我的账号为什么绑不上", "", frontLLM, "needs-verification", ""},
	} {
		messages := []message{{ID: "q", Role: "user", Parts: []part{{Type: "text", Text: tc.question}}}}
		decision := service.decideFrontRoute(messages, tc.question, tc.effort, false)
		if decision.Route != tc.wantRoute || decision.Reason != tc.wantReason || decision.Model != tc.wantModel {
			t.Errorf("decideFrontRoute(%q, %q) = %s/%s/%s, want %s/%s/%s", tc.question, tc.effort,
				decision.Route, decision.Reason, decision.Model, tc.wantRoute, tc.wantReason, tc.wantModel)
		}
	}
}

func TestFrontRouteFollowUps(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	msg := func(id, role, text string) message {
		return message{ID: id, Role: role, Parts: []part{{Type: "text", Text: text}}}
	}
	for _, tc := range []struct {
		name, previous, question string
		wantRoute                frontRoute
		wantReason               string
	}{
		{"after a joke", "讲个笑话", "为什么？", frontChat, "follow-up-chat"},
		{"after a diagnosis", "服务器为什么返回 503？", "为什么？", frontLLM, "follow-up-context"},
		{"after a diagnosis, thanks", "服务器为什么返回 503？", "谢谢", frontChat, "small-talk"},
		{"after FAQ steps", "怎么绑定账号", "然后呢？", frontLLM, "follow-up-context"},
		{"without history", "", "然后呢？", frontChat, "follow-up-chat"},
		{"explicit topic change", "服务器为什么返回 503？", "另外，讲个笑话", frontChat, "small-talk"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			messages := []message{}
			if tc.previous != "" {
				messages = append(messages, msg("q0", "user", tc.previous), msg("a0", "assistant", "answer"))
			}
			messages = append(messages, msg("q", "user", tc.question))
			decision := service.decideFrontRoute(messages, tc.question, "", false)
			if decision.Route != tc.wantRoute || decision.Reason != tc.wantReason {
				t.Fatalf("decideFrontRoute = %s/%s, want %s/%s", decision.Route, decision.Reason, tc.wantRoute, tc.wantReason)
			}
		})
	}
}

func TestFrontRouteExplicitRequest(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	messages := []message{{ID: "q", Role: "user", Parts: []part{{Type: "text", Text: "请分流到 pybot"}}}}
	decision := service.decideFrontRoute(messages, "请分流到 pybot", "high", true)
	if decision.Route != frontChat || decision.Reason != "pybot-requested" || decision.Model != "pybot-thinking" {
		t.Fatalf("explicit request = %+v", decision)
	}
}
