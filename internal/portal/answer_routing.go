package portal

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

type answerTier string

const (
	answerLow      answerTier = "T0"
	answerStandard answerTier = "T1"
	answerHigh     answerTier = "T2"
)

type answerRoutingConfig struct {
	Mode          string
	Debug         bool
	Low           target
	High          target
	PyBot         target
	PyBotFAQ      bool
	PyBotOnly     bool
	SigningKey    string
	ShadowURL     string
	ShadowVersion string
}

func (c answerRoutingConfig) enabled() bool { return c.Mode == "rules" || c.Mode == "shadow" }

func (c answerRoutingConfig) validate(mock bool) error {
	if c.PyBotOnly && !mock && !validAnswerTarget(c.PyBot) {
		return fmt.Errorf("ROUTER_PYBOT_ONLY requires a valid ROUTER_PYBOT_BASE_URL")
	}
	if c.PyBotFAQ && !mock && c.PyBot.BaseURL == "" {
		return fmt.Errorf("ROUTER_PYBOT_FAQ requires ROUTER_PYBOT_BASE_URL")
	}
	if c.PyBot.BaseURL != "" && !validAnswerTarget(c.PyBot) {
		return fmt.Errorf("invalid ROUTER_PYBOT_BASE_URL")
	}
	switch c.Mode {
	case "", "off":
		return nil
	case "rules", "shadow":
	default:
		return fmt.Errorf("unsupported ROUTER_MODE %q", c.Mode)
	}
	if c.Mode == "shadow" && c.ShadowURL != "" && (!validShadowEndpoint(c.ShadowURL) || !shadowVersion.MatchString(c.ShadowVersion)) {
		return fmt.Errorf("shadow mode requires a loopback ROUTER_SHADOW_URL and a pinned ROUTER_SHADOW_MODEL_VERSION")
	}
	if mock {
		return nil
	}
	if !c.PyBotOnly && (c.High.Model == "" || !validAnswerTarget(c.High)) {
		return fmt.Errorf("%s mode requires a configured ROUTER_T2 answer target", c.Mode)
	}
	if !c.PyBotOnly && c.Low.Model != "" && !validAnswerTarget(c.Low) {
		return fmt.Errorf("invalid ROUTER_T0 answer target")
	}
	if len(c.SigningKey) < 32 {
		return fmt.Errorf("%s mode requires ROUTER_SIGNING_KEY with at least 32 bytes", c.Mode)
	}
	return nil
}

func validAnswerTarget(t target) bool {
	endpoint, err := url.Parse(t.BaseURL)
	return t.configured() && err == nil && (endpoint.Scheme == "https" || endpoint.Scheme == "http") &&
		endpoint.Hostname() != "" && endpoint.User == nil && endpoint.RawQuery == "" && endpoint.Fragment == ""
}

type answerDecision struct {
	Tier            answerTier       `json:"tier"`
	Reason          string           `json:"reason"`
	PreTier         answerTier       `json:"preTier"`
	PreReason       string           `json:"preReason"`
	HistorySource   string           `json:"historySource"`
	Shadow          *shadowAnswer    `json:"shadow,omitempty"`
	ActiveRehearsal *rehearsedAnswer `json:"activeRehearsal,omitempty"`
	historyFloor    answerTier
	changes         []routeAuditDecision
}

type answerConversation struct {
	id      string
	receipt string
}

var (
	answerConversationID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	answerComparison     = regexp.MustCompile(`(?i)\b(?:vs|versus|compare|comparison|differences?)\b|区别|區別|对比|對比|相比|差异|差異|有.{0,3}不同|^比较|^比較|比较一下|比較一下`)
	answerRecency        = regexp.MustCompile(`(?i)\b(?:latest|newest|recent)\b|最新|近期|最近`)
	answerReleaseTopic   = regexp.MustCompile(`(?i)\b(?:releases?|versions?|updates?|changes?|changelog|news)\b|版本|更新|发布|發佈|發布|变更|變更|动态|動態`)
	answerCurrentVersion = regexp.MustCompile(`(?i)\bcurrent\s+(?:stable\s+)?(?:release|version)\b|(?:当前|當前|目前|现在|現在)(?:的|稳定|穩定|的稳定|的穩定)?版本`)
)

