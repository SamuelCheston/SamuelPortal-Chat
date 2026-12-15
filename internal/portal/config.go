package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const defaultBaseURL = "https://api.openai.com/v1"

type target struct {
	BaseURL        string
	Model          string
	APIKey         string
	EnableThinking *bool
}

type Config struct {
	ImprovementRevocationsRoot string
	ImprovementReviewEnabled   bool
	ImprovementModelLab        string
	ImprovementWorker          string
	ImprovementModels          string
	Root                       string
	DataRoot                   string
	ReferenceVersion           string
	CacheRoot                  string
	Web                        string
	BuildID                    string
	SiteURL                    string
	Mock                       bool
	Chat                       target
	ChatModels                 []string
	Research                   target
	ResearchAgent              bool
	AnswerRouting              answerRoutingConfig
	RouteAuditPairingCode      string
	SummaryToken               string
	GitHubToken                string
	ChunkTranslation           bool
	SharedTranslation          bool
	TranslationSocket          string
	TranslationTerms           []string
	PyBotFAQFile               string
}

func ConfigFromEnvironment(root, web, buildID string) Config {
	chat := target{
		BaseURL:        strings.TrimRight(env("OPENAI_BASE_URL", defaultBaseURL), "/"),
		Model:          env("OPENAI_MODEL", "gpt-4o-mini"),
		APIKey:         strings.TrimSpace(os.Getenv("OPENAI_API_KEY")),
		EnableThinking: optionalFlag("OPENAI_ENABLE_THINKING"),
	}
	research := target{
		BaseURL:        strings.TrimRight(env("RESEARCH_OPENAI_BASE_URL", chat.BaseURL), "/"),
		Model:          env("RESEARCH_OPENAI_MODEL", chat.Model),
		APIKey:         strings.TrimSpace(os.Getenv("RESEARCH_OPENAI_API_KEY")),
		EnableThinking: optionalFlag("RESEARCH_OPENAI_ENABLE_THINKING"),
	}
	if research.APIKey == "" && research.BaseURL == chat.BaseURL {
		research.APIKey = chat.APIKey
	}
	return Config{
		ImprovementRevocationsRoot: strings.TrimSpace(os.Getenv("PORTAL_IMPROVEMENT_REVOCATIONS_ROOT")),
		ImprovementReviewEnabled:   os.Getenv("PORTAL_IMPROVEMENT_REVIEW") == "true",
		ImprovementModelLab:        strings.TrimSpace(os.Getenv("PORTAL_IMPROVEMENT_MODELLAB")),
		ImprovementWorker:          strings.TrimSpace(os.Getenv("PORTAL_IMPROVEMENT_WORKER")),
		ImprovementModels:          strings.TrimSpace(os.Getenv("PORTAL_IMPROVEMENT_MODELS")),
		Root:                       root, DataRoot: env("PORTAL_DATA_ROOT", root), CacheRoot: env("PORTAL_CACHE_ROOT", filepath.Join(root, ".cache")), Web: web, BuildID: buildID,
		SiteURL:       env("PORTAL_SITE_URL", env("NEXT_PUBLIC_SITE_URL", "http://127.0.0.1:2800")),
		Mock:          os.Getenv("MOCK_MODEL") == "true",
		Chat:          chat,
		ChatModels:    modelNames(os.Getenv("OPENAI_MODELS")),
		Research:      research,
		ResearchAgent: os.Getenv("PORTAL_RESEARCH_AGENT") == "true",
		AnswerRouting: answerRoutingConfig{
			Mode: env("ROUTER_MODE", "off"), Low: answerTargetFromEnvironment("ROUTER_T0", chat),
			High: answerTargetFromEnvironment("ROUTER_T2", chat), SigningKey: os.Getenv("ROUTER_SIGNING_KEY"),
			ShadowURL:     strings.TrimSpace(os.Getenv("ROUTER_SHADOW_URL")),
			ShadowVersion: strings.TrimSpace(os.Getenv("ROUTER_SHADOW_MODEL_VERSION")),
			Debug:         os.Getenv("ROUTER_DEBUG") == "true",
			PyBotOnly:     os.Getenv("ROUTER_PYBOT_ONLY") == "true",
			PyBotFAQ:      os.Getenv("ROUTER_PYBOT_FAQ") == "true",
			PyBot: target{
				BaseURL: strings.TrimRight(strings.TrimSpace(os.Getenv("ROUTER_PYBOT_BASE_URL")), "/"),
				Model:   "pybot",
			},
		},
		RouteAuditPairingCode: os.Getenv("ROUTER_AUDIT_PAIRING_CODE"),
		SummaryToken:          strings.TrimSpace(os.Getenv("PORTAL_SUMMARY_TOKEN")),
		GitHubToken:           strings.TrimSpace(os.Getenv("GITHUB_TOKEN")),
		ChunkTranslation:      os.Getenv("CHUNK_TRANSLATION") != "false",
		SharedTranslation:     os.Getenv("SHARED_TRANSLATION") == "true",
		TranslationSocket:     env("SHARED_TRANSLATION_SOCKET", filepath.Join(env("PORTAL_CACHE_ROOT", filepath.Join(root, ".cache")), "translator.sock")),
		TranslationTerms:      modelNames(os.Getenv("TRANSLATION_TERMS")),
		PyBotFAQFile:          strings.TrimSpace(os.Getenv("PYBOT_FAQ_FILE")),
	}
}

