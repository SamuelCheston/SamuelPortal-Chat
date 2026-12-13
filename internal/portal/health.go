package portal

import (
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"time"
)

type routingHealth struct {
	Total                   int      `json:"total"`
	Mapped                  int      `json:"mapped"`
	Model                   int      `json:"model"`
	Fallback                int      `json:"fallback"`
	LastAt                  *string  `json:"lastAt"`
	LastSource              *string  `json:"lastSource"`
	LastMatched             []string `json:"lastMatched"`
	ModelTranslationEnabled bool     `json:"modelTranslationEnabled"`
}

func (s *server) recordRouting(routing queryRouting, question string) {
	if routing.Source == "focused" || routing.Source == "fallback" && !hasCJK(question) {
		return
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.routing.Total++
	s.routing.LastAt, s.routing.LastSource = &now, &routing.Source
	s.routing.LastMatched = routing.Matched
	switch routing.Source {
	case "mapped":
		s.routing.Mapped++
	case "model":
		s.routing.Model++
	default:
		s.routing.Fallback++
	}
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	corpus, err := s.references()
	status := http.StatusOK
	if err != nil {
		status = http.StatusInternalServerError
		corpus.language.ChineseFallbacks = []string{}
	}
	model := s.config.Chat.health(s.config.Mock)
	if s.config.AnswerRouting.PyBotOnly && !s.config.Mock {
		model = s.config.AnswerRouting.PyBot.health(false)
	}
	s.mu.Lock()
	remote, research, budget, routing, translation := s.remote, s.research, s.budget, s.routing, s.translations
	research.BySource = maps.Clone(research.BySource)
	research.ModelEnabled = s.config.ResearchAgent && !s.config.Mock && s.config.Research.configured()
	answerRouting := s.answerRouting
	answerRouting.ByTier = maps.Clone(answerRouting.ByTier)
	answerRouting.PyBotOnlyByTier = maps.Clone(answerRouting.PyBotOnlyByTier)
	s.mu.Unlock()
	translation.Enabled = s.config.SharedTranslation && s.config.ChunkTranslation && !s.config.Mock
	_ = readJSONFile(filepath.Join(translationCacheDirectory(s.config.CacheRoot), ".prewarm.json"), 128_000, &translation.Prewarm)
	_, coverage := s.englishCorpus(corpus)
	writeJSON(w, status, map[string]any{
		"ok": err == nil, "buildId": s.config.BuildID, "referenceVersion": s.config.ReferenceVersion, "referenceCount": corpus.count, "modelMode": model["mode"],
		"modelTarget": model, "researchModelTarget": s.config.Research.health(s.config.Mock), "remoteReferences": remote,
		"referenceSync": syncHealth(s.config.DataRoot, s.config.GitHubToken != ""), "referenceAgent": research,
		"answerRouting": map[string]any{
			"mode": s.config.AnswerRouting.Mode, "byTier": answerRouting.ByTier, "fallbacks": answerRouting.Fallbacks,
			"shadowRehearsalVersion": s.config.AnswerRouting.ShadowVersion,
			"pyBotEnabled":           !s.config.Mock && s.config.AnswerRouting.PyBot.BaseURL != "",
			"pyBotOnly":              s.config.AnswerRouting.PyBotOnly && !s.config.Mock,
			"pyBotOnlyByTier":        answerRouting.PyBotOnlyByTier,
			"pyBotModels":            pyBotExperimentModels,
			"pyBotRequests":          answerRouting.PyBotRequests, "pyBotFallbacks": answerRouting.PyBotFallbacks,
			"thinkingSwitchable": s.thinkingSwitchable(),
		},
		"contextBudget": budget, "referenceLanguage": corpus.language, "queryRouting": routing, "translationCache": translation,
		"translationEngine": s.translationStatus(), "translationIndex": coverage,
	})
}

// translationStatus 报告两向可用性与当前引擎版本，不含任何会话文本。
func (s *server) translationStatus() translationEngineStatus {
	if s.translator == nil {
		return translationEngineStatus{Directions: map[string]translationDirection{}}
	}
	status := s.translator.Status()
	status.Enabled = true
	return status
}

// thinkingSwitchable reports whether any answer target declares the thinking
// capability. The switch stays available when PyBot is down.
func (s *server) thinkingSwitchable() bool {
	for _, tier := range []target{s.config.Chat, s.config.AnswerRouting.Low, s.config.AnswerRouting.High} {
		if tier.EnableThinking != nil {
			return true
		}
	}
	return false
}

func syncHealth(root string, token bool) map[string]any {
	directory := filepath.Join(root, "content", "references", "generated")
	var state struct {
		LastRunAt         *string
		LastSuccessAt     *string
		LastFullSuccessAt *string
		GitHub            struct{ Authenticated *bool }
		Warnings          []string
		TranslationQueue  []any
	}
	var running struct{ StartedAt *string }
	status := "not-run"
	if readJSONFile(filepath.Join(directory, ".sync-state.json"), 2<<20, &state) {
		status = "ran"
	}
	warnings := []string{}
	limit := 5000
	if !token {
		limit = 60
		warnings = append(warnings, "GitHub 未认证：API 配额 60 次/小时，可能不完整")
	}
	warnings = append(warnings, state.Warnings...)
	if readJSONFile(filepath.Join(directory, ".sync-running.json"), 128_000, &running) {
		status = "interrupted"
		if running.StartedAt == nil {
			unknown := "unknown"
			running.StartedAt = &unknown
		}
		warnings = append(warnings, "上次资料同步未完成，当前语料可能不完整；请重新运行同步。")
	}
	return map[string]any{
		"status": status, "runningSince": running.StartedAt, "lastRunAt": state.LastRunAt, "lastSuccessAt": state.LastSuccessAt,
		"lastFullSuccessAt": state.LastFullSuccessAt, "translationPending": len(state.TranslationQueue),
		"github": map[string]any{
			"tokenConfigured": token, "limitPerHour": limit, "mayBeIncomplete": !token || status == "interrupted",
			"lastRunAuthenticated": state.GitHub.Authenticated,
		},
		"warnings": slices.Compact(warnings),
	}
}
