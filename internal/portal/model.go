package portal

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

type modelMessage struct {
	Role       string     `json:"role"`
	Content    string     `json:"content"`
	ToolCalls  []toolCall `json:"tool_calls,omitempty"`
	ToolCallID string     `json:"tool_call_id,omitempty"`
}

type toolCall struct {
	ID       string       `json:"id"`
	Type     string       `json:"type"`
	Function toolFunction `json:"function"`
}

type toolFunction struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type modelRequest struct {
	Model            string                   `json:"model"`
	Messages         []modelMessage           `json:"messages"`
	Temperature      float64                  `json:"temperature"`
	MaxTokens        int                      `json:"max_tokens,omitempty"`
	PyBotExperiment  *pyBotExperimentOptions  `json:"pybot_experiment,omitempty"`
	PyBotMode        string                   `json:"pybot_mode,omitempty"`
	PyBotTranslation *pyBotTranslationOptions `json:"pybot_translation,omitempty"`
	Stream           bool                     `json:"stream,omitempty"`
	Tools            []any                    `json:"tools,omitempty"`
	ToolChoice       any                      `json:"tool_choice,omitempty"`
	EnableThinking   *bool                    `json:"enable_thinking,omitempty"`
}

type completionChoice struct {
	Message struct {
		modelMessage
		ReasoningContent string            `json:"reasoning_content"`
		Refusal          string            `json:"refusal"`
		PyBotRounds      []json.RawMessage `json:"pybot_rounds"`
		PyBotStatus      json.RawMessage   `json:"pybot_status"`
	} `json:"message"`
	Delta        modelMessage `json:"delta"`
	FinishReason string       `json:"finish_reason"`
}

// thinkingPlan records what the request asked for and what the target can do.
type thinkingPlan struct {
	Requested bool
	Declared  bool
}

// forRequest builds a per-request copy so concurrent turns never share a
// thinking flag. A target that does not declare the capability keeps its
// compatible configuration.
func (t target) forRequest(requested bool) (target, thinkingPlan) {
	plan := thinkingPlan{Requested: requested}
	request := t
	if t.EnableThinking == nil {
		return request, plan
	}
	plan.Declared = true
	value := requested
	request.EnableThinking = &value
	return request, plan
}

func (p thinkingPlan) note() string {
	switch {
	case !p.Declared:
		return "thinking-unconfirmed"
	case p.Requested:
		return "thinking-on"
	default:
		return "thinking-off"
	}
}

type completion struct {
	Choices []completionChoice `json:"choices"`
	Error   json.RawMessage    `json:"error"`
}

func (s *server) modelCall(ctx context.Context, target target, input modelRequest) (io.ReadCloser, error) {
	input.Model = target.Model
	input.EnableThinking = target.EnableThinking
	body, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, target.BaseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	if target.APIKey != "" {
		request.Header.Set("Authorization", "Bearer "+target.APIKey)
	}
	if input.Stream {
		request.Header.Set("Accept", "text/event-stream")
	}
	response, err := s.client.Do(request)
	if err != nil {
		return nil, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		response.Body.Close()
		return nil, modelHTTPError(response.StatusCode)
	}
	return response.Body, nil
}

func (s *server) complete(ctx context.Context, target target, input modelRequest) (modelMessage, error) {
	choice, err := s.completeChoice(ctx, target, input)
	return choice.Message.modelMessage, err
}

func (s *server) completeChoice(ctx context.Context, target target, input modelRequest) (completionChoice, error) {
	response, err := s.modelCall(ctx, target, input)
	if err != nil {
		return completionChoice{}, err
	}
	defer response.Close()
	var result completion
	if err := json.NewDecoder(io.LimitReader(response, 2<<20)).Decode(&result); err != nil {
		return completionChoice{}, err
	}
	if len(result.Choices) == 0 || len(result.Error) > 0 && string(result.Error) != "null" {
		return completionChoice{}, errors.New("model response has no choices")
	}
	return result.Choices[0], nil
}

type modelHTTPError int

func (status modelHTTPError) Error() string { return fmt.Sprintf("model returned HTTP %d", status) }

type answerAttempt struct {
	// firstText 是上游首次产生正文的时间，firstVisible 是用户首次看到正文的
	// 时间。缓冲回译时两者不同，分别记录。
	firstText    time.Time
	firstVisible time.Time
	started      bool
	finish       string
	terminated   bool
	err          error
}

// complete 表示上游按协议交出了完整正文，可以进入回译。
func (result answerAttempt) complete() bool {
	return result.terminated && (result.err == nil || errors.Is(result.err, io.EOF))
}

func (result answerAttempt) retryable() bool {
	if result.started || errors.Is(result.err, errModelStreamRejected) || result.finish == "content_filter" || result.finish == "tool_calls" || result.finish == "function_call" {
		return false
	}
	var status modelHTTPError
	if errors.As(result.err, &status) {
		return status == http.StatusRequestTimeout || status == http.StatusTooManyRequests || status >= 500
	}
	return true
}

