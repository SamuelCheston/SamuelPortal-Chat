package portal

import (
	"context"
	_ "embed"
	"errors"
	"html/template"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

const routeAuditLimit = 500

var routeAuditZone = time.FixedZone("SGT", 8*60*60)

type routeAuditDecision struct {
	Tier   string
	Reason string
}

type routeAuditAttempt struct {
	At time.Time
	routeAuditDecision
	Model      string
	Host       string
	Outcome    string
	HTTPStatus int
	Thinking   string `json:",omitempty"`
}

type routeAuditTurn struct {
	At           time.Time
	Conversation string
	Initial      routeAuditDecision
	History      string
	Raises       []routeAuditDecision
	Attempts     []routeAuditAttempt
}

type routeAuditLog struct {
	mu      sync.Mutex
	path    string
	turns   []routeAuditTurn
	diskErr bool
}

func openRouteAudit(root string) *routeAuditLog {
	audit := &routeAuditLog{path: filepath.Join(root, "route-audit-consented-v1.json")}
	if _, err := os.Stat(audit.path); errors.Is(err, os.ErrNotExist) {
		return audit
	}
	if !readJSONFile(audit.path, 4<<20, &audit.turns) {
		audit.turns = nil
		audit.diskErr = true
		log.Print("routing audit: unable to load history")
	}
	return audit
}

func (audit *routeAuditLog) start(id string, selected routeAuditDecision, decision *answerDecision) *routeAuditTurn {
	if audit == nil {
		return nil
	}
	turn := &routeAuditTurn{At: time.Now().UTC(), Initial: selected}
	if answerConversationID.MatchString(id) {
		turn.Conversation = contentHash(id)[:16]
	}
	if decision != nil {
		turn.Initial = routeAuditDecision{Tier: string(decision.PreTier), Reason: decision.PreReason}
		turn.History = decision.HistorySource
		turn.Raises = slices.Clone(decision.changes)
	}
	return turn
}

func (audit *routeAuditLog) record(turn *routeAuditTurn) {
	if turn == nil {
		return
	}
	audit.mu.Lock()
	defer audit.mu.Unlock()
	// Concurrent requests can complete out of order. Keep the newest routing times.
	index, _ := slices.BinarySearchFunc(audit.turns, *turn, func(a, b routeAuditTurn) int {
		return b.At.Compare(a.At)
	})
	audit.turns = slices.Insert(audit.turns, index, *turn)
	if len(audit.turns) > routeAuditLimit {
		clear(audit.turns[routeAuditLimit:])
		audit.turns = audit.turns[:routeAuditLimit]
	}
	audit.prune(time.Now())
	err := writeJSONFile(audit.path, audit.turns)
	if err != nil && !audit.diskErr {
		log.Printf("routing audit: unable to save history: %v", err)
	}
	audit.diskErr = err != nil
}

func (audit *routeAuditLog) prune(now time.Time) bool {
	cutoff := now.Add(-improvementLifetime)
	count := len(audit.turns)
	audit.turns = slices.DeleteFunc(audit.turns, func(turn routeAuditTurn) bool {
		return !turn.At.After(cutoff)
	})
	return count != len(audit.turns)
}

func (audit *routeAuditLog) expire(now time.Time) error {
	if audit == nil {
		return nil
	}
	audit.mu.Lock()
	defer audit.mu.Unlock()
	if !audit.prune(now) {
		return nil
	}
	return writeJSONFile(audit.path, audit.turns)
}

func (s *server) streamAuditedAnswer(ctx context.Context, stream *uiStream, target target, messages []modelMessage, detectBlank bool, turn *routeAuditTurn, selected routeAuditDecision, thinking bool) answerAttempt {
	request, plan := target.forRequest(thinking)
	at := time.Now().UTC()
	result := s.streamAnswerAttempt(ctx, stream, request, messages, detectBlank)
	improvementFrom(ctx).note(ctx, selected.Tier, result)
	if turn != nil {
		attempt := routeAuditAttempt{At: at, routeAuditDecision: selected, Model: request.Model, Outcome: auditOutcome(ctx, result), Thinking: plan.note()}
		if endpoint, err := url.Parse(request.BaseURL); err == nil {
			attempt.Host = endpoint.Host
		}
		var status modelHTTPError
		if errors.As(result.err, &status) {
			attempt.HTTPStatus = int(status)
		}
		turn.Attempts = append(turn.Attempts, attempt)
	}
	return result
}

func auditOutcome(ctx context.Context, result answerAttempt) string {
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return "timeout"
	case ctx.Err() != nil || errors.Is(result.err, errClientClosed):
		return "canceled"
	case result.err != nil && !errors.Is(result.err, io.EOF) || !result.terminated && result.finish == "":
		return "error"
	case result.finish == "content_filter":
		return "filtered"
	case result.started && !result.firstText.IsZero():
		return "answered"
	default:
		return "empty"
	}
}