func (c answerRoutingConfig) seal(conversationID string, tier answerTier) string {
	if c.SigningKey == "" || !answerConversationID.MatchString(conversationID) {
		return ""
	}
	claim := "v1." + string(tier)
	mac := hmac.New(sha256.New, []byte(c.SigningKey))
	fmt.Fprintf(mac, "%s:%s", conversationID, claim)
	return claim + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (c answerRoutingConfig) open(conversation answerConversation) (answerTier, bool) {
	tier := answerTier("")
	if len(conversation.receipt) == len("v1.T0.")+base64.RawURLEncoding.EncodedLen(sha256.Size) {
		tier = answerTier(conversation.receipt[3:5])
	}
	switch tier {
	case answerLow, answerStandard, answerHigh:
		expected := c.seal(conversation.id, tier)
		if expected != "" && hmac.Equal([]byte(conversation.receipt), []byte(expected)) {
			return tier, true
		}
	}
	return "", false
}

func (s *server) answerRules(question, query string, corpus corpus, focused bool) (answerTier, string) {
	named := s.projects.named(query)
	switch {
	case focused:
		return answerLow, "focused"
	case len(named) == 0 && (siteInfoQuery.MatchString(query) || navigationQuery.MatchString(query)) &&
		len(retrieve(query, corpus.chunks, s.projects)) == 1:
		return answerLow, "portal-navigation"
	case len(named) >= 2 && answerComparison.MatchString(question):
		return answerHigh, "project-comparison"
	case len(named) > 0 && (answerCurrentVersion.MatchString(question) ||
		answerRecency.MatchString(question) && answerReleaseTopic.MatchString(question)):
		return answerHigh, "project-freshness"
	default:
		return answerStandard, "default"
	}
}

func (s *server) decideAnswer(corpus corpus, messages []message, question, query string, focused bool, conversation answerConversation) *answerDecision {
	if !s.config.AnswerRouting.enabled() {
		return nil
	}
	tier, reason := s.answerRules(question, query, corpus, focused)
	floor, verified := s.config.AnswerRouting.open(conversation)
	source := "new"
	if verified {
		source = "receipt"
	} else {
		for i, item := range messages[:max(0, len(messages)-1)] {
			if item.Role != "user" {
				continue
			}
			source = "replayed"
			question := strings.TrimSpace(item.Parts[0].Text)
			historicalQuery := contextualize(messages[:i+1], question)
			prior, _ := s.answerRules(question, historicalQuery, corpus, len(focusedReferences(question, corpus.chunks)) > 0)
			floor = max(floor, prior)
		}
	}
	decision := &answerDecision{Tier: tier, Reason: reason, PreTier: tier, PreReason: reason, HistorySource: source, historyFloor: floor}
	// A previous T2 can establish a standard floor. T2 needs a reason in this turn.
	decision.raise(min(floor, answerStandard), "conversation-floor")
	return decision
}

func (d *answerDecision) raise(tier answerTier, reason string) {
	if d != nil && tier > d.Tier {
		d.Tier, d.Reason = tier, reason
		d.changes = append(d.changes, routeAuditDecision{Tier: string(tier), Reason: reason})
	}
}

func (s *server) emitAnswerRoute(stream uiStream, conversation answerConversation, decision *answerDecision) bool {
	receipt := s.config.AnswerRouting.seal(conversation.id, decision.Tier)
	if receipt == "" {
		return true
	}
	return stream.event(event{"type": "data-answer-route", "transient": true, "data": map[string]string{
		"conversationId": conversation.id, "tier": string(decision.Tier), "receipt": receipt,
	}})
}

func (s *server) answerTarget(tier answerTier) target {
	switch {
	case tier == answerHigh:
		return s.config.AnswerRouting.High
	case tier == answerLow && s.config.AnswerRouting.Low.Model != "":
		return s.config.AnswerRouting.Low
	default:
		return s.config.Chat
	}
}

type answerRoutingHealth struct {
	ByTier          map[answerTier]int
	Fallbacks       int
	PyBotRequests   int
	PyBotOnlyByTier map[answerTier]int
	PyBotFallbacks  int
}

func (s *server) recordAnswerRoute(decision *answerDecision, fallback bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.answerRouting.ByTier[decision.Tier]++
	if fallback {
		s.answerRouting.Fallbacks++
	}
}

func (s *server) recordPyBotExperiment(tier answerTier) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.answerRouting.ByTier[tier]++
	s.answerRouting.PyBotRequests++
	s.answerRouting.PyBotOnlyByTier[tier]++
}

func (s *server) recordPyBotRoute(fallback bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.answerRouting.PyBotRequests++
	if fallback {
		s.answerRouting.PyBotFallbacks++
	}
}
