package portal

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// mockTranslationServer 是可记录调用的模拟翻译进程，按真实协议应答。
type mockTranslationServer struct {
	socket   string
	listener net.Listener
	version  string
	delay    time.Duration
	handler  func(translationWireItem) translationResult

	mu       sync.Mutex
	requests []translationWireRequest
	cancels  []string
}

func newMockTranslationServer(t *testing.T, handler func(translationWireItem) translationResult) *mockTranslationServer {
	t.Helper()
	socket := filepath.Join(t.TempDir(), "translator.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	mock := &mockTranslationServer{socket: socket, listener: listener, version: "mock-engine-1", handler: handler}
	t.Cleanup(func() { _ = listener.Close() })
	go mock.serve()
	return mock
}

func (m *mockTranslationServer) serve() {
	for {
		conn, err := m.listener.Accept()
		if err != nil {
			return
		}
		go m.handle(conn)
	}
}

func (m *mockTranslationServer) handle(conn net.Conn) {
	defer conn.Close()
	reader := bufio.NewReader(conn)
	for {
		line, err := reader.ReadBytes('\n')
		if len(line) == 0 && err != nil {
			return
		}
		var request translationWireRequest
		if json.Unmarshal(line, &request) != nil {
			return
		}
		response := m.respond(request)
		body, err := json.Marshal(response)
		if err != nil {
			return
		}
		if _, err := conn.Write(append(body, '\n')); err != nil {
			return
		}
	}
}

func (m *mockTranslationServer) respond(request translationWireRequest) any {
	m.mu.Lock()
	m.requests = append(m.requests, request)
	m.mu.Unlock()
	switch request.Op {
	case "health":
		return translationWireHealth{Version: m.version, Directions: map[string]translationDirection{
			"zh-en": {Available: true, ComputeType: "int8_float32", Model: "mock-zh-en"},
			"en-zh": {Available: true, ComputeType: "int8_float32", Model: "mock-en-zh"},
		}}
	case "cancel":
		m.mu.Lock()
		m.cancels = append(m.cancels, request.Request)
		m.mu.Unlock()
		return map[string]any{"request": request.Request, "canceled": 1}
	}
	results := make([]translationResult, 0, len(request.Items))
	for _, item := range request.Items {
		result := m.handler(item)
		result.Version = m.version
		results = append(results, result)
	}
	if m.delay > 0 {
		time.Sleep(m.delay)
	}
	return translationWireResponse{Request: request.Request, Version: m.version, Results: results}
}

func (m *mockTranslationServer) recorded() []translationWireRequest {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]translationWireRequest(nil), m.requests...)
}

func (m *mockTranslationServer) translateRequests() []translationWireRequest {
	var requests []translationWireRequest
	for _, request := range m.recorded() {
		if request.Op == "translate" {
			requests = append(requests, request)
		}
	}
	return requests
}

func (m *mockTranslationServer) canceled() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.cancels...)
}

func okTranslation(item translationWireItem) translationResult {
	return translationResult{ID: item.ID, Status: translationStatusOK, Text: "EN<" + item.Text + ">", Source: "zh",
		Target: item.Target, Version: "mock-engine-1", Cacheable: item.Purpose != translationPurposeChatInput && item.Purpose != translationPurposeChatOutput && item.Purpose != translationPurposeQuery}
}

func translationService(t *testing.T, mock *mockTranslationServer) *server {
	t.Helper()
	config := fixtureConfig(t)
	config.Mock = false
	config.SharedTranslation = true
	config.ChunkTranslation = true
	config.TranslationSocket = mock.socket
	service := fixtureServer(t, config)
	if service.translator == nil {
		t.Fatal("shared translation engine was not wired")
	}
	return service
}

func TestTranslationEngineRoundTrip(t *testing.T) {
	mock := newMockTranslationServer(t, func(item translationWireItem) translationResult {
		if item.ID == "1" {
			return translationResult{ID: item.ID, Status: translationStatusFailed, Target: item.Target, Failure: "protected-mismatch", Version: "mock-engine-1"}
		}
		return okTranslation(item)
	})
	engine := newSocketTranslationEngine(mock.socket, []string{"Vicar"})
	results := engine.Translate(t.Context(), []translationItem{
		{ID: "0", Purpose: translationPurposeChatInput, Target: "en", Text: "Vicar 的官网在哪", Budget: time.Second},
		{ID: "1", Purpose: translationPurposeReference, Target: "en", Text: "中文片段", Budget: time.Second},
	})
	if len(results) != 2 || results[0].Status != translationStatusOK || results[0].Text != "EN<Vicar 的官网在哪>" ||
		results[1].Status != translationStatusFailed || results[1].Failure != "protected-mismatch" {
		t.Fatalf("unexpected results: %+v", results)
	}
	requests := mock.translateRequests()
	if len(requests) != 1 || len(requests[0].Items) != 2 || requests[0].Items[0].Source != "auto" ||
		len(requests[0].Terms) != 1 || requests[0].Terms[0] != "Vicar" {
		t.Fatalf("unexpected request: %+v", requests)
	}
	status := engine.Status()
	if !status.Available || status.Version != "mock-engine-1" || !status.Directions["zh-en"].Available ||
		status.Requests != 1 || status.Items != 2 || status.Failures != 1 {
		t.Fatalf("unexpected status: %+v", status)
	}
}

