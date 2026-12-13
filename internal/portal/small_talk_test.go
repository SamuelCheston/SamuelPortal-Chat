package portal

import (
	"testing"
)

// The isolated PyBot experiment keeps the original small-talk gate. The hybrid
// entry decides in front_route.go.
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