var routeAuditLabels = map[string]string{
	"focused": "命中指定资料", "portal-navigation": "站点导航命中单条资料",
	"project-comparison": "比较多个项目", "project-freshness": "查询项目最新动态",
	"default": "默认档位", "conversation-floor": "沿用会话最低档位",
	"remote-evidence": "采用远程证据", "upstream-fallback": "上游无可用回答，升至 T2",
	"routing-off": "问答分档关闭，使用默认模型", "small-talk": "匹配闲聊规则",
	"manual": "访客手动选择模型", "visitor-model": "手动选择作答模型，跳过分档",
	"borderline-chat":     "边界短句，按关闭思考走 PyBot 闲聊",
	"borderline-thinking": "边界短句，按开启思考交给问答",
	"multi-question":      "多个实质问题，整句交给问答",
	"needs-verification":  "需要核实的内容，直接交给问答",
	"follow-up-context":   "承接上文事实任务，带上下文交给问答",
	"follow-up-chat":      "承接闲聊或无可承接任务，走 PyBot 闲聊",
	"follow-up-with-task": "追问并附带新任务，交给问答",
	"faq-candidate":       "单一常见问题，交给 PyBot FAQ",
	"pybot-requested":     "用户请求分流到 PyBot",
	"pybot-fallback":      "PyBot 无可用回答，改用默认模型", "mock-mode": "模拟回答",
	"pybot-faq": "PyBot 查询 FAQ", "faq-miss": "FAQ 无匹配，转交门户问答",
	"new": "未使用历史档位", "receipt": "使用签名凭据", "replayed": "重算历史轮次",
	"answered": "已回答", "empty": "空响应", "error": "上游错误", "invalid-tool": "交接工具格式异常",
	"filtered": "内容过滤", "truncated": "回答被截断", "canceled": "请求取消", "timeout": "请求超时",
	"thinking-on": "已请求开启思考", "thinking-off": "已请求关闭思考",
	"thinking-unconfirmed": "目标未声明思考能力，沿用兼容配置",
}

//go:embed route_audit.html
var routeAuditHTML string

var routeAuditPage = template.Must(template.New("routing").Funcs(template.FuncMap{
	"label": func(key string) string { return routeAuditLabels[key] },
	"clock": func(at time.Time) string { return at.In(routeAuditZone).Format("15:04:05.000") },
	"date":  func(at time.Time) string { return at.In(routeAuditZone).Format("2006-01-02") },
}).Parse(routeAuditHTML))

func (audit *routeAuditLog) serveHTTP(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	day := query.Get("day")
	tier := query.Get("tier")
	conversation := strings.TrimSpace(query.Get("conversation"))
	data := struct {
		Day, Tier, Conversation string
		Tiers                   []string
		Turns                   []routeAuditTurn
		Window, Fallbacks       int
		DiskErr                 bool
	}{Day: day, Tier: tier, Conversation: conversation, Tiers: []string{"PyBot", "T0", "T1", "T2", "default", "manual", "mock"}}

	audit.mu.Lock()
	turns, diskErr := slices.Clone(audit.turns), audit.diskErr
	audit.mu.Unlock()
	data.Window, data.DiskErr = len(turns), diskErr
	for _, turn := range turns {
		if day != "" && day != turn.At.In(routeAuditZone).Format("2006-01-02") {
			continue
		}
		if conversation != "" && !strings.HasPrefix(turn.Conversation, strings.ToLower(conversation)) {
			continue
		}
		if tier != "" && !matchesAuditTier(turn, tier) {
			continue
		}
		data.Turns = append(data.Turns, turn)
		if len(turn.Attempts) > 1 {
			data.Fallbacks++
		}
	}

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if err := routeAuditPage.Execute(w, data); err != nil {
		log.Printf("routing audit: render page: %v", err)
	}
}

func matchesAuditTier(turn routeAuditTurn, tier string) bool {
	if len(turn.Attempts) == 0 {
		return turn.Initial.Tier == tier
	}
	return slices.ContainsFunc(turn.Attempts, func(attempt routeAuditAttempt) bool { return attempt.Tier == tier })
}