func TestTranslationEngineUnavailable(t *testing.T) {
	engine := newSocketTranslationEngine(filepath.Join(t.TempDir(), "missing.sock"), nil)
	results := engine.Translate(t.Context(), []translationItem{{ID: "0", Purpose: translationPurposeChatInput, Target: "en", Text: "你好", Budget: time.Second}})
	if len(results) != 1 || results[0].Status != translationStatusFailed || results[0].Failure != "engine-unavailable" {
		t.Fatalf("unexpected results: %+v", results)
	}
	if status := engine.Status(); status.Available || status.Version != "" {
		t.Fatalf("unexpected status: %+v", status)
	}
}

func TestTranslationEngineCancelStopsWaiting(t *testing.T) {
	mock := newMockTranslationServer(t, okTranslation)
	mock.delay = 2 * time.Second
	engine := newSocketTranslationEngine(mock.socket, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	results := engine.Translate(ctx, []translationItem{{ID: "0", Purpose: translationPurposeChatInput, Target: "en", Text: "你好", Budget: 5 * time.Second}})
	if len(results) != 1 || results[0].Status != translationStatusFailed {
		t.Fatalf("unexpected results: %+v", results)
	}
	deadline := time.Now().Add(2 * time.Second)
	for len(mock.canceled()) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if canceled := mock.canceled(); len(canceled) != 1 || canceled[0] == "" {
		t.Fatalf("cancel was not sent: %v", canceled)
	}
}

func TestTranslationCacheIsolatesPurposes(t *testing.T) {
	mock := newMockTranslationServer(t, okTranslation)
	service := translationService(t, mock)
	first := service.translateTexts(t.Context(), translationPurposeReference, "en", []string{"中文片段"}, time.Second)
	second := service.translateTexts(t.Context(), translationPurposeReference, "en", []string{"中文片段"}, time.Second)
	if first[0].Status != translationStatusOK || second[0].Text != first[0].Text {
		t.Fatalf("unexpected translations: %+v %+v", first, second)
	}
	if len(mock.translateRequests()) != 1 || service.translations.Hits != 1 || service.translations.Writes != 1 || service.translations.Misses != 1 {
		t.Fatalf("public chunk was not cached: %d requests, %+v", len(mock.translateRequests()), service.translations)
	}
	const private = "我的会话原文不应进入公共缓存"
	for range 2 {
		if results := service.translateTexts(t.Context(), translationPurposeChatInput, "en", []string{private}, time.Second); results[0].Status != translationStatusOK {
			t.Fatalf("unexpected private translation: %+v", results)
		}
	}
	if len(mock.translateRequests()) != 3 {
		t.Fatalf("private text used the public cache: %d requests", len(mock.translateRequests()))
	}
	entries, err := os.ReadDir(translationCacheDirectory(service.config.CacheRoot))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		raw, err := os.ReadFile(filepath.Join(translationCacheDirectory(service.config.CacheRoot), entry.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(raw), private) {
			t.Fatalf("session text entered the shared cache: %s", entry.Name())
		}
	}
}

func TestTranslationCacheFollowsEngineVersion(t *testing.T) {
	mock := newMockTranslationServer(t, okTranslation)
	service := translationService(t, mock)
	service.translateTexts(t.Context(), translationPurposeReference, "en", []string{"中文片段"}, time.Second)
	mock.mu.Lock()
	mock.version = "mock-engine-2"
	mock.mu.Unlock()
	results := service.translateTexts(t.Context(), translationPurposeReference, "en", []string{"中文片段"}, time.Second)
	if results[0].Version != "mock-engine-2" || len(mock.translateRequests()) != 2 {
		t.Fatalf("stale translation was reused: %+v, %d requests", results, len(mock.translateRequests()))
	}
}

func TestEnglishReferencesRestoresFailedChunk(t *testing.T) {
	mock := newMockTranslationServer(t, func(item translationWireItem) translationResult {
		if strings.Contains(item.Text, "失败") {
			return translationResult{ID: item.ID, Status: translationStatusFailed, Target: item.Target, Failure: "timeout", Version: "mock-engine-1"}
		}
		return okTranslation(item)
	})
	service := translationService(t, mock)
	chunks := []reference{
		{ID: "zh-ok", DocumentID: "generated-a.readme", Status: "needs-translation", Content: "这个项目提供身份认证。"},
		{ID: "zh-failed", DocumentID: "generated-b.readme", Content: "这段翻译会失败。"},
		{ID: "en", DocumentID: "generated-c.readme", Content: "Already English."},
	}
	prepared := service.englishReferences(t.Context(), chunks)
	if prepared[0].Content != "EN<这个项目提供身份认证。>" || prepared[0].Translation != "machine" ||
		prepared[0].OriginalLanguage != "zh" || prepared[0].ContentLanguage != "en" || prepared[0].Status != "needs-translation" ||
		prepared[0].originalHash != contentHash("这个项目提供身份认证。") {
		t.Fatalf("unexpected translated chunk: %+v", prepared[0])
	}
	if prepared[1].Content != chunks[1].Content || prepared[1].Translation != "" {
		t.Fatalf("failed chunk was not restored: %+v", prepared[1])
	}
	if prepared[2].Content != chunks[2].Content {
		t.Fatalf("english chunk changed: %+v", prepared[2])
	}
	if len(mock.translateRequests()) != 1 || len(mock.translateRequests()[0].Items) != 2 {
		t.Fatalf("unexpected engine calls: %+v", mock.translateRequests())
	}
}
