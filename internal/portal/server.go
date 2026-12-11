package portal

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/SamuelCheston/SamuelPortal-Chat/internal/release"
)

const maxBodyBytes = 32_768

type server struct {
	routing            routingHealth
	answerRouting      answerRoutingHealth
	translations       translationHealth
	translationPending map[string]bool
	translationSlots   chan struct{}
	research           researchHealth
	pendingResearch    map[string]*pendingResearch
	remote             remoteStatus
	publicClient       *http.Client
	projects           projectsConfig
	budget             budgetHealth
	config             Config
	catalogs           map[string]catalog
	client             *http.Client
	mux                *http.ServeMux
	active             chan struct{}
	limits             map[string]rateWindow
	mu                 sync.Mutex
}

type rateWindow struct {
	count   int
	expires time.Time
}

type part struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type message struct {
	ID    string `json:"id"`
	Role  string `json:"role"`
	Parts []part `json:"parts"`
}

type chatRequest struct {
	Messages           []json.RawMessage `json:"messages"`
	ConversationID     string            `json:"conversationId"`
	AnswerRouteReceipt string            `json:"answerRouteReceipt"`
	ModelConfig        json.RawMessage   `json:"modelConfig"`
}

func New(config Config) (http.Handler, error) {
	if err := config.AnswerRouting.validate(config.Mock); err != nil {
		return nil, err
	}
	return newServer(config)
}

