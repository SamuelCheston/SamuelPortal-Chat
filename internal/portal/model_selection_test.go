package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
)

func manualChatBody(t *testing.T, answerModel string) []byte {
	t.Helper()
	raw, err := json.Marshal(map[string]any{
		"conversationId": "thread-a", "answerModel": answerModel,
		"messages": []message{{ID: "question", Role: "user", Parts: []part{{Type: "text", Text: healthQuestion}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestModelCatalogSources(t *testing.T) {
	t.Run("whitelist skips the upstream list", func(t *testing.T) {
		upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			t.Error("whitelist must not query the upstream model list")
		}))
		defer upstream.Close()
		catalog := newModelCatalog(target{BaseURL: upstream.URL, Model: "site"}, []string{"alpha", "beta", "alpha"}, nil)
		models, selectable := catalog.options(t.Context())
		if !selectable || !slices.Equal(models, []string{"site", "alpha", "beta"}) {
			t.Fatalf("models = %v, selectable = %v", models, selectable)
		}
	})

	t.Run("upstream list is cached and keeps the default model", func(t *testing.T) {
		var calls int
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/models" || r.Header.Get("Authorization") != "Bearer secret" {
				t.Errorf("unexpected model list request %s %q", r.URL.Path, r.Header.Get("Authorization"))
			}
			calls++
			fmt.Fprint(w, `{"data":[{"id":"alpha"},{"id":"  "},{"id":"beta"}]}`)
		}))
		defer upstream.Close()
		catalog := newModelCatalog(target{BaseURL: upstream.URL, Model: "site", APIKey: "secret"}, nil, nil)
		for range 2 {
			models, selectable := catalog.options(t.Context())
			if !selectable || !slices.Equal(models, []string{"site", "alpha", "beta"}) {
				t.Fatalf("models = %v, selectable = %v", models, selectable)
			}
		}
		if calls != 1 {
			t.Fatalf("upstream model list calls = %d, want 1", calls)
		}
		if !catalog.allows(t.Context(), "beta") || catalog.allows(t.Context(), "gamma") {
			t.Fatal("allows must follow the published list")
		}
	})

	t.Run("failure closes manual selection", func(t *testing.T) {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer upstream.Close()
		catalog := newModelCatalog(target{BaseURL: upstream.URL, Model: "site"}, nil, nil)
		models, selectable := catalog.options(t.Context())
		if selectable || len(models) != 0 || catalog.allows(t.Context(), "site") {
			t.Fatalf("models = %v, selectable = %v", models, selectable)
		}
	})
}

func TestAnswerModelsEndpoint(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/models" {
			fmt.Fprint(w, `{"data":[{"id":"alpha"}]}`)
			return
		}
		t.Errorf("unexpected upstream request %s", r.URL.Path)
	}))
	defer upstream.Close()
	config := fixtureConfig(t)
	config.Mock = false
	config.Chat = target{BaseURL: upstream.URL, Model: "site"}
	service := fixtureServer(t, config)
	recorder := httptest.NewRecorder()
	service.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/models", nil))
	var published struct {
		Selectable   bool     `json:"selectable"`
		DefaultModel string   `json:"defaultModel"`
		Models       []string `json:"models"`
	}
	if recorder.Code != http.StatusOK || json.Unmarshal(recorder.Body.Bytes(), &published) != nil {
		t.Fatalf("response = %d %s", recorder.Code, recorder.Body.String())
	}
	if !published.Selectable || published.DefaultModel != "site" || !slices.Equal(published.Models, []string{"site", "alpha"}) {
		t.Fatalf("published = %+v", published)
	}
	if strings.Contains(recorder.Body.String(), "secret") {
		t.Fatal("model list must not expose credentials")
	}

	mock := fixtureServer(t, fixtureConfig(t))
	recorder = httptest.NewRecorder()
	mock.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/models", nil))
	if !strings.Contains(recorder.Body.String(), `"selectable":false`) {
		t.Fatalf("mock response = %s", recorder.Body.String())
	}
}

func TestManualAnswerModelSkipsTieredRouting(t *testing.T) {
	for _, tt := range []struct {
		name        string
		answerModel string
		wantCall    string
	}{
		{"listed model", "picked", "picked"},
		{"default model chosen explicitly", "standard", "standard"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var mu sync.Mutex
			var calls []string
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var input modelRequest
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Error(err)
				}
				mu.Lock()
				calls = append(calls, input.Model)
				mu.Unlock()
				// 可重试的上游失败：分档开启时本会升到 T2。
				w.WriteHeader(http.StatusServiceUnavailable)
			}))
			defer upstream.Close()

			config := fixtureConfig(t)
			config.Mock = false
			config.Chat = target{BaseURL: upstream.URL, Model: "standard"}
			config.ChatModels = []string{"picked"}
			config.AnswerRouting = answerRoutingConfig{
				Mode: "rules", SigningKey: strings.Repeat("k", 32),
				Low: target{BaseURL: upstream.URL, Model: "low"}, High: target{BaseURL: upstream.URL, Model: "high"},
			}
			service := fixtureServer(t, config)
			response := post(t, service, manualChatBody(t, tt.answerModel), "en")
			events, _ := eventsFrom(t, response.Body)

			var routed, failed bool
			for _, value := range events {
				if value["type"] == "data-answer-route" {
					routed = true
				}
				if value["type"] == "error" {
					failed = true
				}
			}
			mu.Lock()
			actual := slices.Clone(calls)
			mu.Unlock()
			if response.Code != http.StatusOK || !slices.Equal(actual, []string{tt.wantCall}) || routed || !failed {
				t.Fatalf("code = %d, calls = %v, routed = %v, failed = %v", response.Code, actual, routed, failed)
			}
			if len(service.answerRouting.ByTier) != 0 || service.answerRouting.Fallbacks != 0 {
				t.Fatalf("tier statistics = %+v", service.answerRouting)
			}
		})
	}
}

