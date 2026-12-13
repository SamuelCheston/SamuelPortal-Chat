package portal

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"
)

const (
	pyBotEscalationTool = "escalate_model"
	pyBotFAQMiss        = "faq-miss"
)

func (s *server) askPyBotFAQ(ctx context.Context, question string) (string, string, *routeAuditAttempt) {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	target := s.config.AnswerRouting.PyBot
	attempt := &routeAuditAttempt{At: time.Now().UTC(), Model: target.Model, Outcome: "error",
		routeAuditDecision: routeAuditDecision{Tier: "PyBot", Reason: "pybot-faq"}}
	if endpoint, err := url.Parse(target.BaseURL); err == nil {
		attempt.Host = endpoint.Host
	}
	choice, err := s.completeChoice(ctx, target, modelRequest{
		Messages:   []modelMessage{{Role: "user", Content: question}},
		MaxTokens:  1200,
		ToolChoice: "auto",
		Tools: []any{map[string]any{
			"type": "function",
			"function": map[string]any{
				"name": pyBotEscalationTool, "parameters": map[string]any{
					"type": "object", "properties": map[string]any{}, "additionalProperties": false,
				},
			},
		}},
	})
	var status modelHTTPError
	if errors.As(err, &status) {
		attempt.HTTPStatus = int(status)
	}
	result := choice.Message
	answer := strings.TrimSpace(result.Content)
	finish := choice.FinishReason
	switch {
	case err != nil:
		attempt.Outcome = auditOutcome(ctx, answerAttempt{err: err})
	case finish == "length":
		attempt.Outcome = "truncated"
	case finish == "content_filter":
		attempt.Outcome = "filtered"
	case result.Role == "assistant" && len(result.ToolCalls) == 0 && answer != "" && (finish == "" || finish == "stop"):
		attempt.Outcome = "answered"
	case result.Role == "assistant" && validPyBotEscalation(result.ToolCalls) && answer == "" && (finish == "" || finish == "tool_calls"):
		attempt.Outcome = pyBotFAQMiss
	}
	s.recordPyBotRoute(attempt.Outcome != "answered" && attempt.Outcome != pyBotFAQMiss)
	if attempt.Outcome == pyBotFAQMiss {
		return "", truncateChars(strings.TrimSpace(result.ReasoningContent), 500), attempt
	}
	if attempt.Outcome != "answered" {
		return "", "", attempt
	}
	return answer, "", attempt
}

func validPyBotEscalation(calls []toolCall) bool {
	if len(calls) != 1 || calls[0].Type != "function" || calls[0].ID == "" || calls[0].Function.Name != pyBotEscalationTool {
		return false
	}
	var arguments map[string]json.RawMessage
	return json.Unmarshal([]byte(calls[0].Function.Arguments), &arguments) == nil && arguments != nil && len(arguments) == 0
}

func (s *server) streamPyBotFAQ(ctx context.Context, stream uiStream, answer, conversationID string, attempt *routeAuditAttempt) {
	audit := s.startImprovementAudit(ctx, conversationID, attempt.routeAuditDecision, nil)
	if audit != nil {
		audit.At = attempt.At
		audit.Attempts = []routeAuditAttempt{*attempt}
		defer s.routeAudit.record(audit)
	}
	if ctx.Err() != nil || !stream.event(event{"type": "start-step"}) || !stream.startText("txt-0", stream.routeDebug(attempt.Model)) ||
		!stream.event(event{"type": "text-delta", "id": "txt-0", "delta": answer}) {
		return
	}
	result := answerAttempt{started: true, terminated: true, finish: "stop", firstText: time.Now()}
	improvementFrom(ctx).note(ctx, "PyBot", result)
	stream.finishAnswer(ctx, result, "")
}
