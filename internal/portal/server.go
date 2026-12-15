package portal

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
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
	routing               routingHealth
	answerRouting         answerRoutingHealth
	routeAudit            *routeAuditLog
	improvement           *improvementStore
	improvementRate       improvementRateLimit
	improvementDeleteRate improvementRateLimit
	translations          translationHealth
	translator            translationEngine
	translationGlossary   string
	translationIndex      *translationIndexState
	faqSource             []faqSourceEntry
	faqEnglish            *faqEnglishState
	research              researchHealth
	remote                remoteStatus
	publicClient          *http.Client
	projects              projectsConfig
	projectsErr           error
	releaseCorpus         *corpus
	budget                budgetHealth
	config                Config
	models                *modelCatalog
	catalogs              map[string]catalog
	client                *http.Client
	mux                   *http.ServeMux
	active                chan struct{}
	limits                map[string]rateWindow
	mu                    sync.Mutex
}

type rateWindow struct {
	count   int
	expires time.Time
}

type part struct {
	Type             string          `json:"type"`
	Text             string          `json:"text"`
	ProviderMetadata json.RawMessage `json:"providerMetadata,omitempty"`
}

type message struct {
	ID    string `json:"id"`
	Role  string `json:"role"`
	Parts []part `json:"parts"`
}

type chatRequest struct {
	ImprovementStatistics json.RawMessage   `json:"improvementStatistics"`
	ImprovementAutomatic  json.RawMessage   `json:"improvementAutomatic"`
	Messages              []json.RawMessage `json:"messages"`
	ConversationID        string            `json:"conversationId"`
	AnswerRouteReceipt    string            `json:"answerRouteReceipt"`
	ReasoningEffort       string            `json:"reasoningEffort"`
	StreamPyBotEscalation bool              `json:"streamPyBotEscalation"`
	ModelConfig           json.RawMessage   `json:"modelConfig"`
	AnswerModel           string            `json:"answerModel"`
}

func New(config Config) (http.Handler, error) {
	if err := config.AnswerRouting.validate(config.Mock); err != nil {
		return nil, err
	}
	return newServer(config)
}

