package portal

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"net"
	"strings"
	"sync"
	"time"
)

// 用途决定优先级与公共缓存权限，由翻译进程统一执行。
const (
	translationPurposeChatInput  = "chat_input"
	translationPurposeChatOutput = "chat_output"
	translationPurposeQuery      = "query"
	translationPurposeReference  = "reference"
	translationPurposeFAQ        = "faq"
	translationPurposePrewarm    = "prewarm"
)

const (
	translationStatusOK          = "ok"
	translationStatusPassthrough = "passthrough"
	translationStatusFailed      = "failed"
	translationStatusUnsupported = "unsupported"
	translationStatusCanceled    = "canceled"
)

const (
	defaultTranslationBudget = 8 * time.Second
	translationDialTimeout   = 2 * time.Second
	translationMaxResponse   = 8 << 20
)

type translationItem struct {
	ID      string
	Purpose string
	Source  string
	Target  string
	Text    string
	Budget  time.Duration
}

type translationResult struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	Text      string `json:"text"`
	Source    string `json:"source"`
	Target    string `json:"target"`
	Version   string `json:"version"`
	Failure   string `json:"failure"`
	ElapsedMs int64  `json:"elapsedMs"`
	Cacheable bool   `json:"cacheable"`
}

// Usable 表示译文可直接采用，原文与译文一致时按直通处理。
func (result translationResult) Usable() bool {
	return result.Status == translationStatusOK || result.Status == translationStatusPassthrough
}

type translationDirection struct {
	Available   bool   `json:"available"`
	ComputeType string `json:"computeType"`
	Model       string `json:"model"`
	Revision    string `json:"revision"`
	Reason      string `json:"reason"`
}

type translationEngineStatus struct {
	Enabled    bool                            `json:"enabled"`
	Available  bool                            `json:"available"`
	Version    string                          `json:"version"`
	Directions map[string]translationDirection `json:"directions"`
	Requests   int                             `json:"requests"`
	Items      int                             `json:"items"`
	Failures   int                             `json:"failures"`
}

type translationEngine interface {
	Translate(ctx context.Context, items []translationItem) []translationResult
	Status() translationEngineStatus
}

type translationWireItem struct {
	ID       string `json:"id"`
	Purpose  string `json:"purpose"`
	Source   string `json:"source"`
	Target   string `json:"target"`
	Text     string `json:"text"`
	BudgetMs int64  `json:"budgetMs"`
}

type translationWireRequest struct {
	Op      string                `json:"op"`
	Request string                `json:"request"`
	Items   []translationWireItem `json:"items,omitempty"`
	Terms   []string              `json:"terms,omitempty"`
}

type translationWireResponse struct {
	Request string              `json:"request"`
	Version string              `json:"version"`
	Results []translationResult `json:"results"`
	Error   string              `json:"error"`
}

type translationWireHealth struct {
	Version    string                          `json:"version"`
	Directions map[string]translationDirection `json:"directions"`
	Stats      map[string]any                  `json:"stats"`
	Error      string                          `json:"error"`
}

// socketTranslationEngine 通过受限 Unix 域套接字访问常驻翻译进程。统计与日志
// 只记录阶段、方向、版本、耗时和失败原因，不含任何文本。
type socketTranslationEngine struct {
	socket string
	terms  []string

	mu       sync.Mutex
	status   translationEngineStatus
	probedAt time.Time
}

func newSocketTranslationEngine(socket string, terms []string) *socketTranslationEngine {
	return &socketTranslationEngine{
		socket: socket,
		terms:  terms,
		status: translationEngineStatus{Directions: map[string]translationDirection{}},
	}
}

// Status 每次都重新探测，保证引擎升级或重启后不会沿用旧版本的译文。
func (e *socketTranslationEngine) Status() translationEngineStatus {
	ctx, cancel := context.WithTimeout(context.Background(), translationDialTimeout+time.Second)
	defer cancel()
	e.probe(ctx)
	e.mu.Lock()
	defer e.mu.Unlock()
	status := e.status
	status.Directions = make(map[string]translationDirection, len(e.status.Directions))
	for name, direction := range e.status.Directions {
		status.Directions[name] = direction
	}
	return status
}

