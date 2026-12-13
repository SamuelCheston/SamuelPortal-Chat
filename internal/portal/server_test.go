package portal

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

const healthQuestion = "What does /api/health return?"

func fixtureConfig(t *testing.T) Config {
	t.Helper()
	root := t.TempDir()
	base := filepath.Join("..", "..")
	for _, file := range []string{
		"messages/en.json", "messages/zh-CN.json", "content/config/projects.json",
		"content/references/portal.en.md", "content/skills/portal-fixed/SKILL.md",
	} {
		source := filepath.Join(base, file)
		if file == "content/config/projects.json" || file == "content/references/portal.en.md" {
			source = filepath.Join("testdata", "fixture", file)
		}
		raw, err := os.ReadFile(source)
		if err != nil {
			t.Fatal(err)
		}
		destination := filepath.Join(root, file)
		if err := os.MkdirAll(filepath.Dir(destination), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(destination, raw, 0644); err != nil {
			t.Fatal(err)
		}
	}
	return Config{
		Root: root, Web: root, BuildID: "fixture-build", SiteURL: "https://portal.example.test",
		Mock: true, Chat: target{BaseURL: defaultBaseURL, Model: "site-chat"},
		Research: target{BaseURL: defaultBaseURL, Model: "site-research"},
	}
}

func fixtureServer(t *testing.T, config Config) *server {
	t.Helper()
	handler, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	return handler.(*server)
}

func payload(t *testing.T, question string, extra any) []byte {
	t.Helper()
	request := map[string]any{"messages": []message{{ID: "question", Role: "user", Parts: []part{{Type: "text", Text: question}}}}}
	if extra != nil {
		request["modelConfig"] = extra
	}
	raw, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func post(t *testing.T, service *server, body []byte, locale string) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(http.MethodPost, "/api/chat", bytes.NewReader(body))
	request.Header.Set("Accept-Language", locale)
	recorder := httptest.NewRecorder()
	service.ServeHTTP(recorder, request)
	return recorder
}

func eventsFrom(t *testing.T, body io.Reader) (events []event, done bool) {
	t.Helper()
	err := scanSSE(body, func(data string) error {
		if data == "[DONE]" {
			done = true
			return nil
		}
		var value event
		if err := json.Unmarshal([]byte(data), &value); err != nil {
			return err
		}
		events = append(events, value)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return
}

func TestLegacyMockStreamContract(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	result := post(t, service, payload(t, healthQuestion, nil), "en")
	if result.Code != 200 || result.Header().Get("X-Vercel-AI-UI-Message-Stream") != "v1" ||
		result.Header().Get("Content-Type") != "text/event-stream" || result.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("unexpected headers %d %v", result.Code, result.Header())
	}
	recording, err := os.Open("testdata/legacy-mock.sse")
	if err != nil {
		t.Fatal(err)
	}
	defer recording.Close()
	want, wantDone := eventsFrom(t, recording)
	got, gotDone := eventsFrom(t, result.Body)
	normalize := func(events []event) ([]string, string) {
		var kinds []string
		var text strings.Builder
		for _, value := range events {
			kinds = append(kinds, value["type"].(string))
			if delta, ok := value["delta"].(string); ok {
				text.WriteString(delta)
			}
		}
		return kinds, text.String()
	}
	wantKinds, wantText := normalize(want)
	gotKinds, gotText := normalize(got)
	if !gotDone || !wantDone || !slices.Equal(gotKinds, wantKinds) || gotText != wantText || got[0]["messageId"] == "" {
		t.Fatalf("events differ: got %v %q, want %v %q", gotKinds, gotText, wantKinds, wantText)
	}
}

func TestDebugMockReplyAndHistory(t *testing.T) {
	config := fixtureConfig(t)
	t.Setenv("ROUTER_DEBUG", "")
	config.AnswerRouting.Debug = ConfigFromEnvironment(config.Root, config.Web, config.BuildID).AnswerRouting.Debug
	service := fixtureServer(t, config)
	body := []byte(`{"debugMode":true,"messages":[{"id":"question","role":"user","parts":[{"type":"text","text":"你好"}]}]}`)
	if response := post(t, service, body, "zh-CN"); response.Code != http.StatusOK || strings.Contains(response.Body.String(), "routeDebug") {
		t.Fatalf("request enabled router debug with the server setting unset (HTTP %d): %s", response.Code, response.Body.String())
	}

	t.Setenv("ROUTER_DEBUG", "true")
	config.AnswerRouting.Debug = ConfigFromEnvironment(config.Root, config.Web, config.BuildID).AnswerRouting.Debug
	service = fixtureServer(t, config)
	body = []byte(`{"debugMode":false,"messages":[{"id":"question","role":"user","parts":[{"type":"text","text":"你好"}]}]}`)
	response := post(t, service, body, "zh-CN")
	events, done := eventsFrom(t, response.Body)
	var metadata json.RawMessage
	var text strings.Builder
	for _, value := range events {
		switch value["type"] {
		case "text-start":
			var err error
			metadata, err = json.Marshal(value["providerMetadata"])
			if err != nil {
				t.Fatal(err)
			}
		case "text-delta":
			text.WriteString(value["delta"].(string))
		}
	}
	wantAnswer := text.String()
	const marker = "当前消息由模拟模式处理，未调用后置模型。"
	if response.Code != http.StatusOK || !done || wantAnswer == "" || strings.Contains(wantAnswer, marker) ||
		!strings.Contains(string(metadata), marker) {
		t.Fatalf("unexpected debug response (HTTP %d): %q", response.Code, text.String())
	}
	assistant, err := json.Marshal(message{ID: "answer", Role: "assistant", Parts: []part{
		{Type: "text", Text: text.String(), ProviderMetadata: metadata},
	}})
	if err != nil {
		t.Fatal(err)
	}
	history := sanitizeMessages([]json.RawMessage{assistant, json.RawMessage(`{"id":"follow-up","role":"user","parts":[{"type":"text","text":"继续"}]}`)})
	if len(history) != 2 || history[0].Parts[0].Text != wantAnswer {
		t.Fatalf("model history = %+v, want assistant text %q", history, wantAnswer)
	}
}

func TestRequestRejectionsAndLegacySettings(t *testing.T) {
	config := fixtureConfig(t)
	service := fixtureServer(t, config)
	for _, item := range []struct {
		name   string
		body   []byte
		status int
	}{
		{"empty", nil, 400},
		{"malformed", []byte("{"), 400},
		{"not a message list", []byte(`{"messages":1}`), 400},
		{"oversize", bytes.Repeat([]byte("x"), maxBodyBytes+1), 413},
		{"blank question", payload(t, " ", nil), 400},
		{"long question", payload(t, strings.Repeat("问", 4001), nil), 400},
		{"obsolete visitor model", payload(t, "question", map[string]any{"baseUrl": "https://test.invalid", "apiKey": "visitor-secret", "temperature": 0}), 400},
	} {
		t.Run(item.name, func(t *testing.T) {
			response := post(t, service, item.body, "zh-CN")
			var problem map[string]string
			if err := json.Unmarshal(response.Body.Bytes(), &problem); err != nil {
				t.Fatal(err)
			}
			if response.Code != item.status || response.Header().Get("Cache-Control") != "no-store" ||
				problem["error"] == "" || strings.Contains(problem["error"], "visitor-secret") {
				t.Fatalf("unexpected response %d %s", response.Code, response.Body)
			}
			if item.name == "obsolete visitor model" && !strings.Contains(problem["error"], "刷新") {
				t.Fatalf("missing localized refresh prompt: %v", problem)
			}
		})
	}
	config.Mock = false
	service = fixtureServer(t, config)
	empty := map[string]any{"baseUrl": "", "model": "", "apiKey": "", "temperature": nil, "maxOutputTokens": nil}
	response := post(t, service, payload(t, healthQuestion, empty), "en")
	if response.Code != 503 || !strings.Contains(response.Body.String(), "not configured") {
		t.Fatalf("empty legacy configuration did not reach configured model validation: %d %s", response.Code, response.Body)
	}
}

func TestLiveStreamAndCancellation(t *testing.T) {
	canceled := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" || r.Header.Get("Authorization") != "Bearer site-only" {
			t.Error("incorrect site model request")
		}
		var input modelRequest
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.Model != "site-chat" || !input.Stream {
			t.Errorf("incorrect upstream input: %v", err)
		}
		current := input.Messages[len(input.Messages)-1].Content
		if strings.Contains(current, "return error") {
			http.Error(w, "private upstream detail", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		if !strings.Contains(current, "empty response") {
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Captured legacy delta\"}}]}\n\n")
			w.(http.Flusher).Flush()
		}
		if strings.Contains(current, "wait for cancel") {
			<-r.Context().Done()
			close(canceled)
			return
		}
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
	}))
	defer upstream.Close()

	config := fixtureConfig(t)
	config.Mock = false
	config.Chat = target{BaseURL: upstream.URL, Model: "site-chat", APIKey: "site-only"}
	service := fixtureServer(t, config)
	for _, test := range []struct {
		name     string
		question string
		want     string
		finish   bool
	}{
		{"live", healthQuestion, "Captured legacy delta", true},
		{"error", "/api/health return error", "Generation failed.", false},
		{"empty", "/api/health empty response", "", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			result := post(t, service, payload(t, test.question, nil), "en")
			events, done := eventsFrom(t, result.Body)
			assertLegacyEvents(t, test.name, events, done)
			var text strings.Builder
			finish, errorEvent := false, false
			for _, event := range events {
				switch event["type"] {
				case "finish":
					finish = true
				case "text-delta":
					text.WriteString(event["delta"].(string))
				case "error":
					errorEvent = true
					text.WriteString(event["errorText"].(string))
				}
			}
			if !done || finish != test.finish || errorEvent == test.finish || !strings.Contains(text.String(), test.want) ||
				test.want == "" && text.Len() != 0 || strings.Contains(text.String(), "private upstream detail") {
				t.Fatalf("unexpected events: %#v", events)
			}
		})
	}

	httpServer := httptest.NewServer(service)
	defer httpServer.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, httpServer.URL+"/api/chat",
		bytes.NewReader(payload(t, "/api/health wait for cancel", nil)))
	if err != nil {
		t.Fatal(err)
	}
	response, err := httpServer.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	seen := errors.New("received delta")
	var partial []event
	if err := scanSSE(response.Body, func(data string) error {
		var value event
		if err := json.Unmarshal([]byte(data), &value); err != nil {
			return err
		}
		partial = append(partial, value)
		if value["type"] == "text-delta" {
			return seen
		}
		return nil
	}); !errors.Is(err, seen) {
		t.Fatalf("live stream did not deliver a delta: %v", err)
	}
	assertLegacyEvents(t, "canceled", partial, false)
	cancel()
	response.Body.Close()
	select {
	case <-canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("canceling the client did not cancel the upstream stream")
	}
	deadline := time.Now().Add(time.Second)
	for len(service.active) != 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if len(service.active) != 0 {
		t.Fatal("canceled stream leaked a concurrency slot")
	}
}

