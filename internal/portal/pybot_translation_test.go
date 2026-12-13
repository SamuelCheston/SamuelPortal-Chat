package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// chatTranslation 模拟进程按目标语给出可辨认的译文。
func chatTranslation(item translationWireItem) translationResult {
	result := okTranslation(item)
	if item.Target == languageChinese {
		result.Text = "中<" + item.Text + ">"
	}
	return result
}

func pyBotTranslationService(t *testing.T, mock *mockTranslationServer, upstream *hybridUpstream) *server {
	t.Helper()
	config := fixtureConfig(t)
	config.Mock = false
	config.SharedTranslation = true
	config.ChunkTranslation = true
	config.TranslationSocket = mock.socket
	config.Chat = target{BaseURL: upstream.serve(t).URL, Model: "site-chat"}
	config.AnswerRouting.PyBot = target{BaseURL: config.Chat.BaseURL, Model: "pybot"}
	config.AnswerRouting.PyBotFAQ = true
	service := fixtureServer(t, config)
	if service.translator == nil {
		t.Fatal("shared translation engine was not wired")
	}
	return service
}

func chatEvents(t *testing.T, body string) ([]event, string) {
	t.Helper()
	events, done := eventsFrom(t, strings.NewReader(body))
	if !done {
		t.Fatalf("stream did not finish: %s", body)
	}
	var text strings.Builder
	for _, item := range events {
		if item["type"] == "text-delta" {
			text.WriteString(item["delta"].(string))
		}
	}
	return events, text.String()
}

func roundTexts(events []event) string {
	var rounds strings.Builder
	for _, item := range events {
		if item["type"] == "data-pybot-round" {
			data, _ := json.Marshal(item["data"])
			rounds.Write(data)
		}
	}
	return rounds.String()
}

func translationPurposes(mock *mockTranslationServer) []string {
	var purposes []string
	for _, request := range mock.translateRequests() {
		for _, item := range request.Items {
			purposes = append(purposes, item.Purpose)
		}
	}
	return purposes
}

func queryTranslations(mock *mockTranslationServer) []string {
	var texts []string
	for _, request := range mock.translateRequests() {
		for _, item := range request.Items {
			if item.Purpose == translationPurposeQuery {
				texts = append(texts, item.Text)
			}
		}
	}
	return texts
}

func cachedEntries(t *testing.T, service *server) []string {
	t.Helper()
	entries, err := os.ReadDir(translationCacheDirectory(service.config.CacheRoot))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		t.Fatal(err)
	}
	var names []string
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	return names
}

func TestAnswerLanguageFollowsTheQuestion(t *testing.T) {
	service := translationService(t, newMockTranslationServer(t, okTranslation))
	for _, tc := range []struct{ question, locale, want string }{
		{"Tell me a joke", "zh-CN", languageEnglish},
		{"请 PyBot 讲个笑话", "en", languageChinese},
		{"Vicar 2027 年不支持哪些平台", "en", languageChinese},
		{"HRPAuth v2.1 是什么", "en", languageChinese},
		{"1 + 1 = ?", "zh-CN", languageChinese},
		{"1 + 1 = ?", "en", languageEnglish},
		{"こんにちは、元気ですか", "zh-CN", ""},
	} {
		if got := service.answerLanguage(tc.question, tc.locale); got != tc.want {
			t.Errorf("answerLanguage(%q, %q) = %q, want %q", tc.question, tc.locale, got, tc.want)
		}
	}
}

func TestPyBotChatTranslatesInputAndBody(t *testing.T) {
	mock := newMockTranslationServer(t, chatTranslation)
	upstream := &hybridUpstream{faq: hybridFAQHit}
	service := pyBotTranslationService(t, mock, upstream)
	events, text := chatEvents(t, hybridChat(t, service, "讲个笑话", "high"))

	calls := upstream.calls()
	if len(calls) != 1 || len(calls[0].Messages) != 1 || calls[0].Messages[0].Content != "EN<讲个笑话>" {
		t.Fatalf("PyBot did not receive the English copy: %+v", calls)
	}
	if text != "中<pybot reply>" {
		t.Fatalf("unexpected body: %q", text)
	}
	// 逐轮内容保持原文，只有最终正文回译。
	if rounds := roundTexts(events); !strings.Contains(rounds, "pybot reply") || strings.Contains(rounds, "中<") {
		t.Fatalf("rounds were translated: %s", rounds)
	}
	if purposes := translationPurposes(mock); strings.Join(purposes, ",") != translationPurposeChatInput+","+translationPurposeChatOutput {
		t.Fatalf("unexpected translation purposes: %v", purposes)
	}
	if entries := cachedEntries(t, service); len(entries) != 0 {
		t.Fatalf("session text entered the shared cache: %v", entries)
	}
}

