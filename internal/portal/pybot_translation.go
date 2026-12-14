package portal

import (
	"context"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// 首版只支持中文和英文。明确属于其他语言时保留原文，并记为不支持的方向。
const (
	languageChinese = "zh"
	languageEnglish = "en"
	languageOther   = "other"
)

// pybot2openai 的兼容范围：单条 8192 字符、合计 65536 字符、最多 129 条消息。
const (
	pyBotMaxMessageChars = 8192
	pyBotMaxTotalChars   = 65536
	pyBotMaxMessages     = 129
	pyBotInputBudget     = 6 * time.Second
	pyBotOutputBudget    = 10 * time.Second
	pyBotHeartbeat       = 4 * time.Second
	pyBotTextChunk       = 240
)

// pyBotTranslationOptions 随启用 FAQ 的请求交给 pybot2openai。target 指定最终
// 回答语言；source_question 只在工作问句经翻译时携带对应的未翻译任务；faq 是
// Portal 预热的英文副本，只用于形成译问候选。
type pyBotTranslationOptions struct {
	Target         string              `json:"target"`
	SourceQuestion string              `json:"source_question,omitempty"`
	FAQ            []pyBotFAQCopyEntry `json:"faq,omitempty"`
}

var (
	pyBotFencedCode = regexp.MustCompile("(?s)```.*?```")
	pyBotInlineCode = regexp.MustCompile("`[^`]*`")
	pyBotLink       = regexp.MustCompile(`https?://\S+`)
	pyBotQuoted     = regexp.MustCompile(`[“"「『][^”"」』\n]*[”"」』]`)
)

// detectLanguage 先排除代码、引文、链接和项目名，再按提问主体判断自然语言。
// 返回 zh、en、other（明确的其他语言）或空（无法识别）。
func (s *server) detectLanguage(text string) string {
	cleaned := pyBotFencedCode.ReplaceAllString(text, " ")
	cleaned = pyBotInlineCode.ReplaceAllString(cleaned, " ")
	cleaned = pyBotLink.ReplaceAllString(cleaned, " ")
	cleaned = pyBotQuoted.ReplaceAllString(cleaned, " ")
	for _, project := range s.projects.Projects {
		if project.pattern != nil {
			cleaned = project.pattern.ReplaceAllString(cleaned, " ")
		}
	}
	var han, other, words int
	inWord := false
	for _, char := range cleaned {
		switch {
		case unicode.Is(unicode.Han, char):
			han++
			inWord = false
		case unicode.Is(unicode.Latin, char):
			if !inWord {
				words++
				inWord = true
			}
		case unicode.IsLetter(char):
			other++
			inWord = false
		default:
			inWord = false
		}
	}
	switch {
	case other > 0 && other >= han && other >= words:
		return languageOther
	case han > 0 && han >= words:
		return languageChinese
	case words > 0:
		return languageEnglish
	case han > 0:
		return languageChinese
	default:
		return ""
	}
}

// answerLanguage 依据本轮原问题的自然语言决定回答语言，界面语言只在无法识别时
// 兜底。其他语言返回空，正文保留原文。
func (s *server) answerLanguage(question, locale string) string {
	switch language := s.detectLanguage(question); language {
	case languageChinese, languageEnglish:
		return language
	case languageOther:
		return ""
	}
	if locale == "zh-CN" {
		return languageChinese
	}
	return languageEnglish
}

// englishMessages 复制入选消息并逐条准备英文内容，角色、顺序和分句边界不变。
// 失败按消息恢复原文；译文单条超限同样按输入翻译失败处理，不切掉后半问。
func (s *server) englishMessages(ctx context.Context, messages []modelMessage, budget time.Duration) []modelMessage {
	if s.translator == nil || len(messages) == 0 {
		return messages
	}
	var pending []int
	var texts []string
	for index, item := range messages {
		if item.Role != "user" && item.Role != "assistant" {
			continue
		}
		if s.detectLanguage(item.Content) != languageChinese {
			continue
		}
		pending = append(pending, index)
		texts = append(texts, item.Content)
	}
	if len(texts) == 0 {
		return messages
	}
	results := s.translateTexts(ctx, translationPurposeChatInput, languageEnglish, texts, budget)
	copied := append([]modelMessage(nil), messages...)
	for position, index := range pending {
		result := results[position]
		if result.Status != translationStatusOK || result.Text == "" || utf8.RuneCountInString(result.Text) > pyBotMaxMessageChars {
			continue
		}
		copied[index].Content = result.Text
	}
	return fitPyBotMessages(copied)
}

// fitPyBotMessages 按 pybot2openai 的限制复核转换后的消息。合计或条数超限时
// 移除最旧的完整历史对，当前问句保持完整。
func fitPyBotMessages(messages []modelMessage) []modelMessage {
	total := 0
	for _, item := range messages {
		total += utf8.RuneCountInString(item.Content)
	}
	result := messages
	for len(result) > 1 && (total > pyBotMaxTotalChars || len(result) > pyBotMaxMessages) {
		if result[0].Role != "user" || result[1].Role != "assistant" {
			break
		}
		total -= utf8.RuneCountInString(result[0].Content) + utf8.RuneCountInString(result[1].Content)
		result = result[2:]
	}
	return result
}

// translateBody 把上游完整正文译成回答语言。任一段失败时整份使用上游原答。
func (s *server) translateBody(ctx context.Context, body, target string, budget time.Duration) string {
	if s.translator == nil || target == "" || strings.TrimSpace(body) == "" {
		return body
	}
	language := s.detectLanguage(body)
	if language != languageChinese && language != languageEnglish || language == target {
		return body
	}
	results := s.translateTexts(ctx, translationPurposeChatOutput, target, []string{body}, budget)
	if results[0].Status != translationStatusOK || results[0].Text == "" {
		return body
	}
	return results[0].Text
}

// elapsedMs 返回相对起点的毫秒数，没有记录时为 -1。
func elapsedMs(start, at time.Time) int64 {
	if at.IsZero() {
		return -1
	}
	return at.Sub(start).Milliseconds()
}

// remainingBudget 取上下文剩余时间；没有截止时间时使用给定上限。
func remainingBudget(ctx context.Context, limit time.Duration) time.Duration {
	if deadline, ok := ctx.Deadline(); ok {
		if remaining := time.Until(deadline); remaining < limit {
			return remaining
		}
	}
	return limit
}

// emitBodyText 在缓冲完成后按现有正文事件分块发送一份完整正文。
func (stream uiStream) emitBodyText(id, debug, text string) bool {
	if !stream.startText(id, debug) {
		return false
	}
	runes := []rune(text)
	for len(runes) > 0 {
		size := min(len(runes), pyBotTextChunk)
		if !stream.event(event{"type": "text-delta", "id": id, "delta": string(runes[:size])}) {
			return false
		}
		runes = runes[size:]
	}
	return true
}

// keepAlive 在等待上游或译文期间按间隔写 SSE 注释。返回的函数停止心跳并等待
// 写入结束，之后主流程才可以继续写正文事件。
func (stream uiStream) keepAlive(interval time.Duration) func() {
	done := make(chan struct{})
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				if _, err := io.WriteString(stream.writer, ": keep-alive\n\n"); err != nil {
					return
				}
				if http.NewResponseController(stream.writer).Flush() != nil {
					return
				}
			}
		}
	}()
	return func() {
		close(done)
		<-finished
	}
}
