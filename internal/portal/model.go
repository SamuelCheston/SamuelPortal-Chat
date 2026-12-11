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
	Model          string         `json:"model"`
	Messages       []modelMessage `json:"messages"`
	Temperature    float64        `json:"temperature"`
	MaxTokens      int            `json:"max_tokens"`
	Stream         bool           `json:"stream,omitempty"`
	Tools          []any          `json:"tools,omitempty"`
	ToolChoice     any            `json:"tool_choice,omitempty"`
	EnableThinking *bool          `json:"enable_thinking,omitempty"`
}

type completion struct {
	Choices []struct {
		Message      modelMessage `json:"message"`
		Delta        modelMessage `json:"delta"`
		FinishReason string       `json:"finish_reason"`
	} `json:"choices"`
	Error json.RawMessage `json:"error"`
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
	response, err := s.modelCall(ctx, target, input)
	if err != nil {
		return modelMessage{}, err
	}
	defer response.Close()
	var result completion
	if err := json.NewDecoder(io.LimitReader(response, 2<<20)).Decode(&result); err != nil {
		return modelMessage{}, err
	}
	if len(result.Choices) == 0 || len(result.Error) > 0 && string(result.Error) != "null" {
		return modelMessage{}, errors.New("model response has no choices")
	}
	return result.Choices[0].Message, nil
}

type modelHTTPError int

func (status modelHTTPError) Error() string { return fmt.Sprintf("model returned HTTP %d", status) }

type answerAttempt struct {
	started    bool
	finish     string
	terminated bool
	err        error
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

func (s *server) streamAnswer(ctx context.Context, stream uiStream, prepared preparedRequest, conversation answerConversation, errorText string) {
	decision := prepared.AnswerRouting
	model := s.config.Chat
	if decision != nil {
		model = s.answerTarget(decision.Tier)
	}
	stepStarted := false
	startStep := func() bool {
		if !stepStarted {
			stepStarted = stream.event(event{"type": "start-step"})
		}
		return stepStarted
	}
	if decision != nil && !s.emitAnswerRoute(stream, conversation, decision) {
		return
	}
	result := s.streamAnswerAttempt(ctx, stream, model, prepared.Messages, startStep, decision != nil)
	if errors.Is(result.err, errClientClosed) {
		return
	}
	escalated := decision != nil && decision.Tier != answerHigh && ctx.Err() == nil && result.retryable()
	if escalated {
		decision.raise(answerHigh, "upstream-fallback")
		if !s.emitAnswerRoute(stream, conversation, decision) {
			return
		}
		result = s.streamAnswerAttempt(ctx, stream, s.answerTarget(answerHigh), prepared.Messages, startStep, true)
	}
	if decision != nil {
		s.recordAnswerRoute(decision, escalated)
	}
	if errors.Is(result.err, errClientClosed) || ctx.Err() != nil {
		return
	}
	if result.started && !stream.event(event{"type": "text-end", "id": "txt-0"}) {
		return
	}
	if result.err != nil && !errors.Is(result.err, io.EOF) || !result.terminated && result.finish == "" {
		stream.event(event{"type": "error", "errorText": errorText})
	} else {
		stream.event(event{"type": "finish-step"})
		stream.event(event{"type": "finish", "finishReason": finishReason(result.finish)})
	}
	stream.send("[DONE]")
}

func (s *server) streamAnswerAttempt(ctx context.Context, stream uiStream, target target, messages []modelMessage, startStep func() bool, detectBlank bool) answerAttempt {
	response, err := s.modelCall(ctx, target, modelRequest{
		Messages: messages, Temperature: .2, MaxTokens: 1200, Stream: true,
	})
	if err != nil {
		return answerAttempt{err: err}
	}
	defer response.Close()
	if !startStep() {
		return answerAttempt{err: errClientClosed}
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
			if !stream.event(event{"type": "text-start", "id": "txt-0"}) {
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
