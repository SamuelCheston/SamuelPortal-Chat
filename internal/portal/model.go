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
		return nil, fmt.Errorf("model returned HTTP %d", response.StatusCode)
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

func (s *server) streamAnswer(ctx context.Context, stream uiStream, messages []modelMessage, errorText string) {
	response, err := s.modelCall(ctx, s.config.Chat, modelRequest{
		Messages: messages, Temperature: .2, MaxTokens: 1200, Stream: true,
	})
	if err != nil {
		if ctx.Err() == nil {
			stream.event(event{"type": "error", "errorText": errorText})
		}
		stream.send("[DONE]")
		return
	}
	defer response.Close()

	const id = "txt-0"
	started := false
	finish := ""
	upstreamDone := false
	if !stream.event(event{"type": "start-step"}) {
		return
	}
	err = scanSSE(response, func(data string) error {
		if data == "[DONE]" {
			upstreamDone = true
			return io.EOF
		}
		var result completion
		if err := json.Unmarshal([]byte(data), &result); err != nil {
			return err
		}
		if len(result.Error) > 0 && string(result.Error) != "null" {
			return errors.New("model returned a stream error")
		}
		if len(result.Choices) == 0 {
			return nil
		}
		choice := result.Choices[0]
		if choice.FinishReason != "" {
			finish = choice.FinishReason
		}
		if choice.Delta.Content == "" {
			return nil
		}
		if !started {
			started = true
			if !stream.event(event{"type": "text-start", "id": id}) {
				return errClientClosed
			}
		}
		if !stream.event(event{"type": "text-delta", "id": id, "delta": choice.Delta.Content}) {
			return errClientClosed
		}
		return nil
	})
	if errors.Is(err, errClientClosed) || ctx.Err() != nil {
		return
	}
	if started {
		stream.event(event{"type": "text-end", "id": id})
	}
	if err != nil && !errors.Is(err, io.EOF) || !upstreamDone && finish == "" {
		stream.event(event{"type": "error", "errorText": errorText})
	} else {
		stream.event(event{"type": "finish-step"})
		stream.event(event{"type": "finish", "finishReason": finishReason(finish)})
	}
	stream.send("[DONE]")
}

var errClientClosed = errors.New("client stream closed")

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
