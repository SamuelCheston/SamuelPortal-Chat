package portal

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

type pyBotExperimentOptions struct {
	FAQ   bool `json:"faq"`
	Debug bool `json:"debug"`
}

var pyBotExperimentModels = map[answerTier]string{
	answerLow: "pybot", answerStandard: "pybot-thinking", answerHigh: "pybot-deep-thinking",
}

var pyBotSpeakerLabel = regexp.MustCompile(`^\[[^\]\n]+\] `)

func (s *server) experimentDecision(messages []message, question, effort string, conversation answerConversation, explicit bool) *answerDecision {
	fixed := func(tier answerTier, reason string) *answerDecision {
		return &answerDecision{Tier: tier, PreTier: tier, Reason: reason, PreReason: reason, HistorySource: "new"}
	}
	if explicit {
		return fixed(answerLow, "pybot-requested")
	}
	if isSmallTalk(question, effort) {
		return fixed(answerLow, "small-talk")
	}
	if !s.config.AnswerRouting.enabled() {
		return fixed(answerStandard, "routing-off")
	}
	corpus, err := s.references()
	if err != nil || s.projectsErr != nil {
		return fixed(answerStandard, "references-unavailable")
	}
	return s.decideAnswer(corpus, messages, question, normalizeSearchText(contextualize(messages, question)),
		len(focusedReferences(question, corpus.chunks)) > 0, conversation)
}

func pyBotExperimentHistory(messages []message, question string) []modelMessage {
	last := len(messages) - 1
	first := last
	remaining := 65536 - utf8.RuneCountInString(question)
	for first >= 2 {
		user, assistant := messages[first-2], messages[first-1]
		if user.Role != "user" || assistant.Role != "assistant" {
			break
		}
		userSize := utf8.RuneCountInString(user.Parts[0].Text)
		replySize := utf8.RuneCountInString(assistant.Parts[0].Text)
		remaining -= userSize + replySize
		if userSize > 8192 || replySize > 8192 || remaining < 0 {
			break
		}
		first -= 2
	}
	result := make([]modelMessage, 0, last-first+1)
	for _, item := range messages[first:last] {
		text := item.Parts[0].Text
		if item.Role == "user" {
			text = pyBotSpeakerLabel.ReplaceAllString(text, "")
		}
		result = append(result, modelMessage{Role: item.Role, Content: text})
	}
	return append(result, modelMessage{Role: "user", Content: question})
}

func (s *server) streamPyBotExperiment(ctx context.Context, stream uiStream, messages []message, question, locale, effort string, conversation answerConversation, explicit bool) {
	config := s.config.AnswerRouting
	smallTalk := explicit || isSmallTalk(question, effort)
	if !smallTalk {
		if addressed := strings.TrimSpace(pyBotAddress.ReplaceAllString(question, "")); addressed != "" {
			question = addressed
		}
	}
	decision := s.experimentDecision(messages, question, effort, conversation, explicit)
	target := config.PyBot
	target.Model = pyBotExperimentModels[decision.Tier]
	history := pyBotExperimentHistory(messages, question)
	if smallTalk {
		history = smallTalkMessages(messages)
		if explicit {
			history[len(history)-1].Content = "Hello"
			if locale == "zh-CN" {
				history[len(history)-1].Content = "你好"
			}
		}
	}
	// 语言判定取自原问；当前问句只准备一次英文内容，供本次上游请求的各轮使用。
	answerLanguage := s.answerLanguage(messages[len(messages)-1].Parts[0].Text, locale)
	upstream := s.englishMessages(ctx, history, pyBotInputBudget)
	if !stream.event(event{"type": "data-pybot-experiment", "data": map[string]bool{"enabled": true}}) ||
		!s.emitAnswerRoute(stream, conversation, decision) {
		return
	}
	emit := func(kind string, value any) bool {
		return stream.event(event{"type": "data-pybot-" + kind, "data": value})
	}
	if config.Debug && !emit("debug", event{"kind": "route", "model": target.Model, "decision": decision}) {
		return
	}

	selected := routeAuditDecision{Tier: string(decision.Tier), Reason: decision.Reason}
	audit := s.startImprovementAudit(ctx, conversation.id, selected, decision)
	defer s.routeAudit.record(audit)
	start := time.Now()
	s.recordPyBotExperiment(decision.Tier)
	input := modelRequest{Messages: upstream, Stream: true, PyBotExperiment: &pyBotExperimentOptions{FAQ: config.PyBotFAQ, Debug: config.Debug}}
	result := s.relayPyBotExperiment(ctx, stream, target, input, decision.Tier, start, emit, answerLanguage)
	improvementFrom(ctx).note(ctx, selected.Tier, result)
	if audit != nil {
		attempt := routeAuditAttempt{At: start.UTC(), routeAuditDecision: selected, Model: target.Model, Outcome: auditOutcome(ctx, result)}
		if endpoint, err := url.Parse(target.BaseURL); err == nil {
			attempt.Host = endpoint.Host
		}
		var status modelHTTPError
		if errors.As(result.err, &status) {
			attempt.HTTPStatus = int(status)
		}
		audit.Attempts = append(audit.Attempts, attempt)
	}
}

