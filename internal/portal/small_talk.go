package portal

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"
)

var (
	smallTalkGreeting     = regexp.MustCompile(`(?i)^(?:hi|hello|hey|hiya|你好(?:呀|啊|哇|哦|吗)?|您好|哈[喽囉啰]|嗨(?:呀|啊)?|嘿|早(?:上好|安|啊|呀)?|中午好|午安|晚上好|晚安|good (?:morning|afternoon|evening|night))(?:\s+(?:there|everyone|friend))?$`)
	smallTalkPleasantry   = regexp.MustCompile(`(?i)^(?:how are you(?: doing)?|how(?:['’]s| is) it going|how have you been|what['’]s up|nice to meet you(?: too)?|thank(?: you|s)(?: very much| a lot)?|many thanks|you['’]re welcome|bye(?: bye)?|goodbye|see you(?: later)?|(?:你(?:最近|今天)?|最近|今天)(?:[过過]得)?(?:怎[么麼][样樣]|[还還]好[吗嗎]|好[吗嗎])|(?:你)?在(?:[吗嗎](?:呀|啊)?|干[嘛吗嗎]|做什[么麼])|(?:最近|今天)?忙[吗嗎]|吃饭了吗|吃飯了嗎|很高[兴興][认認][识識]你|[谢謝][谢謝](?:你|啦|啊)?|感[谢謝](?:你)?|不客[气氣]|再[见見]|拜拜)$`)
	smallTalkInvitation   = regexp.MustCompile(`(?i)^(?:(?:please )?(?:tell me a joke|make me laugh|let['’]s chat|want to chat|can we chat)(?: please)?|(?:陪我|一起|随便|隨便)?聊(?:天|会儿|會兒|一会儿|一會兒)(?:吧|吗|嗎)?|(?:给我|給我)?[讲講说說](?:个|個|一[个個])笑[话話](?:吧|好吗|好嗎)?)$`)
	smallTalkFollowUp     = regexp.MustCompile(`(?i)^(?:alright|all right|ok(?:ay)?|sure|why|what(?:['’]?s| is| was) my name|好[啊呀]|行|真的[嗎吗]?|[为為]什[么麼]|然[后後]呢)$`)
	smallTalkName         = regexp.MustCompile(`^(?:(?i:my name is|i am|i['’]m) (?:` + nameWord + `)(?: ` + nameWord + `){0,3}|(?i:i am samuel cheston)|我叫[\p{Han}]{1,4})$`)
	smallTalkNameQuestion = regexp.MustCompile(`^我叫(?:[你妳您他她它]|.*[吗嗎么麼呢])`)
	smallTalkDirective    = regexp.MustCompile(`(?i)^(?:(?:请|請)?(?:深[度入](?:思考|分析|推理)|仔[细細]思考|(?:详细|詳細)推理)|(?:please\s+)?(?:deep[\s-]+(?:thinking|reasoning|analysis)|think\s+(?:deeply|carefully)))\s*[,，:：]\s*`)
	pyBotRouteRequest     = regexp.MustCompile(`(?i)^` + pyBotRouteDirective + `\s*[.!。！]?$`)
	pyBotAddress          = regexp.MustCompile(`(?i)^(?:` + pyBotRouteDirective + `\s*[,，:：]\s*|(?:请|請)\s*pybot(?:\s*[,，:：]\s*|\s+)|(?:please\s+)?ask\s+pybot\s+to\s+|(?:please\s+)?pybot\s*[,，:：]\s*)`)
	smallTalkClauses      = regexp.MustCompile(`[,，、.!！。?？\n]+`)
)

// A name token is title-cased and can contain a hyphen or an apostrophe.
const nameWord = `\p{Lu}[\p{L}\p{M}]{0,31}(?:[-'’][\p{L}\p{M}]{1,31})?`

const pyBotRouteDirective = `(?:(?:[请請]\s*)?分流到\s*pybot|(?:please\s+)?route\s+to\s+pybot)`

func smallTalkText(question string) string {
	text := smallTalkDirective.ReplaceAllString(strings.TrimSpace(question), "")
	return pyBotAddress.ReplaceAllString(text, "")
}

func smallTalkScore(question string) int {
	score, clauses := 2, 0
	for _, clause := range smallTalkClauses.Split(smallTalkText(question), -1) {
		clause = strings.Join(strings.Fields(clause), " ")
		switch {
		case clause == "":
			continue
		case smallTalkGreeting.MatchString(clause), smallTalkPleasantry.MatchString(clause):
		case smallTalkInvitation.MatchString(clause), smallTalkFollowUp.MatchString(clause),
			smallTalkName.MatchString(clause) && !smallTalkNameQuestion.MatchString(clause):
			score = 1
		default:
			return 0
		}
		clauses++
	}
	if clauses == 0 {
		return 0
	}
	return score
}

func isSmallTalk(question, reasoningEffort string) bool {
	score := smallTalkScore(question)
	return score == 2 || (score == 1 && reasoningEffort != "high")
}

func smallTalkMessages(messages []message) []modelMessage {
	last := len(messages) - 1
	first := last
	remaining := 8192 - utf8.RuneCountInString(messages[last].Parts[0].Text)
	for first >= 2 && last-first < 6 {
		user, assistant := messages[first-2], messages[first-1]
		if user.Role != "user" || assistant.Role != "assistant" ||
			!isSmallTalk(user.Parts[0].Text, "") {
			break
		}
		remaining -= utf8.RuneCountInString(user.Parts[0].Text) + utf8.RuneCountInString(assistant.Parts[0].Text)
		if remaining < 0 {
			break
		}
		first -= 2
	}

	result := make([]modelMessage, 0, len(messages)-first)
	for _, item := range messages[first:] {
		text := item.Parts[0].Text
		if item.Role == "user" {
			text = smallTalkText(text)
		}
		result = append(result, modelMessage{Role: item.Role, Content: text})
	}
	return result
}

func (s *server) streamPyBotChat(ctx context.Context, stream uiStream, messages []modelMessage, conversationID, errorText string, explicitlyRequested bool) {
	selected := routeAuditDecision{Tier: "PyBot", Reason: "small-talk"}
	if explicitlyRequested {
		selected.Reason = "pybot-requested"
	}
	audit := s.startImprovementAudit(ctx, conversationID, selected, nil)
	defer s.routeAudit.record(audit)
	result := s.streamAuditedAnswer(ctx, &stream, s.config.AnswerRouting.PyBot, messages, true, audit, selected)
	fallback := !explicitlyRequested && ctx.Err() == nil && !errors.Is(result.err, errClientClosed) && result.retryable() && s.config.Chat.configured()
	s.recordPyBotRoute(fallback)
	if observation := improvementFrom(ctx); observation != nil {
		observation.fallback = fallback
	}
	if fallback {
		selected = routeAuditDecision{Tier: "default", Reason: "pybot-fallback"}
		result = s.streamAuditedAnswer(ctx, &stream, s.config.Chat, messages, true, audit, selected)
	}
	if explicitlyRequested && result.retryable() {
		result.terminated = false
		result.finish = ""
	}
	stream.finishAnswer(ctx, result, errorText)
}