func (s *server) streamAnswer(ctx context.Context, stream uiStream, prepared preparedRequest, conversation answerConversation, faqAttempt *routeAuditAttempt, errorText string, thinking bool, answerModel string) {
	decision := prepared.AnswerRouting
	model := s.config.Chat
	selected := routeAuditDecision{Tier: "default", Reason: "routing-off"}
	if answerModel != "" {
		// 手动选择优先：直接用所选模型作答，不分档、不在上游失败时升档。
		model.Model = answerModel
		decision = nil
		selected = routeAuditDecision{Tier: "manual", Reason: "visitor-model"}
	} else if decision != nil {
		model = s.answerTarget(decision.Tier)
		selected = routeAuditDecision{Tier: string(decision.Tier), Reason: decision.Reason}
	}
	if decision != nil && !s.emitAnswerRoute(stream, conversation, decision) {
		return
	}
	if faqAttempt != nil && faqAttempt.Outcome == pyBotFAQMiss {
		stream.debugEscalatedFrom = faqAttempt.Model
	}
	audit := s.startImprovementAudit(ctx, conversation.id, selected, decision)
	if audit != nil && faqAttempt != nil {
		audit.Attempts = append(audit.Attempts, *faqAttempt)
	}
	defer s.routeAudit.record(audit)
	result := s.streamAuditedAnswer(ctx, &stream, model, prepared.Messages, decision != nil, audit, selected, thinking)
	if errors.Is(result.err, errClientClosed) {
		return
	}
	escalated := decision != nil && decision.Tier != answerHigh && ctx.Err() == nil && result.retryable()
	if escalated {
		decision.raise(answerHigh, "upstream-fallback")
		if !s.emitAnswerRoute(stream, conversation, decision) {
			return
		}
		selected = routeAuditDecision{Tier: string(answerHigh), Reason: decision.Reason}
		// The raised target declares its own thinking capability.
		result = s.streamAuditedAnswer(ctx, &stream, s.answerTarget(answerHigh), prepared.Messages, true, audit, selected, thinking)
	}
	if observation := improvementFrom(ctx); observation != nil {
		observation.fallback = escalated || (faqAttempt != nil && faqAttempt.Outcome != pyBotFAQMiss)
	}
	if decision != nil {
		s.recordAnswerRoute(decision, escalated)
	}
	stream.finishAnswer(ctx, result, errorText)
}

func (stream uiStream) finishAnswer(ctx context.Context, result answerAttempt, errorText string) {
	if errors.Is(result.err, errClientClosed) || ctx.Err() != nil {
		return
	}
	if result.started && !stream.event(event{"type": "text-end", "id": "txt-0"}) {
		return
	}
	if result.err != nil && !errors.Is(result.err, io.EOF) || !result.terminated && result.finish == "" {
		stream.event(event{"type": "error", "errorText": errorText})
	} else {
		if stream.improvementQuestionID != "" && !result.firstText.IsZero() &&
			(result.finish == "" || result.finish == "stop" || result.finish == "length") {
			stream.event(event{"type": "data-improvement-answer", "data": stream.improvementQuestionID, "transient": true})
		}
		stream.event(event{"type": "finish-step"})
		stream.event(event{"type": "finish", "finishReason": finishReason(result.finish)})
	}
	stream.send("[DONE]")
}

func (s *server) streamAnswerAttempt(ctx context.Context, stream *uiStream, target target, messages []modelMessage, detectBlank bool) answerAttempt {
	response, err := s.modelCall(ctx, target, modelRequest{
		Messages: messages, Temperature: .2, MaxTokens: 1200, Stream: true,
	})
	if err != nil {
		return answerAttempt{err: err}
	}
	defer response.Close()
	if !stream.stepStarted {
		stream.stepStarted = stream.event(event{"type": "start-step"})
		if !stream.stepStarted {
			return answerAttempt{err: errClientClosed}
		}
	}

	var outcome answerAttempt
	var leading strings.Builder
	outcome.err = scanSSE(response, func(data string) error {
		if data == "[DONE]" {
			outcome.terminated = true
			return io.EOF
		}
		var result completion
		if err := json.Unmarshal([]byte(data), &result); err != nil {
			return err
		}
		if len(result.Error) > 0 && string(result.Error) != "null" {
			return errModelStreamRejected
		}
		if len(result.Choices) == 0 {
			return nil
		}
		choice := result.Choices[0]
		if choice.FinishReason != "" {
			outcome.finish = choice.FinishReason
		}
		delta := choice.Delta.Content
		if delta == "" {
			return nil
		}
		if outcome.firstText.IsZero() && strings.TrimSpace(delta) != "" {
			outcome.firstText = time.Now()
		}
		if !outcome.started && detectBlank {
			if strings.TrimSpace(delta) == "" {
				if remaining := 4096 - leading.Len(); remaining > 0 && len(delta) <= remaining {
					leading.WriteString(delta)
				}
				return nil
			}
			delta = leading.String() + delta
		}
		if !outcome.started {
			outcome.started = true
			if !stream.startText("txt-0", stream.routeDebug(target.Model)) {
				return errClientClosed
			}
		}
		if !stream.event(event{"type": "text-delta", "id": "txt-0", "delta": delta}) {
			return errClientClosed
		}
		return nil
	})
	return outcome
}

var (
	errClientClosed        = errors.New("client stream closed")
	errModelStreamRejected = errors.New("model returned a stream error")
)

func finishReason(reason string) string {
	switch reason {
	case "stop", "length":
		return reason
	case "content_filter":
		return "content-filter"
	case "tool_calls", "function_call":
		return "tool-calls"
	default:
		return "other"
	}
}

func scanSSE(source io.Reader, read func(string) error) error {
	scanner := bufio.NewScanner(source)
	scanner.Buffer(make([]byte, 4096), 1<<20)
	var lines []string
	eventBytes := 0
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" && len(lines) > 0 {
			if err := read(strings.Join(lines, "\n")); err != nil {
				return err
			}
			lines = lines[:0]
			eventBytes = 0
		}
		if value, ok := strings.CutPrefix(line, "data:"); ok {
			eventBytes += len(value) + 1
			if eventBytes > 1<<20 {
				return errors.New("model event exceeds size limit")
			}
			lines = append(lines, strings.TrimPrefix(value, " "))
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	if len(lines) > 0 {
		return read(strings.Join(lines, "\n"))
	}
	return nil
}
