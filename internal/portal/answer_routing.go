package portal

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
)

type answerTier string

const (
	answerLow      answerTier = "T0"
	answerStandard answerTier = "T1"
	answerHigh     answerTier = "T2"
)

type answerRoutingConfig struct {
	Mode       string
	Low        target
	High       target
	SigningKey string
}

func (c answerRoutingConfig) enabled() bool { return c.Mode == "rules" }

func (c answerRoutingConfig) validate(mock bool) error {
	switch c.Mode {
	case "", "off":
		return nil
	case "rules":
	default:
		return fmt.Errorf("unsupported ROUTER_MODE %q", c.Mode)
	}
	if mock {
		return nil
	}
	if c.High.Model == "" || !validAnswerTarget(c.High) {
		return fmt.Errorf("rules mode requires a configured ROUTER_T2 answer target")
	}
	if c.Low.Model != "" && !validAnswerTarget(c.Low) {
		return fmt.Errorf("invalid ROUTER_T0 answer target")
	}
	if len(c.SigningKey) < 32 {
		return fmt.Errorf("rules mode requires ROUTER_SIGNING_KEY with at least 32 bytes")
	}
	return nil
}

func validAnswerTarget(t target) bool {
	endpoint, err := url.Parse(t.BaseURL)
	return t.configured() && err == nil && (endpoint.Scheme == "https" || endpoint.Scheme == "http") &&
		endpoint.Hostname() != "" && endpoint.User == nil && endpoint.RawQuery == "" && endpoint.Fragment == ""
}

type answerDecision struct {
	Tier          answerTier `json:"tier"`
	Reason        string     `json:"reason"`
	PreTier       answerTier `json:"preTier"`
	PreReason     string     `json:"preReason"`
	HistorySource string     `json:"historySource"`
}

type answerConversation struct {
	id      string
	receipt string
}

var answerConversationID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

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
	named := specificProjects(query, s.projects.named(query))
	switch {
	case focused:
		return answerLow, "focused"
	case len(named) == 0 && (siteInfoQuery.MatchString(query) || navigationQuery.MatchString(query)) &&
		len(retrieve(query, corpus.chunks, s.projects)) == 1:
		return answerLow, "portal-navigation"
	case comparisonQuery.MatchString(query) && len(named) >= 2:
		return answerHigh, "project-comparison"
	case freshQuery.MatchString(question) && len(named) > 0:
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
			prior, _ := s.answerRules(question, historicalQuery, corpus, focusedReference(question, corpus.chunks).ID != "")
			floor = max(floor, prior)
		}
	}
	decision := &answerDecision{Tier: tier, Reason: reason, PreTier: tier, PreReason: reason, HistorySource: source}
	decision.raise(floor, "conversation-floor")
	return decision
}

func (d *answerDecision) raise(tier answerTier, reason string) {
	if d != nil && tier > d.Tier {
		d.Tier, d.Reason = tier, reason
	}
}

func (d *answerDecision) applyEvidence(chunks []reference) {
	if d != nil && d.PreReason != "focused" &&
		slices.ContainsFunc(chunks, func(chunk reference) bool { return strings.HasPrefix(chunk.DocumentID, "web-") }) {
		d.raise(answerHigh, "remote-evidence")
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
	ByTier    map[answerTier]int
	Fallbacks int
}

func (s *server) recordAnswerRoute(decision *answerDecision, fallback bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.answerRouting.ByTier[decision.Tier]++
	if fallback {
		s.answerRouting.Fallbacks++
	}
}