func (s *server) relayPyBotExperiment(ctx context.Context, stream uiStream, target target, input modelRequest, tier answerTier, start time.Time, emit func(string, any) bool, answerLanguage string) answerAttempt {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	type update struct {
		data string
		err  error
	}
	updates := make(chan update)
	send := func(u update) bool {
		select {
		case updates <- u:
			return true
		case <-ctx.Done():
			return false
		}
	}
	go func() {
		resp, err := s.modelCall(ctx, target, input)
		if err == nil {
			defer resp.Close()
			err = scanSSE(resp, func(data string) error {
				if !send(update{data: data}) {
					return ctx.Err()
				}
				if data == "[DONE]" {
					return io.EOF
				}
				return nil
			})
		}
		send(update{err: err})
	}()

	const textID = "pybot-text"
	var outcome answerAttempt
	var status bool
	// 需要回译时完整正文先缓冲，逐轮内容仍按原有时机发送。
	buffered := s.translator != nil && answerLanguage != ""
	var body strings.Builder
	debug := input.PyBotExperiment.Debug
	stage, round := "connection", 0
	type threshold struct {
		scope string
		ms    int64
		stage string
		round int
	}
	limits := []threshold{{scope: "portal-request", ms: 120000}}
	if tier != answerLow {
		limits = append(limits, threshold{scope: "thinking-total", ms: 15000})
	}
	noteTimeouts := func() {
		elapsed := time.Since(start).Milliseconds()
		for i := range limits {
			limit := &limits[i]
			if limit.stage == "" && elapsed >= limit.ms {
				limit.stage, limit.round = stage, round
			}
		}
	}
	heartbeat := time.NewTicker(4 * time.Second)
	defer heartbeat.Stop()
loop:
	for {
		select {
		case <-ctx.Done():
			outcome.err = ctx.Err()
			return outcome
		case <-heartbeat.C:
			if debug {
				noteTimeouts()
			}
			if _, err := io.WriteString(stream.writer, ": keep-alive\n\n"); err != nil || http.NewResponseController(stream.writer).Flush() != nil {
				outcome.err = errClientClosed
				return outcome
			}
		case u := <-updates:
			if debug {
				noteTimeouts()
			}
			if u.data == "" {
				outcome.err = u.err
				break loop
			}
			if u.data == "[DONE]" {
				outcome.terminated = true
				break loop
			}
			var chunk struct {
				Error   json.RawMessage
				Choices []struct {
					FinishReason string `json:"finish_reason"`
					Delta        struct {
						Content string
						FAQ     json.RawMessage `json:"pybot_faq"`
						Round   json.RawMessage `json:"pybot_round"`
						Debug   json.RawMessage `json:"pybot_debug"`
						Status  json.RawMessage `json:"pybot_status"`
						Tools   json.RawMessage `json:"tool_calls"`
					}
				}
			}
			if err := json.Unmarshal([]byte(u.data), &chunk); err != nil {
				outcome.err = err
				break loop
			}
			if len(chunk.Error) > 0 && string(chunk.Error) != "null" {
				outcome.err = errModelStreamRejected
				break loop
			}
			if len(chunk.Choices) == 0 {
				continue
			}
			choice := chunk.Choices[0]
			delta := choice.Delta
			for _, extension := range []struct {
				kind  string
				value json.RawMessage
			}{{"faq", delta.FAQ}, {"round", delta.Round}, {"status", delta.Status}, {"debug", delta.Debug}} {
				if len(extension.value) == 0 || string(extension.value) == "null" || extension.kind == "debug" && !debug {
					continue
				}
				if extension.kind == "status" {
					status = true
				}
				if extension.kind == "debug" {
					var phase struct {
						Kind, Stage string
						Round       int
					}
					if json.Unmarshal(extension.value, &phase) == nil && phase.Kind == "phase" {
						stage, round = phase.Stage, phase.Round
						continue
					}
				}
				if !emit(extension.kind, extension.value) {
					outcome.err = errClientClosed
					return outcome
				}
			}
			if len(delta.Tools) > 0 && string(delta.Tools) != "null" && string(delta.Tools) != "[]" {
				status = true
				if !emit("status", event{"code": "unexpected-tool-call", "toolCalls": delta.Tools}) {
					outcome.err = errClientClosed
					return outcome
				}
			}
			if delta.Content != "" {
				stage, round = "transport", 0
				if !outcome.started {
					outcome.started = true
					outcome.firstText = time.Now()
					if !buffered && !stream.startText(textID, "") {
						outcome.err = errClientClosed
						return outcome
					}
				}
				if buffered {
					body.WriteString(delta.Content)
				} else if !stream.event(event{"type": "text-delta", "id": textID, "delta": delta.Content}) {
					outcome.err = errClientClosed
					return outcome
				}
			}
			if choice.FinishReason != "" {
				outcome.finish = choice.FinishReason
			}
		}
	}

	if !buffered {
		outcome.firstVisible = outcome.firstText
	} else if outcome.started {
		text := body.String()
		if outcome.complete() {
			stopHeartbeat := stream.keepAlive(pyBotHeartbeat)
			text = s.translateBody(ctx, text, answerLanguage, pyBotOutputBudget)
			stopHeartbeat()
		}
		if !stream.emitBodyText(textID, "", text) {
			outcome.err = errClientClosed
			return outcome
		}
		outcome.firstVisible = time.Now()
	}
	if debug {
		noteTimeouts()
		elapsed := time.Since(start).Milliseconds()
		for _, limit := range limits {
			if limit.stage != "" {
				emit("debug", event{"kind": "timeout", "scope": limit.scope, "stage": limit.stage, "round": limit.round,
					"elapsedMs": elapsed, "thresholdMs": limit.ms, "overrunMs": elapsed - limit.ms})
			}
		}
		emit("debug", event{"kind": "timing", "stage": "portal-request", "elapsedMs": elapsed,
			"upstreamFirstTextMs": elapsedMs(start, outcome.firstText), "firstVisibleMs": elapsedMs(start, outcome.firstVisible)})
	}
	code := ""
	switch {
	case outcome.err != nil:
		var upstream modelHTTPError
		if errors.As(outcome.err, &upstream) {
			code = "upstream-http"
		} else {
			code = "incomplete"
		}
	case !outcome.terminated || outcome.finish == "":
		code = "incomplete"
	case !status && outcome.finish != "stop":
		code = "upstream-" + outcome.finish
	case !status && !outcome.started:
		code = "empty"
	}
	if code != "" {
		details := event{"code": code}
		var upstream modelHTTPError
		if errors.As(outcome.err, &upstream) {
			details["httpStatus"] = int(upstream)
		}
		emit("status", details)
		if outcome.err == nil {
			outcome.err = errModelStreamRejected
		}
	} else if status {
		outcome.err = errModelStreamRejected
	}
	if outcome.started {
		stream.event(event{"type": "text-end", "id": textID})
	}
	reason := "stop"
	if outcome.err != nil {
		reason = "error"
	}
	stream.event(event{"type": "finish", "finishReason": reason})
	stream.send("[DONE]")
	return outcome
}