func TestPyBotChatKeepsUpstreamBodyWhenTranslationFails(t *testing.T) {
	mock := newMockTranslationServer(t, func(item translationWireItem) translationResult {
		if item.Purpose == translationPurposeChatOutput {
			return translationResult{ID: item.ID, Status: translationStatusFailed, Target: item.Target, Failure: "timeout", Version: "mock-engine-1"}
		}
		return chatTranslation(item)
	})
	upstream := &hybridUpstream{faq: hybridFAQHit}
	service := pyBotTranslationService(t, mock, upstream)
	events, text := chatEvents(t, hybridChat(t, service, "讲个笑话", "high"))
	deltas := 0
	for _, item := range events {
		if item["type"] == "text-delta" {
			deltas++
		}
	}
	if text != "pybot reply" || deltas != 1 {
		t.Fatalf("failed translation did not fall back to one upstream body: %q in %d deltas", text, deltas)
	}
}

func TestPyBotChatWithoutEngineKeepsOriginalMessages(t *testing.T) {
	upstream := &hybridUpstream{faq: hybridFAQHit}
	config := fixtureConfig(t)
	config.Mock = false
	config.SharedTranslation = true
	config.TranslationSocket = filepath.Join(t.TempDir(), "missing.sock")
	config.Chat = target{BaseURL: upstream.serve(t).URL, Model: "site-chat"}
	config.AnswerRouting.PyBot = target{BaseURL: config.Chat.BaseURL, Model: "pybot"}
	config.AnswerRouting.PyBotFAQ = true
	service := fixtureServer(t, config)
	_, text := chatEvents(t, hybridChat(t, service, "讲个笑话", "high"))
	calls := upstream.calls()
	if len(calls) != 1 || calls[0].Messages[0].Content != "讲个笑话" {
		t.Fatalf("unavailable engine changed the request: %+v", calls)
	}
	if text != "pybot reply" {
		t.Fatalf("unavailable engine changed the body: %q", text)
	}
}

func TestPyBotFAQCarriesTranslationAndTranslatesBody(t *testing.T) {
	mock := newMockTranslationServer(t, chatTranslation)
	upstream := &hybridUpstream{faq: hybridFAQHit}
	service := pyBotTranslationService(t, mock, upstream)
	_, text := chatEvents(t, hybridChat(t, service, "官网在哪", ""))
	calls := upstream.calls()
	if len(calls) != 1 || calls[0].PyBotMode != pyBotModeFAQ || calls[0].Messages[0].Content != "EN<官网在哪>" {
		t.Fatalf("FAQ did not receive the English question: %+v", calls)
	}
	translation := calls[0].PyBotTranslation
	if translation == nil || translation.Target != languageChinese || translation.SourceQuestion != "官网在哪" {
		t.Fatalf("unexpected pybot_translation: %+v", translation)
	}
	if text != "中<FAQ answer>" {
		t.Fatalf("unexpected FAQ body: %q", text)
	}
}

func TestPyBotFAQKeepsOriginalQuestionWhenTranslationFails(t *testing.T) {
	mock := newMockTranslationServer(t, func(item translationWireItem) translationResult {
		if item.Purpose == translationPurposeChatInput {
			return translationResult{ID: item.ID, Status: translationStatusFailed, Target: item.Target, Failure: "timeout", Version: "mock-engine-1"}
		}
		return chatTranslation(item)
	})
	upstream := &hybridUpstream{faq: hybridFAQHit}
	service := pyBotTranslationService(t, mock, upstream)
	_, text := chatEvents(t, hybridChat(t, service, "官网在哪", ""))
	calls := upstream.calls()
	if len(calls) != 1 || calls[0].Messages[0].Content != "官网在哪" {
		t.Fatalf("failed input translation changed the question: %+v", calls)
	}
	translation := calls[0].PyBotTranslation
	if translation == nil || translation.Target != languageChinese || translation.SourceQuestion != "" {
		t.Fatalf("unexpected pybot_translation: %+v", translation)
	}
	if text != "中<FAQ answer>" {
		t.Fatalf("unexpected FAQ body: %q", text)
	}
}

func TestFAQHandoffReusesTheQuestionTranslation(t *testing.T) {
	mock := newMockTranslationServer(t, chatTranslation)
	upstream := &hybridUpstream{faq: hybridFAQMiss}
	service := pyBotTranslationService(t, mock, upstream)
	hybridChat(t, service, "官网在哪", "")
	purposes := translationPurposes(mock)
	if !slices.Contains(purposes, translationPurposeChatInput) {
		t.Fatalf("working question was not translated: %v", purposes)
	}
	if texts := queryTranslations(mock); len(texts) != 0 {
		t.Fatalf("the same question was translated again: %v", texts)
	}
}