func answerTargetFromEnvironment(prefix string, chat target) target {
	result := target{
		BaseURL:        strings.TrimRight(env(prefix+"_BASE_URL", chat.BaseURL), "/"),
		Model:          strings.TrimSpace(os.Getenv(prefix + "_MODEL")),
		APIKey:         strings.TrimSpace(os.Getenv(prefix + "_API_KEY")),
		EnableThinking: optionalFlag(prefix + "_ENABLE_THINKING"),
	}
	if result.APIKey == "" && result.BaseURL == chat.BaseURL {
		result.APIKey = chat.APIKey
	}
	return result
}

func optionalFlag(key string) *bool {
	value := os.Getenv(key)
	if value == "true" || value == "false" {
		enabled := value == "true"
		return &enabled
	}
	return nil
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func (t target) configured() bool {
	return t.APIKey != "" || (t.BaseURL != "" && t.BaseURL != defaultBaseURL)
}

func (t target) health(mock bool) map[string]any {
	mode := "unconfigured"
	if mock {
		mode = "mock"
	} else if t.configured() {
		mode = "live"
	}
	host := "(invalid URL)"
	if endpoint, err := url.Parse(t.BaseURL); err == nil && endpoint.Host != "" {
		host = endpoint.Host
	}
	return map[string]any{"mode": mode, "model": t.Model, "baseUrlHost": host, "apiKeyConfigured": t.APIKey != ""}
}

type catalog struct {
	Server   map[string]string
	Mock     map[string]string
	Metadata map[string]string
	NotFound map[string]string
}

func loadCatalogs(root string) (map[string]catalog, error) {
	catalogs := make(map[string]catalog)
	for _, language := range []string{"en", "zh-CN"} {
		raw, err := os.ReadFile(filepath.Join(root, "messages", language+".json"))
		if err != nil {
			return nil, err
		}
		var translated catalog
		if err := json.Unmarshal(raw, &translated); err != nil {
			return nil, fmt.Errorf("read %s messages: %w", language, err)
		}
		catalogs[language] = translated
	}
	return catalogs, nil
}

var localeTag = regexp.MustCompile(`(?i)^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$`)

func requestLocale(r *http.Request) string {
	if cookie, err := r.Cookie("samuel-portal-locale"); err == nil {
		if cookie.Value == "en" || cookie.Value == "zh-CN" {
			return cookie.Value
		}
	}
	type preference struct {
		tag string
		q   float64
	}
	var preferences []preference
	for _, raw := range strings.Split(r.Header.Get("Accept-Language"), ",") {
		tag, params, hasParams := strings.Cut(strings.TrimSpace(raw), ";")
		q := 1.0
		if hasParams {
			value, ok := strings.CutPrefix(strings.TrimSpace(params), "q=")
			if !ok {
				continue
			}
			var err error
			q, err = strconv.ParseFloat(value, 64)
			if err != nil || q <= 0 || q > 1 {
				continue
			}
		}
		if tag == "" {
			continue
		}
		if !localeTag.MatchString(tag) {
			return "en"
		}
		preferences = append(preferences, preference{strings.ToLower(tag), q})
	}
	sort.SliceStable(preferences, func(i, j int) bool { return preferences[i].q > preferences[j].q })
	for _, preference := range preferences {
		switch {
		case preference.tag == "en" || strings.HasPrefix(preference.tag, "en-"):
			return "en"
		case preference.tag == "zh-cn" || strings.HasPrefix(preference.tag, "zh-cn-"):
			return "zh-CN"
		}
	}
	return "en"
}
