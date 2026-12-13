package portal

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"strings"
	"time"
)

// streamPyBotChatHybrid relays one streaming PyBot chat request. Round results
// stay buffered until the answer is known to stand. 需要回译时完整正文同样先
// 缓冲，校验通过后再经现有正文事件分块发送。
func (s *server) streamPyBotChatHybrid(ctx context.Context, stream *uiStream, target target, messages []modelMessage, answerLanguage string) ([]json.RawMessage, answerAttempt) {
	response, err := s.modelCall(ctx, target, modelRequest{Messages: messages, Stream: true, PyBotMode: pyBotModeChat})
	if err != nil {
		return nil, answerAttempt{err: err}
	}
	defer response.Close()
	if !stream.stepStarted {
		stream.stepStarted = stream.event(event{"type": "start-step"})
		if !stream.stepStarted {
			return nil, answerAttempt{err: errClientClosed}
		}
	}

	buffered := s.translator != nil && answerLanguage != ""
	var body strings.Builder
	stopHeartbeat := func() {}
	if buffered {
		stopHeartbeat = stream.keepAlive(pyBotHeartbeat)
	}

	var outcome answerAttempt
	var rounds []json.RawMessage
	outcome.err = scanSSE(response, func(data string) error {
		if data == "[DONE]" {
			outcome.terminated = true
			return io.EOF
		}
		var chunk struct {
			Error   json.RawMessage
			Choices []struct {
				FinishReason string `json:"finish_reason"`
				Delta        struct {
					Content string
					Round   json.RawMessage `json:"pybot_round"`
					Status  json.RawMessage `json:"pybot_status"`
					Tools   json.RawMessage `json:"tool_calls"`
				}
			}
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return err
		}
		if len(chunk.Error) > 0 && string(chunk.Error) != "null" {
			return errModelStreamRejected
		}
		if len(chunk.Choices) == 0 {
			return nil
		}
		choice := chunk.Choices[0]
		if len(choice.Delta.Round) > 0 && string(choice.Delta.Round) != "null" {
			rounds = append(rounds, choice.Delta.Round)
		}
		// Chat never declares the escalation tool and never reports a failure
		// as a usable answer.
		if len(choice.Delta.Status) > 0 && string(choice.Delta.Status) != "null" {
			return errModelStreamRejected
		}
		if len(choice.Delta.Tools) > 0 && string(choice.Delta.Tools) != "null" && string(choice.Delta.Tools) != "[]" {
			return errModelStreamRejected
		}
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
		if !outcome.started {
			outcome.started = true
			if !buffered && !stream.startText("txt-0", stream.routeDebug(target.Model)) {
				return errClientClosed
			}
		}
		if buffered {
			body.WriteString(delta)
			return nil
		}
		if !stream.event(event{"type": "text-delta", "id": "txt-0", "delta": delta}) {
			return errClientClosed
		}
		return nil
	})
	stopHeartbeat()
	if !buffered {
		outcome.firstVisible = outcome.firstText
		return rounds, outcome
	}
	if !outcome.started {
		return rounds, outcome
	}
	text := body.String()
	if outcome.complete() {
		text = s.translateBody(ctx, text, answerLanguage, pyBotOutputBudget)
	}
	if !stream.emitBodyText("txt-0", stream.routeDebug(target.Model), text) {
		return rounds, answerAttempt{started: true, firstText: outcome.firstText, finish: outcome.finish,
			terminated: outcome.terminated, err: errClientClosed}
	}
	outcome.firstVisible = time.Now()
	return rounds, outcome
}

func (s *server) streamPyBotChat(ctx context.Context, stream uiStream, messages []message, decision frontDecision, conversation answerConversation, locale, errorText string, explicit bool) {
	selected := routeAuditDecision{Tier: "PyBot", Reason: decision.Reason}
	audit := s.startImprovementAudit(ctx, conversation.id, selected, nil)
	defer s.routeAudit.record(audit)

	history := smallTalkMessages(messages)
	if explicit {
		greeting := "Hello"
		if locale == "zh-CN" {
			greeting = "你好"
		}
		history[len(history)-1].Content = greeting
	}
	// 语言判定取自原问，译文不参与重新分流。原消息留给回退和客户端历史。
	answerLanguage := s.answerLanguage(messages[len(messages)-1].Parts[0].Text, locale)
	upstream := s.englishMessages(ctx, history, pyBotInputBudget)
	target := s.pyBotTarget(decision.Model)
	start := time.Now()
	rounds, result := s.streamPyBotChatHybrid(ctx, &stream, target, upstream, answerLanguage)
	improvementFrom(ctx).note(ctx, "PyBot", result)
	if audit != nil {
		attempt := routeAuditAttempt{At: start.UTC(), routeAuditDecision: selected, Model: target.Model,
			Outcome: auditOutcome(ctx, result), Thinking: pyBotThinkingNote(decision.Thinking)}
		if endpoint, err := url.Parse(target.BaseURL); err == nil {
			attempt.Host = endpoint.Host
		}
		var status modelHTTPError
		if errors.As(result.err, &status) {
			attempt.HTTPStatus = int(status)
		}
		audit.Attempts = append(audit.Attempts, attempt)
	}
	if s.config.AnswerRouting.Debug && !stream.event(event{"type": "data-pybot-debug", "data": event{
		"kind": "route", "model": target.Model, "reason": decision.Reason, "rounds": decision.Rounds,
		"thinking": decision.Thinking, "elapsedMs": time.Since(start).Milliseconds(),
		"upstreamFirstTextMs": elapsedMs(start, result.firstText), "firstVisibleMs": elapsedMs(start, result.firstVisible),
	}}) {
		return
	}

	fallback := !explicit && ctx.Err() == nil && !errors.Is(result.err, errClientClosed) && result.retryable() && s.config.Chat.configured()
	s.recordPyBotRoute(fallback)
	if observation := improvementFrom(ctx); observation != nil {
		observation.fallback = fallback
	}
	if fallback {
		// The attempted rounds belong to an answer that never reached the user.
		if s.config.AnswerRouting.Debug && !stream.event(event{"type": "data-pybot-debug", "data": event{"kind": "handoff", "from": target.Model, "reason": "pybot-fallback"}}) {
			return
		}
		selected = routeAuditDecision{Tier: "default", Reason: "pybot-fallback"}
		result = s.streamAuditedAnswer(ctx, &stream, s.config.Chat, history, true, audit, selected, decision.Thinking)
	} else if decision.Rounds > 1 && result.started {
		emitPyBotRounds(stream, rounds)
	}
	if explicit && result.retryable() {
		result.terminated = false
		result.finish = ""
	}
	stream.finishAnswer(ctx, result, errorText)
}

func pyBotThinkingNote(thinking bool) string {
	if thinking {
		return "thinking-on"
	}
	return "thinking-off"
}