func TestManualAnswerModelRejected(t *testing.T) {
	var calls int
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/models" {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		calls++
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer upstream.Close()

	t.Run("model outside the list", func(t *testing.T) {
		config := fixtureConfig(t)
		config.Mock = false
		config.Chat = target{BaseURL: upstream.URL, Model: "standard"}
		config.ChatModels = []string{"picked"}
		service := fixtureServer(t, config)
		for _, answerModel := range []string{"other", strings.Repeat("x", answerModelMaxLength+1)} {
			response := post(t, service, manualChatBody(t, answerModel), "en")
			if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "not available") {
				t.Fatalf("response = %d %s", response.Code, response.Body.String())
			}
		}
	})

	t.Run("list unavailable", func(t *testing.T) {
		config := fixtureConfig(t)
		config.Mock = false
		config.Chat = target{BaseURL: upstream.URL, Model: "standard"}
		service := fixtureServer(t, config)
		response := post(t, service, manualChatBody(t, "standard"), "en")
		if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "not available") {
			t.Fatalf("response = %d %s", response.Code, response.Body.String())
		}
	})

	t.Run("mock mode", func(t *testing.T) {
		service := fixtureServer(t, fixtureConfig(t))
		response := post(t, service, manualChatBody(t, "picked"), "en")
		if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "not available") {
			t.Fatalf("response = %d %s", response.Code, response.Body.String())
		}
	})

	if calls != 0 {
		t.Fatalf("rejected requests reached the answer model %d times", calls)
	}
}

func TestAnswerModelsPublishesVisitorPyBotTiers(t *testing.T) {
	config := fixtureConfig(t)
	config.Mock = false
	config.Chat = target{BaseURL: "http://127.0.0.1:1", Model: "site"}
	config.ChatModels = []string{"alpha"}
	config.AnswerRouting.PyBot = target{BaseURL: "http://127.0.0.1:2", Model: "pybot"}
	recorder := httptest.NewRecorder()
	fixtureServer(t, config).ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/models", nil))
	var published struct {
		Selectable bool     `json:"selectable"`
		Models     []string `json:"models"`
	}
	if recorder.Code != http.StatusOK || json.Unmarshal(recorder.Body.Bytes(), &published) != nil {
		t.Fatalf("response = %d %s", recorder.Code, recorder.Body.String())
	}
	if !published.Selectable || !slices.Equal(published.Models, []string{"site", "alpha", "pybot", "pybot-thinking", "pybot-deep-thinking"}) {
		t.Fatalf("published = %+v", published)
	}
}

func TestVisitorPyBotModelSelectionForcesPyBotRoute(t *testing.T) {
	upstream := &hybridUpstream{faq: hybridFAQHit}
	config := fixtureConfig(t)
	config.Mock = false
	config.Chat = target{BaseURL: upstream.serve(t).URL, Model: "site-chat"}
	config.ChatModels = []string{"site-chat"}
	config.AnswerRouting.PyBot = target{BaseURL: config.Chat.BaseURL, Model: "pybot"}
	service := fixtureServer(t, config)
	for _, tc := range []struct{ answerModel, want string }{
		{"pybot", "pybot"}, {"pybot-thinking", "pybot-thinking"}, {"pybot-deep-thinking", "pybot-deep-thinking"},
	} {
		upstream.requests = nil
		body, err := json.Marshal(map[string]any{
			"id": "visitor-pybot", "parentMessageId": "root",
			"messages":              []map[string]any{{"id": "user", "role": "user", "parts": []map[string]any{{"type": "text", "text": "法国首都是哪"}}}},
			"reasoningEffort":       "high",
			"answerModel":           tc.answerModel,
			"streamPyBotEscalation": true,
		})
		if err != nil {
			t.Fatal(err)
		}
		response := post(t, service, body, "en")
		if !strings.Contains(response.Body.String(), `"pybot reply"`) {
			t.Fatalf("%s: response = %s", tc.answerModel, response.Body.String())
		}
		calls := upstream.calls()
		if len(calls) != 1 || calls[0].Model != tc.want || calls[0].PyBotMode != pyBotModeChat {
			t.Fatalf("%s: calls = %#v", tc.answerModel, calls)
		}
	}
}