func TestHealthLocaleAndReleaseIdentity(t *testing.T) {
	config := fixtureConfig(t)
	config.Chat = target{BaseURL: "https://example.test/v1", Model: "chat", APIKey: "sensitive"}
	service := fixtureServer(t, config)
	if err := os.WriteFile(filepath.Join(config.Web, "index.html"), []byte(`<html lang="en"><head><!-- portal-metadata --></head></html>`), 0644); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.AddCookie(&http.Cookie{Name: "samuel-portal-locale", Value: "zh-CN"})
	request.Header.Set("Accept-Language", "en")
	recorder := httptest.NewRecorder()
	service.ServeHTTP(recorder, request)
	if recorder.Code != 200 || !strings.Contains(recorder.Body.String(), `lang="zh-CN"`) ||
		!strings.Contains(recorder.Body.String(), `https://portal.example.test/opengraph-image`) ||
		strings.Contains(recorder.Body.String(), "<!-- portal-metadata -->") {
		t.Fatalf("unexpected home response %d %s", recorder.Code, recorder.Body)
	}
	recorder = httptest.NewRecorder()
	service.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	var health map[string]any
	if err := json.Unmarshal(recorder.Body.Bytes(), &health); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != 200 || health["buildId"] != "fixture-build" || health["referenceCount"] != float64(1) ||
		health["modelMode"] != "mock" || strings.Contains(recorder.Body.String(), "sensitive") {
		t.Fatalf("unexpected health response %d %s", recorder.Code, recorder.Body)
	}
	for _, field := range []string{"remoteReferences", "referenceAgent", "referenceSync", "queryRouting", "contextBudget", "translationCache", "referenceLanguage"} {
		if _, ok := health[field].(map[string]any); !ok {
			t.Fatalf("missing health entry %s", field)
		}
	}
}