func (e *socketTranslationEngine) probe(ctx context.Context) {
	var health translationWireHealth
	err := e.exchange(ctx, translationWireRequest{Op: "health"}, &health, translationDialTimeout+time.Second)
	e.mu.Lock()
	defer e.mu.Unlock()
	e.probedAt = time.Now()
	if err != nil || health.Error != "" {
		e.status.Available = false
		return
	}
	e.status.Available = true
	e.status.Version = health.Version
	e.status.Directions = health.Directions
	if e.status.Directions == nil {
		e.status.Directions = map[string]translationDirection{}
	}
}

func (e *socketTranslationEngine) Translate(ctx context.Context, items []translationItem) []translationResult {
	if len(items) == 0 {
		return nil
	}
	requestID := rand.Text()
	wire := translationWireRequest{Op: "translate", Request: requestID, Terms: e.terms}
	longest := defaultTranslationBudget
	for _, item := range items {
		budget := item.Budget
		if budget <= 0 {
			budget = defaultTranslationBudget
		}
		longest = max(longest, budget)
		source := item.Source
		if source == "" {
			source = "auto"
		}
		wire.Items = append(wire.Items, translationWireItem{
			ID: item.ID, Purpose: item.Purpose, Source: source, Target: item.Target,
			Text: item.Text, BudgetMs: budget.Milliseconds(),
		})
	}
	var response translationWireResponse
	e.exchange(ctx, wire, &response, longest+translationDialTimeout)
	if ctx.Err() != nil {
		e.cancel(requestID)
	}
	results := make([]translationResult, 0, len(items))
	byID := make(map[string]translationResult, len(response.Results))
	for _, result := range response.Results {
		byID[result.ID] = result
	}
	failures := 0
	for _, item := range items {
		result, ok := byID[item.ID]
		if !ok {
			result = translationResult{ID: item.ID, Status: translationStatusFailed, Target: item.Target, Failure: "engine-unavailable"}
		}
		if !result.Usable() {
			failures++
		}
		results = append(results, result)
	}
	e.mu.Lock()
	e.status.Requests++
	e.status.Items += len(items)
	e.status.Failures += failures
	if response.Version != "" {
		e.status.Version = response.Version
		e.status.Available = true
	}
	e.mu.Unlock()
	return results
}

// cancel 撤销本次等待。仍有其他等待者的任务在翻译进程内继续执行。
func (e *socketTranslationEngine) cancel(requestID string) {
	conn, err := net.DialTimeout("unix", e.socket, translationDialTimeout)
	if err != nil {
		return
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(time.Second))
	body, err := json.Marshal(translationWireRequest{Op: "cancel", Request: requestID})
	if err != nil {
		return
	}
	_, _ = conn.Write(append(body, '\n'))
}

func (e *socketTranslationEngine) exchange(ctx context.Context, payload any, response any, timeout time.Duration) error {
	conn, err := net.DialTimeout("unix", e.socket, translationDialTimeout)
	if err != nil {
		return err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(timeout))
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	done := make(chan struct{})
	var exchangeErr error
	go func() {
		defer close(done)
		if _, err := conn.Write(append(body, '\n')); err != nil {
			exchangeErr = err
			return
		}
		line, err := bufio.NewReader(io.LimitReader(conn, translationMaxResponse)).ReadBytes('\n')
		if err != nil && len(line) == 0 {
			exchangeErr = err
			return
		}
		exchangeErr = json.Unmarshal(line, response)
	}()
	select {
	case <-done:
		return exchangeErr
	case <-ctx.Done():
		_ = conn.Close()
		<-done
		return ctx.Err()
	}
}

// translationTerms 取项目名与别名作为保护项，另并入 TRANSLATION_TERMS 配置的
// 补充术语，随请求交给翻译进程。
func translationTerms(projects projectsConfig, extra []string) []string {
	var terms []string
	for _, project := range projects.Projects {
		terms = append(terms, project.Name)
		terms = append(terms, project.Aliases...)
	}
	terms = append(terms, extra...)
	return uniqueStrings(terms, strings.ToLower)
}
