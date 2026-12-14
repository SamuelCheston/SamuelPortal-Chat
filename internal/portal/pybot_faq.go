package portal

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	pyBotEscalationTool = "escalate_model"
	pyBotFAQMiss        = "faq-miss"
	pyBotModeChat       = "chat"
	pyBotModeFAQ        = "faq"
	pyBotFAQBudget      = 5 * time.Second
)

func (s *server) pyBotTarget(model string) target {
	selected := s.config.AnswerRouting.PyBot
	selected.Model = model
	return selected
}

func pyBotEscalationToolDefinition() []any {
	return []any{map[string]any{
		"type": "function",
		"function": map[string]any{
			"name": pyBotEscalationTool, "parameters": map[string]any{
				"type": "object", "properties": map[string]any{}, "additionalProperties": false,
			},
		},
	}}
}

// pyBotQuestionTranslation 记录本轮已准备好的工作问句译文，供同一请求内的
// 检索复用。source 是送去翻译的原文，english 是对应译文。
type pyBotQuestionTranslation struct {
	source  string
	english string
}

// askPyBotFAQ asks PyBot for one complete FAQ answer. Every outcome other than
// an adopted answer hands the request to the regular answer path. 工作问句先译
// 英，原问随 pybot_translation 交给上游核对；输入、调用和回译共享同一子预算。
func (s *server) askPyBotFAQ(ctx context.Context, question, model, answerLanguage string) (string, []json.RawMessage, string, *routeAuditAttempt, pyBotQuestionTranslation) {
	attempt := &routeAuditAttempt{At: time.Now().UTC(), Model: model, Outcome: "error",
		routeAuditDecision: routeAuditDecision{Tier: "PyBot", Reason: "pybot-faq"}}
	target := s.pyBotTarget(model)
	if endpoint, err := url.Parse(target.BaseURL); err == nil {
		attempt.Host = endpoint.Host
	}
	budget, cancel := context.WithTimeout(ctx, pyBotFAQBudget)
	defer cancel()
	upstream, translation, reuse := s.englishFAQQuestion(budget, question, answerLanguage)
	choice, err := s.completeChoice(budget, target, modelRequest{
		Messages:         []modelMessage{{Role: "user", Content: upstream}},
		MaxTokens:        1200,
		ToolChoice:       "auto",
		Tools:            pyBotEscalationToolDefinition(),
		PyBotMode:        pyBotModeFAQ,
		PyBotTranslation: translation,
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
		switch {
		case ctx.Err() != nil:
			attempt.Outcome = "canceled"
		case errors.Is(budget.Err(), context.DeadlineExceeded):
			attempt.Outcome = "timeout"
		default:
			attempt.Outcome = "error"
		}
	case len(result.PyBotStatus) > 0 && string(result.PyBotStatus) != "null":
		attempt.Outcome = "error"
	case finish == "length":
		attempt.Outcome = "truncated"
	case finish == "content_filter":
		attempt.Outcome = "filtered"
	case result.Role == "assistant" && len(result.ToolCalls) == 0 && answer != "" && (finish == "" || finish == "stop"):
		attempt.Outcome = "answered"
	case result.Role == "assistant" && validPyBotEscalation(result.ToolCalls) && answer == "" && (finish == "" || finish == "tool_calls"):
		attempt.Outcome = pyBotFAQMiss
	case len(result.ToolCalls) > 0:
		attempt.Outcome = "invalid-tool"
	default:
		attempt.Outcome = "empty"
	}
	s.recordPyBotRoute(attempt.Outcome != "answered" && attempt.Outcome != pyBotFAQMiss)
	reasoning := truncateChars(strings.TrimSpace(result.ReasoningContent), 500)
	if attempt.Outcome != "answered" {
		return "", nil, reasoning, attempt, reuse
	}
	// 已取得有效原答时，回译超时直接交付原答。
	answer = s.translateBody(budget, answer, answerLanguage, remainingBudget(budget, pyBotFAQBudget))
	return answer, result.PyBotRounds, "", attempt, reuse
}

// englishFAQQuestion 准备英文工作问句。英文问题无需前译也能通过对象启用英文
// 副本；译文失败或单条超限时沿用原问，不携带未翻译任务。
func (s *server) englishFAQQuestion(ctx context.Context, question, answerLanguage string) (string, *pyBotTranslationOptions, pyBotQuestionTranslation) {
	if s.translator == nil || answerLanguage == "" {
		return question, nil, pyBotQuestionTranslation{}
	}
	translation := &pyBotTranslationOptions{Target: answerLanguage, FAQ: s.englishFAQCopy()}
	if s.detectLanguage(question) != languageChinese {
		return question, translation, pyBotQuestionTranslation{}
	}
	results := s.translateTexts(ctx, translationPurposeChatInput, languageEnglish, []string{question}, remainingBudget(ctx, pyBotFAQBudget))
	if results[0].Status != translationStatusOK || results[0].Text == "" || utf8.RuneCountInString(results[0].Text) > pyBotMaxMessageChars {
		return question, translation, pyBotQuestionTranslation{}
	}
	translation.SourceQuestion = question
	return results[0].Text, translation, pyBotQuestionTranslation{source: question, english: results[0].Text}
}

func validPyBotEscalation(calls []toolCall) bool {
	if len(calls) != 1 || calls[0].Type != "function" || calls[0].ID == "" || calls[0].Function.Name != pyBotEscalationTool {
		return false
	}
	var arguments map[string]json.RawMessage
	return json.Unmarshal([]byte(calls[0].Function.Arguments), &arguments) == nil && arguments != nil && len(arguments) == 0
}

func (s *server) streamPyBotFAQ(ctx context.Context, stream uiStream, answer string, rounds []json.RawMessage, conversationID string, attempt *routeAuditAttempt, thinking bool) {
	audit := s.startImprovementAudit(ctx, conversationID, attempt.routeAuditDecision, nil)
	if audit != nil {
		audit.At = attempt.At
		audit.Attempts = []routeAuditAttempt{*attempt}
		defer s.routeAudit.record(audit)
	}
	if ctx.Err() != nil || !stream.event(event{"type": "start-step"}) || !stream.startText("txt-0", stream.routeDebug(attempt.Model)) {
		return
	}
	if thinking {
		emitPyBotRounds(stream, rounds)
	}
	if !stream.event(event{"type": "text-delta", "id": "txt-0", "delta": answer}) {
		return
	}
	result := answerAttempt{started: true, terminated: true, finish: "stop", firstText: time.Now()}
	improvementFrom(ctx).note(ctx, "PyBot", result)
	stream.finishAnswer(ctx, result, "")
}

// emitPyBotRounds publishes the rounds PyBot actually ran. Callers buffer them
// until the answer is known to stand.
func emitPyBotRounds(stream uiStream, rounds []json.RawMessage) {
	for _, round := range rounds {
		var value any
		if json.Unmarshal(round, &value) != nil {
			continue
		}
		if !stream.event(event{"type": "data-pybot-round", "data": value}) {
			return
		}
	}
}