// NewWithContext runs portal maintenance for the lifetime of the HTTP server.
func NewWithContext(ctx context.Context, config Config) (http.Handler, error) {
	if err := config.AnswerRouting.validate(config.Mock); err != nil {
		return nil, err
	}
	service, err := newServer(config)
	if err != nil {
		return nil, err
	}
	service.sweepImprovement()
	if err := service.improvement.cleanupIncompleteTaskResults(); err != nil {
		log.Print("visitor improvement: unable to remove incomplete results")
	}
	service.startImprovementPrivateServices(ctx)
	go service.prewarmFAQEnglish(ctx)
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				service.sweepImprovement()
			}
		}
	}()
	return service, nil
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
	var indexed *corpus
	if _, err := os.Stat(filepath.Join(config.DataRoot, "references-manifest.json")); err == nil {
		version, err := release.VerifyReferences(config.DataRoot)
		if err != nil {
			return nil, err
		}
		config.ReferenceVersion = version
		data, err := loadCorpus(config.DataRoot)
		if err != nil {
			return nil, err
		}
		indexed = &data
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	catalogs, err := loadCatalogs(config.Root)
	if err != nil {
		return nil, err
	}
	projects, projectsErr := loadProjects(config.DataRoot)
	if projectsErr != nil && (!config.AnswerRouting.PyBotOnly || config.Mock || indexed != nil) {
		return nil, projectsErr
	}
	s := &server{
		projects:      projects,
		projectsErr:   projectsErr,
		releaseCorpus: indexed,
		routing:       routingHealth{LastMatched: []string{}},
		answerRouting: answerRoutingHealth{ByTier: make(map[answerTier]int), PyBotOnlyByTier: make(map[answerTier]int)},
		research:      researchHealth{BySource: map[string]int{"model": 0, "rules": 0, "cache": 0, "shared": 0}},
		publicClient:  publicReferenceClient(),
		remote:        remoteStatus{Outcome: "never", GitHubTokenConfigured: config.GitHubToken != ""},
		config:        config, catalogs: catalogs,
		client: &http.Client{
			Transport: http.DefaultTransport,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		mux: http.NewServeMux(), active: make(chan struct{}, 5), limits: make(map[string]rateWindow),
	}
	terms := translationTerms(projects, config.TranslationTerms)
	s.translationGlossary = contentHash(strings.Join(terms, "\x00"))[:12]
	s.translationIndex = &translationIndexState{}
	if config.SharedTranslation && !config.Mock {
		s.translator = newSocketTranslationEngine(config.TranslationSocket, terms)
	}
	if config.PyBotFAQFile != "" {
		entries, err := loadFAQSource(config.PyBotFAQFile)
		if err != nil {
			return nil, err
		}
		s.faqSource = entries
		s.faqEnglish = &faqEnglishState{}
	}
	s.improvement = newImprovementStore(config.CacheRoot)
	if config.ImprovementRevocationsRoot != "" {
		s.improvement.revocations = config.ImprovementRevocationsRoot
	}
	// 手动选择只在站点作答模型真正被使用时开放；mock 与 PyBot 独占模式下没有可切换的作答模型。
	// PyBot 已接入时把三个档位一并公布，显式选中会强制走对应的 PyBot 路径。
	if !config.Mock && !config.AnswerRouting.PyBotOnly && config.Chat.configured() {
		var pyBotModels []string
		if config.AnswerRouting.PyBot.BaseURL != "" {
			pyBotModels = visitorPyBotModels
		}
		s.models = newModelCatalog(config.Chat, config.ChatModels, pyBotModels)
	}
	s.mux.HandleFunc("POST /api/improvement", s.submitImprovement)
	s.mux.HandleFunc("DELETE /api/improvement/{id}", s.deleteImprovement)
	s.mux.HandleFunc("POST /api/chat", s.chat)
	s.mux.HandleFunc("GET /api/health", s.health)
	s.mux.HandleFunc("GET /api/models", s.answerModels)
	if access := openRouteAuditAccess(config.CacheRoot, config.RouteAuditPairingCode); access != nil {
		s.routeAudit = openRouteAudit(config.CacheRoot)
		handler := access.protect(s.routeAudit.serveHTTP)
		s.mux.Handle("GET "+routeAuditPath, handler)
		s.mux.Handle("POST "+routeAuditPath, handler)
	}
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
	return sanitizeChatMessages(input, false)
}

func sanitizeChatMessages(input []json.RawMessage, experiment bool) []message {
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
				// Keep the debug prefix in the transcript and out of model history.
				if value.Role == "assistant" && len(bit.ProviderMetadata) > 0 {
					var metadata struct {
						Portal struct {
							RouteDebugPrefix string `json:"routeDebugPrefix"`
						} `json:"portal"`
					}
					if json.Unmarshal(bit.ProviderMetadata, &metadata) == nil {
						bit.Text = strings.TrimPrefix(bit.Text, metadata.Portal.RouteDebugPrefix)
					}
				}
				text = append(text, bit.Text)
			}
		}
		combined := strings.Join(text, "\n")
		if !experiment {
			combined = truncateChars(combined, 8000)
		}
		if combined != "" {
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
	if s.dispatchSummary(w, r, raw, locale) {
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
	experiment := s.config.AnswerRouting.PyBotOnly && !s.config.Mock
	messages := sanitizeChatMessages(request.Messages, experiment)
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
	answerModel := strings.TrimSpace(request.AnswerModel)
	if answerModel != "" && (utf16Length(answerModel) > answerModelMaxLength || s.models == nil || !s.models.allows(r.Context(), answerModel)) {
		fail(http.StatusBadRequest, "invalidModel")
		return
	}
	question := strings.TrimSpace(messages[len(messages)-1].Parts[0].Text)
	if question == "" || utf16Length(question) > 4000 {
		fail(http.StatusBadRequest, "invalidQuestion")
		return
	}
	ctx := r.Context()
	if !experiment {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 120*time.Second)
		defer cancel()
	}
	if allowsImprovement(request.ImprovementStatistics) {
		observation := &improvementObservation{start: time.Now(), retrievalBucket: "not-run"}
		ctx = context.WithValue(ctx, improvementContextKey{}, observation)
		defer s.finishImprovement(ctx, observation, locale)
	}
	var allowAutomatic bool
	_ = json.Unmarshal(request.ImprovementAutomatic, &allowAutomatic)
	var automaticQuestionID string
	if allowAutomatic {
		automaticQuestionID = messages[len(messages)-1].ID
	}
	routing := s.config.AnswerRouting
	debugModel := ""
	if routing.Debug {
		debugModel = catalog.Server["debugModel"]
	}
	conversation := answerConversation{id: request.ConversationID, receipt: request.AnswerRouteReceipt}
	explicitPyBot := pyBotRouteRequest.MatchString(question)
	if experiment {
		w.Header().Set("X-Portal-PyBot-Only", "true")
		if stream, ok := s.startImprovementUIStream(w, "", automaticQuestionID); ok {
			s.streamPyBotExperiment(ctx, stream, messages, question, locale, request.ReasoningEffort, conversation, explicitPyBot)
		}
		return
	}
	if !s.config.Mock && explicitPyBot && routing.PyBot.BaseURL == "" {
		fail(http.StatusServiceUnavailable, "generationFailed")
		return
	}

	// The portal decides the whole message before calling any upstream.
	thinking := request.ReasoningEffort == "high"
	front, forcedPyBot := forcedPyBotDecision(question, request.ReasoningEffort, answerModel)
	if forcedPyBot {
		explicitPyBot = true
	} else {
		front = s.decideFrontRoute(messages, question, request.ReasoningEffort, explicitPyBot)
	}
	var faqAttempt *routeAuditAttempt
	var faqTranslation pyBotQuestionTranslation
	var stream uiStream
	if !s.config.Mock && routing.PyBot.BaseURL != "" {
		switch front.Route {
		case frontChat:
			if stream, ok := s.startImprovementUIStream(w, debugModel, automaticQuestionID); ok {
				stream.showRoundsInGroup = &routing.Debug
				s.streamPyBotChat(ctx, stream, messages, front, conversation, locale, catalog.Server["generationFailed"], explicitPyBot)
			}
			return
		case frontFAQ:
			if routing.PyBotFAQ {
				answer, rounds, reasoning, attempt, reuse := s.askPyBotFAQ(ctx, front.Question, front.Model, s.answerLanguage(question, locale))
				faqAttempt = attempt
				faqTranslation = reuse
				if ctx.Err() != nil {
					improvementFrom(ctx).note(ctx, "PyBot", answerAttempt{})
					return
				}
				if attempt.Outcome == "answered" {
					if stream, ok := s.startImprovementUIStream(w, debugModel, automaticQuestionID); ok {
						stream.showRoundsInGroup = &routing.Debug
						s.streamPyBotFAQ(ctx, stream, answer, rounds, conversation.id, faqAttempt, thinking)
					}
					return
				}
				if request.StreamPyBotEscalation && attempt.Outcome == pyBotFAQMiss {
					var ok bool
					stream, ok = s.startImprovementUIStream(w, "", automaticQuestionID)
					if !ok || !stream.event(event{"type": "data-pybot-escalation", "data": reasoning, "transient": true}) {
						return
					}
					fail = func(_ int, key string) {
						stream.event(event{"type": "error", "errorText": catalog.Server[key]})
						stream.send("[DONE]")
					}
				}
			}
		}
	}
	if stripped := frontText(question); stripped != "" {
		question = stripped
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
	references, err := s.references()
	if err != nil {
		fail(http.StatusInternalServerError, "referencesUnavailable")
		return
	}
	prepared := s.prepare(ctx, references, messages, question, locale, skill, preparationOptions{conversation: conversation, translatedQuestion: faqTranslation, manualModel: answerModel != ""})
	if ctx.Err() != nil {
		fail(http.StatusGatewayTimeout, "timeout")
		return
	}
	if stream.writer == nil {
		var ok bool
		stream, ok = s.startImprovementUIStream(w, debugModel, automaticQuestionID)
		if !ok {
			return
		}
	}
	improvementFrom(ctx).retrieval(len(prepared.References))
	if s.config.Mock {
		audit := s.startImprovementAudit(ctx, conversation.id, routeAuditDecision{Tier: "mock", Reason: "mock-mode"}, nil)
		defer s.routeAudit.record(audit)
		text := catalog.Mock["noEvidence"]
		if len(prepared.References) > 0 {
			text = strings.ReplaceAll(catalog.Mock["answer"], "{question}", truncateChars(question, 80))
		}
		prefix := ""
		if s.config.AnswerRouting.Debug {
			prefix = catalog.Mock["debugModel"] + "\n\n"
		}
		result := stream.mock(ctx, text, prefix, len(prepared.References) > 0)
		improvementFrom(ctx).note(ctx, "mock", result)
		return
	}
	if routing.Debug && faqAttempt != nil && !stream.event(event{"type": "data-pybot-debug", "data": event{
		"kind": "handoff", "from": faqAttempt.Model, "reason": faqAttempt.Outcome,
	}}) {
		return
	}
	s.streamAnswer(ctx, stream, prepared, conversation, faqAttempt, catalog.Server["generationFailed"], thinking, answerModel)
}

type event map[string]any

type uiStream struct {
	writer                http.ResponseWriter
	stepStarted           bool
	debugModel            string
	debugEscalatedFrom    string
	improvementQuestionID string
	showRoundsInGroup     *bool
}

func startUIStream(w http.ResponseWriter, debugModel string) (uiStream, bool) {
	stream := newUIStream(w)
	stream.debugModel = debugModel
	return stream, stream.event(event{"type": "start", "messageId": rand.Text()})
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

func (s uiStream) startText(id, debug string) bool {
	start := event{"type": "text-start", "id": id}
	portal := map[string]any{}
	if debug != "" {
		portal["routeDebug"] = debug
	}
	if s.showRoundsInGroup != nil {
		portal["showPyBotRoundsInGroup"] = *s.showRoundsInGroup
	}
	if len(portal) > 0 {
		start["providerMetadata"] = map[string]map[string]any{"portal": portal}
	}
	return s.event(start)
}

func (s uiStream) routeDebug(model string) string {
	if s.debugModel == "" {
		return ""
	}
	answerModel := strings.ReplaceAll(s.debugModel, "{model}", model)
	if s.debugEscalatedFrom == "" {
		return answerModel + "\n\n"
	}
	pyBot := strings.ReplaceAll(s.debugModel, "{model}", s.debugEscalatedFrom)
	return pyBot + "\n\n" + pyBotEscalationTool + " called\n\n" + answerModel + "\n\n"
}

func (s uiStream) mock(ctx context.Context, text, prefix string, slow bool) answerAttempt {
	const id = "answer"
	var result answerAttempt
	if !s.startText(id, prefix) {
		return answerAttempt{err: errClientClosed}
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
				return result
			case <-timer.C:
			}
			delta := string(runes[offset:min(offset+18, len(runes))])
			if !s.event(event{"type": "text-delta", "id": id, "delta": delta}) {
				result.err = errClientClosed
				return result
			}
			if result.firstText.IsZero() && strings.TrimSpace(text) != "" {
				result.started = true
				result.firstText = time.Now()
			}
		}
	} else if s.event(event{"type": "text-delta", "id": id, "delta": text}) {
		result.started = strings.TrimSpace(text) != ""
		if result.started {
			result.firstText = time.Now()
		}
	} else {
		return answerAttempt{err: errClientClosed}
	}
	s.event(event{"type": "text-end", "id": id})
	s.event(event{"type": "finish", "finishReason": "stop"})
	result.terminated = s.send("[DONE]")
	result.finish = "stop"
	return result
}