func assertLegacyEvents(t *testing.T, label string, actual []event, done bool) {
	t.Helper()
	fixture, err := os.Open("testdata/legacy-" + label + ".sse")
	if err != nil {
		t.Fatal(err)
	}
	defer fixture.Close()
	expected, expectedDone := eventsFrom(t, fixture)
	if expectedDone != done || len(expected) != len(actual) {
		t.Fatalf("stream %s differs: %#v", label, actual)
	}
	for i := range expected {
		delete(expected[i], "messageId")
		delete(actual[i], "messageId")
		want, _ := json.Marshal(expected[i])
		got, _ := json.Marshal(actual[i])
		if !bytes.Equal(want, got) {
			t.Fatalf("stream %s event %d: got %s, want %s", label, i, got, want)
		}
	}
}

func TestRateLimitAndConcurrentRequestLimit(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	invalid := []byte("{")
	for i := 0; i < 20; i++ {
		if response := post(t, service, invalid, "en"); response.Code != 400 {
			t.Fatalf("request %d got status %d", i, response.Code)
		}
	}
	if response := post(t, service, invalid, "en"); response.Code != 429 || response.Header().Get("Retry-After") == "" {
		t.Fatalf("rate limit is missing: %d %v", response.Code, response.Header())
	}
	service = fixtureServer(t, fixtureConfig(t))
	for i := 0; i < cap(service.active); i++ {
		service.active <- struct{}{}
	}
	if response := post(t, service, invalid, "en"); response.Code != 503 {
		t.Fatalf("concurrency quota is missing: %d", response.Code)
	}
}

func TestLocaleLookupMatchesLegacy(t *testing.T) {
	for header, language := range map[string]string{
		"zh-CN,zh;q=0.9":             "zh-CN",
		"fr-FR,zh-CN;q=0.8,en;q=0.7": "zh-CN",
		"zh-CN-x-test":               "zh-CN",
		"zh-TW":                      "en",
		"zh-Hans-CN":                 "en",
		"not a locale,zh-CN":         "en",
		"en-GB,zh-CN;q=0.5":          "en",
	} {
		request := httptest.NewRequest(http.MethodGet, "/", nil)
		request.Header.Set("Accept-Language", header)
		if actual := requestLocale(request); actual != language {
			t.Errorf("Accept-Language %q got %q, want %q", header, actual, language)
		}
	}
}
