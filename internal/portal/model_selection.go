package portal

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	answerModelMaxLength = 200
	modelListCacheTTL    = 10 * time.Minute
	modelListRetryDelay  = time.Minute
	modelListTimeout     = 5 * time.Second
	modelListMaxModels   = 200
)

// modelCatalog 决定访客可以手动选择哪些回答模型。清单来自 OPENAI_MODELS 白名单；
// 未配置白名单时回退到聊天端点的 /v1/models。清单不可用时手动选择整体关闭，
// 站点行为与没有该功能时一致。
type modelCatalog struct {
	client       *http.Client
	baseURL      string
	apiKey       string
	defaultModel string
	configured   []string
	pyBot        []string

	mu        sync.Mutex
	upstream  []string
	fetchedAt time.Time
	failedAt  time.Time
}

func newModelCatalog(chat target, configured, pyBot []string) *modelCatalog {
	return &modelCatalog{
		client: &http.Client{Timeout: modelListTimeout}, baseURL: chat.BaseURL, apiKey: chat.APIKey,
		defaultModel: chat.Model, configured: configured, pyBot: pyBot,
	}
}

// decorate 把可显式选择的 PyBot 档位追加到清单尾部，保持去重。
func (c *modelCatalog) decorate(models []string) []string {
	for _, id := range c.pyBot {
		if !slices.Contains(models, id) {
			models = append(models, id)
		}
	}
	return models
}

// options 返回可选模型清单和手动选择是否可用。默认模型始终在清单内。
func (c *modelCatalog) options(ctx context.Context) ([]string, bool) {
	if len(c.configured) > 0 {
		return c.decorate(withDefaultModel(c.configured, c.defaultModel)), true
	}
	c.mu.Lock()
	now := time.Now()
	if len(c.upstream) > 0 && now.Sub(c.fetchedAt) < modelListCacheTTL {
		models := slices.Clone(c.upstream)
		c.mu.Unlock()
		return c.decorate(withDefaultModel(models, c.defaultModel)), true
	}
	if !c.failedAt.IsZero() && now.Sub(c.failedAt) < modelListRetryDelay {
		c.mu.Unlock()
		return nil, false
	}
	c.mu.Unlock()

	models, err := c.fetch(ctx)
	c.mu.Lock()
	defer c.mu.Unlock()
	if err != nil || len(models) == 0 {
		c.upstream, c.failedAt = nil, time.Now()
		return nil, false
	}
	c.upstream, c.fetchedAt, c.failedAt = models, time.Now(), time.Time{}
	return c.decorate(withDefaultModel(slices.Clone(models), c.defaultModel)), true
}

func (c *modelCatalog) allows(ctx context.Context, model string) bool {
	models, selectable := c.options(ctx)
	return selectable && slices.Contains(models, model)
}

func (c *modelCatalog) fetch(ctx context.Context) ([]string, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(c.baseURL, "/")+"/models", nil)
	if err != nil {
		return nil, err
	}
	if c.apiKey != "" {
		request.Header.Set("Authorization", "Bearer "+c.apiKey)
	}
	response, err := c.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("model list returned HTTP %d", response.StatusCode)
	}
	var payload struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&payload); err != nil {
		return nil, err
	}
	var models []string
	for _, item := range payload.Data {
		id := strings.TrimSpace(item.ID)
		if id == "" || utf16Length(id) > answerModelMaxLength {
			continue
		}
		models = append(models, id)
		if len(models) == modelListMaxModels {
			break
		}
	}
	return models, nil
}

func withDefaultModel(models []string, defaultModel string) []string {
	result := make([]string, 0, len(models)+1)
	if defaultModel != "" {
		result = append(result, defaultModel)
	}
	for _, model := range models {
		if !slices.Contains(result, model) {
			result = append(result, model)
		}
	}
	return result
}

// modelNames 解析逗号分隔的模型白名单，保留书写顺序并丢弃空项。
func modelNames(raw string) []string {
	var names []string
	for _, part := range strings.Split(raw, ",") {
		if name := strings.TrimSpace(part); name != "" {
			names = append(names, name)
		}
	}
	return names
}

// answerModels 向浏览器公布可手动选择的作答模型清单，不含端点和密钥信息。
func (s *server) answerModels(w http.ResponseWriter, r *http.Request) {
	models := []string{}
	selectable := false
	if s.models != nil {
		if list, ok := s.models.options(r.Context()); ok {
			models, selectable = list, true
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"selectable": selectable, "defaultModel": s.config.Chat.Model, "models": models})
}