func TestFAQHandoffTranslatesTheCompletedQuery(t *testing.T) {
	mock := newMockTranslationServer(t, chatTranslation)
	upstream := &hybridUpstream{faq: hybridFAQMiss}
	service := pyBotTranslationService(t, mock, upstream)
	hybridChat(t, service, "你好，官网在哪", "")
	// 补全后的文本与已翻译的工作问句不同，必须重新翻译。
	if texts := queryTranslations(mock); len(texts) != 1 || texts[0] == "官网在哪" || !strings.Contains(texts[0], "官网在哪") {
		t.Fatalf("completed query was not translated again: %v", texts)
	}
}

func TestEnglishMessagesRestoresOversizedTranslation(t *testing.T) {
	mock := newMockTranslationServer(t, func(item translationWireItem) translationResult {
		return translationResult{ID: item.ID, Status: translationStatusOK, Text: strings.Repeat("a", pyBotMaxMessageChars+1),
			Source: "zh", Target: item.Target, Version: "mock-engine-1"}
	})
	service := translationService(t, mock)
	original := []modelMessage{{Role: "user", Content: "讲个笑话"}}
	got := service.englishMessages(t.Context(), original, time.Second)
	if got[0].Content != "讲个笑话" || original[0].Content != "讲个笑话" {
		t.Fatalf("oversized translation was not restored: %+v", got)
	}
}

func TestFitPyBotMessagesDropsOldestPairs(t *testing.T) {
	long := strings.Repeat("a", 6000)
	messages := []modelMessage{{Role: "user", Content: "现在呢"}}
	for range 12 {
		messages = append([]modelMessage{{Role: "user", Content: long}, {Role: "assistant", Content: long}}, messages...)
	}
	fitted := fitPyBotMessages(messages)
	total := 0
	for _, item := range fitted {
		total += len([]rune(item.Content))
	}
	if total > pyBotMaxTotalChars || len(fitted) > pyBotMaxMessages {
		t.Fatalf("limits still exceeded: %d chars in %d messages", total, len(fitted))
	}
	if fitted[0].Role != "user" || fitted[len(fitted)-1].Content != "现在呢" {
		t.Fatalf("history pairs were not removed as a whole: %+v", fitted)
	}
}

func TestPyBotExperimentBuffersAndTranslatesBody(t *testing.T) {
	mock := newMockTranslationServer(t, chatTranslation)
	var requests []modelRequest
	shell := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input modelRequest
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			t.Error(err)
			return
		}
		requests = append(requests, input)
		write := func(delta event, reason string) {
			line, _ := json.Marshal(event{"choices": []event{{"delta": delta, "finish_reason": reason}}})
			fmt.Fprintf(w, "data: %s\n\n", line)
		}
		write(event{"pybot_round": event{"round": 1, "area": "meta", "selected": 0}}, "")
		write(event{"pybot_round": event{"round": 1, "area": "reply", "candidate": 0, "fragment": 0, "text": "pybot reply"}, "content": "pybot reply"}, "stop")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer shell.Close()
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("answer model was called") }))
	defer other.Close()

	config := fixtureConfig(t)
	config.Mock = false
	config.SharedTranslation = true
	config.ChunkTranslation = true
	config.TranslationSocket = mock.socket
	config.AnswerRouting = answerRoutingConfig{
		PyBotOnly: true, PyBotFAQ: true, Mode: "rules", SigningKey: strings.Repeat("test", 8),
		PyBot: target{Model: "pybot", BaseURL: shell.URL},
	}
	config.Chat = target{BaseURL: other.URL, Model: "chat"}
	service := fixtureServer(t, config)

	body, err := json.Marshal(event{
		"messages":        []event{{"id": "q", "role": "user", "parts": []event{{"type": "text", "text": "讲个笑话"}}}},
		"reasoningEffort": "high",
	})
	if err != nil {
		t.Fatal(err)
	}
	response := post(t, service, body, "zh-CN")
	if response.Code != http.StatusOK {
		t.Fatalf("HTTP %d: %s", response.Code, response.Body.String())
	}
	events, text := chatEvents(t, response.Body.String())
	if len(requests) != 1 || requests[0].Messages[len(requests[0].Messages)-1].Content != "EN<讲个笑话>" {
		t.Fatalf("PyBot did not receive the English copy: %+v", requests)
	}
	if text != "中<pybot reply>" {
		t.Fatalf("unexpected body: %q", text)
	}
	if rounds := roundTexts(events); !strings.Contains(rounds, "pybot reply") || strings.Contains(rounds, "中<") {
		t.Fatalf("rounds were translated: %s", rounds)
	}
}