func newServer(config Config) (*server, error) {
	if config.AnswerRouting.Mode == "" {
		config.AnswerRouting.Mode = "off"
	}
	if config.DataRoot == "" {
		config.DataRoot = config.Root
	}
	if config.CacheRoot == "" {
		config.CacheRoot = filepath.Join(config.Root, ".cache")
	}
	if _, err := os.Stat(filepath.Join(config.DataRoot, "references-manifest.json")); err == nil {
		version, err := release.VerifyReferences(config.DataRoot)
		if err != nil {
			return nil, err
		}
		config.ReferenceVersion = version
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	catalogs, err := loadCatalogs(config.Root)
	if err != nil {
		return nil, err
	}
	projects, err := loadProjects(config.DataRoot)
	if err != nil {
		return nil, err
	}
	s := &server{
		projects:           projects,
		routing:            routingHealth{LastMatched: []string{}},
		answerRouting:      answerRoutingHealth{ByTier: make(map[answerTier]int)},
		translationPending: make(map[string]bool),
		translationSlots:   make(chan struct{}, 1),
		pendingResearch:    make(map[string]*pendingResearch),
		research:           researchHealth{BySource: map[string]int{"model": 0, "rules": 0, "cache": 0, "shared": 0}},
		publicClient:       publicReferenceClient(),
		remote:             remoteStatus{Outcome: "never", GitHubTokenConfigured: config.GitHubToken != ""},
		config:             config, catalogs: catalogs,
		client: &http.Client{
			Transport: http.DefaultTransport,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		mux: http.NewServeMux(), active: make(chan struct{}, 5), limits: make(map[string]rateWindow),
	}
	s.mux.HandleFunc("POST /api/chat", s.chat)
	s.mux.HandleFunc("GET /api/health", s.health)
	s.registerWeb()
	return s, nil
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	s.mux.ServeHTTP(w, r)
}

func requestClient(r *http.Request) string {
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	if ip := net.ParseIP(peer); ip != nil && ip.IsLoopback() {
		forwarded, _, _ := strings.Cut(r.Header.Get("X-Forwarded-For"), ",")
		for _, candidate := range []string{strings.TrimSpace(forwarded), strings.TrimSpace(r.Header.Get("X-Real-IP"))} {
			if net.ParseIP(candidate) != nil {
				return candidate
			}
		}
	}
	return peer
}

func (s *server) retryAfter(client string, now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, window := range s.limits {
		if !now.Before(window.expires) {
			delete(s.limits, key)
		}
	}
	window := s.limits[client]
	if window.count >= 20 {
		return int((window.expires.Sub(now) + time.Second - 1) / time.Second)
	}
	if window.count == 0 {
		window.expires = now.Add(time.Minute)
	}
	window.count++
	s.limits[client] = window
	return 0
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func chatError(w http.ResponseWriter, status int, translation string) {
	writeJSON(w, status, map[string]string{"error": translation})
}

func sanitizeMessages(input []json.RawMessage) []message {
	if len(input) == 0 || len(input) > 40 {
		return nil
	}
	var messages []message
	for _, raw := range input[max(0, len(input)-20):] {
		var value struct {
			ID    string            `json:"id"`
			Role  string            `json:"role"`
			Parts []json.RawMessage `json:"parts"`
		}
		if json.Unmarshal(raw, &value) != nil || value.ID == "" || value.Role != "user" && value.Role != "assistant" {
			continue
		}
		var text []string
		for _, rawPart := range value.Parts {
			var bit part
			if json.Unmarshal(rawPart, &bit) == nil && bit.Type == "text" {
				text = append(text, bit.Text)
			}
		}
		if combined := truncateChars(strings.Join(text, "\n"), 8000); combined != "" {
			messages = append(messages, message{
				ID: truncateChars(value.ID, 128), Role: value.Role, Parts: []part{{Type: "text", Text: combined}},
			})
		}
	}
	if len(messages) == 0 || messages[len(messages)-1].Role != "user" {
		return nil
	}
	return messages
}

func legacyConfigPresent(raw json.RawMessage) bool {
	if len(raw) == 0 {
		return false
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return true
	}
	for _, key := range []string{"baseUrl", "apiKey", "model"} {
		if input, ok := fields[key]; ok {
			var value string
			if json.Unmarshal(input, &value) != nil || strings.TrimSpace(value) != "" {
				return true
			}
		}
	}
	for _, key := range []string{"temperature", "maxOutputTokens"} {
		if input, ok := fields[key]; ok && string(input) != "null" {
			return true
		}
	}
	return false
}

func (s *server) chat(w http.ResponseWriter, r *http.Request) {
	locale := requestLocale(r)
	catalog := s.catalogs[locale]
	fail := func(status int, key string) { chatError(w, status, catalog.Server[key]) }
	if retry := s.retryAfter(requestClient(r), time.Now()); retry > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(retry))
		fail(http.StatusTooManyRequests, "tooManyRequests")
		return
	}
	select {
	case s.active <- struct{}{}:
		defer func() { <-s.active }()
	default:
		fail(http.StatusServiceUnavailable, "busy")
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			fail(http.StatusRequestEntityTooLarge, "bodyTooLarge")
		} else {
			fail(http.StatusBadRequest, "invalidJson")
		}
		return
	}
	if len(raw) == 0 {
		fail(http.StatusBadRequest, "emptyBody")
		return
	}
	var request chatRequest
	if err := json.Unmarshal(raw, &request); err != nil {
		if json.Valid(raw) {
			fail(http.StatusBadRequest, "invalidMessages")
		} else {
			fail(http.StatusBadRequest, "invalidJson")
		}
		return
	}
	messages := sanitizeMessages(request.Messages)
	if len(messages) == 0 {
		fail(http.StatusBadRequest, "invalidMessages")
		return
	}
	if legacyConfigPresent(request.ModelConfig) {
		text := "Visitor model settings have been removed. Refresh this page to use the site's model."
		if locale == "zh-CN" {
			text = "访客模型设置已移除。请刷新页面，使用站点配置的模型。"
		}
		chatError(w, http.StatusBadRequest, text)
		return
	}
	question := strings.TrimSpace(messages[len(messages)-1].Parts[0].Text)
	if question == "" || utf16Length(question) > 4000 {
		fail(http.StatusBadRequest, "invalidQuestion")
		return
	}
	if !s.config.Mock && !s.config.Chat.configured() {
		fail(http.StatusServiceUnavailable, "modelUnconfigured")
		return
	}
	skill, err := loadSkill(s.config.Root)
	if err != nil {
		fail(http.StatusInternalServerError, "skillUnavailable")
		return
	}
	references, err := loadCorpus(s.config.DataRoot)
	if err != nil {
		fail(http.StatusInternalServerError, "referencesUnavailable")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
	defer cancel()
	conversation := answerConversation{id: request.ConversationID, receipt: request.AnswerRouteReceipt}
	prepared := s.prepare(ctx, references, messages, question, locale, skill, preparationOptions{conversation: conversation})
	if ctx.Err() != nil {
		fail(http.StatusGatewayTimeout, "timeout")
		return
	}
	stream := newUIStream(w)
	if !stream.event(event{"type": "start", "messageId": rand.Text()}) {
		return
	}
	if s.config.Mock {
		text := catalog.Mock["noEvidence"]
		if len(prepared.References) > 0 {
			text = strings.ReplaceAll(catalog.Mock["answer"], "{question}", truncateChars(question, 80))
		}
		stream.mock(ctx, text, len(prepared.References) > 0)
		return
	}
	s.streamAnswer(ctx, stream, prepared, conversation, catalog.Server["generationFailed"])
}

type event map[string]any

type uiStream struct {
	writer http.ResponseWriter
}

func newUIStream(w http.ResponseWriter) uiStream {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Vercel-AI-UI-Message-Stream", "v1")
	w.Header().Set("X-Accel-Buffering", "no")
	return uiStream{writer: w}
}

func (s uiStream) send(line string) bool {
	if _, err := fmt.Fprintf(s.writer, "data: %s\n\n", line); err != nil {
		return false
	}
	return http.NewResponseController(s.writer).Flush() == nil
}

func (s uiStream) event(value event) bool {
	text, err := json.Marshal(value)
	return err == nil && s.send(string(text))
}

func (s uiStream) mock(ctx context.Context, text string, slow bool) {
	const id = "answer"
	if !s.event(event{"type": "text-start", "id": id}) {
		return
	}
	if slow {
		runes := []rune(text)
		for offset := 0; offset < len(runes); offset += 18 {
			timer := time.NewTimer(180 * time.Millisecond)
			select {
			case <-ctx.Done():
				timer.Stop()
				s.event(event{"type": "text-end", "id": id})
				s.send("[DONE]")
				return
			case <-timer.C:
			}
			if !s.event(event{"type": "text-delta", "id": id, "delta": string(runes[offset:min(offset+18, len(runes))])}) {
				return
			}
		}
	} else {
		s.event(event{"type": "text-delta", "id": id, "delta": text})
	}
	s.event(event{"type": "text-end", "id": id})
	s.event(event{"type": "finish", "finishReason": "stop"})
	s.send("[DONE]")
}
