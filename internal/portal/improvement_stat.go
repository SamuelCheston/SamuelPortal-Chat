package portal

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"time"
)

type improvementContextKey struct{}

type improvementObservation struct {
	start           time.Time
	firstText       time.Time
	tier            string
	outcome         string
	fallback        bool
	retrievalBucket string
}

func improvementFrom(ctx context.Context) *improvementObservation {
	observation, _ := ctx.Value(improvementContextKey{}).(*improvementObservation)
	return observation
}

func (s *server) startImprovementAudit(ctx context.Context, id string, selected routeAuditDecision, decision *answerDecision) *routeAuditTurn {
	if improvementFrom(ctx) == nil {
		return nil
	}
	return s.routeAudit.start(id, selected, decision)
}

func (observation *improvementObservation) note(ctx context.Context, tier string, result answerAttempt) {
	if observation == nil {
		return
	}
	observation.tier = tier
	observation.outcome = auditOutcome(ctx, result)
	visible := result.firstVisible
	if visible.IsZero() {
		visible = result.firstText
	}
	if observation.firstText.IsZero() && !visible.IsZero() {
		observation.firstText = visible
	}
}

func (observation *improvementObservation) retrieval(count int) {
	if observation == nil {
		return
	}
	switch {
	case count < 2:
		observation.retrievalBucket = strconv.Itoa(count)
	case count < 5:
		observation.retrievalBucket = "2–4"
	default:
		observation.retrievalBucket = "5+"
	}
}

func (observation *improvementObservation) latency() string {
	if observation.firstText.IsZero() {
		return "no-output"
	}
	switch elapsed := observation.firstText.Sub(observation.start); {
	case elapsed < time.Second:
		return "<1s"
	case elapsed < 3*time.Second:
		return "1–3s"
	case elapsed < 10*time.Second:
		return "3–10s"
	default:
		return "≥10s"
	}
}

var improvementBuildID = regexp.MustCompile(`^[a-zA-Z0-9._-]{1,128}$`)

type improvementStatistic struct {
	Version   string `json:"version"`
	Language  string `json:"language"`
	Tier      string `json:"tier"`
	Fallback  bool   `json:"fallback"`
	Retrieval string `json:"retrieval"`
	Latency   string `json:"latency"`
	Outcome   string `json:"outcome"`
}

type improvementStatisticCount struct {
	improvementStatistic
	Count int `json:"count"`
}

func (s *server) finishImprovement(ctx context.Context, observation *improvementObservation, locale string) {
	// A request that never tried to generate an answer has no result to count.
	if observation.tier == "" {
		return
	}
	version := s.config.BuildID
	if !improvementBuildID.MatchString(version) {
		version = "unknown"
	}
	outcome := observation.outcome
	if outcome == "" {
		outcome = auditOutcome(ctx, answerAttempt{})
	}
	statistic := improvementStatistic{
		Version: version, Language: locale, Tier: observation.tier, Fallback: observation.fallback,
		Retrieval: observation.retrievalBucket, Latency: observation.latency(), Outcome: outcome,
	}
	// Statistics are best effort. Losing them cannot change or delay the
	// response body, status, or upstream selection.
	if err := s.improvement.recordStatistic(observation.start, statistic); err != nil {
		s.improvement.reportStatisticError()
	}
}

func (store *improvementStore) reportStatisticError() {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := store.now()
	if now.Sub(store.lastStatisticError) >= time.Minute {
		store.lastStatisticError = now
		// Avoid logging user-controlled paths or the persisted content.
		log.Print("visitor improvement: unable to save operating statistics")
	}
}

func (store *improvementStore) recordStatistic(day time.Time, statistic improvementStatistic) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	path := filepath.Join(store.root, "statistics", day.UTC().Format(time.DateOnly)+".json")
	data := make(map[string]improvementStatisticCount)
	err := readImprovementFile(path, 2<<20, &data)
	if !errors.Is(err, os.ErrNotExist) && err != nil {
		return err
	}
	if data == nil {
		return errors.New("invalid statistics data")
	}
	key, err := json.Marshal(statistic)
	if err != nil {
		return err
	}
	current := data[string(key)]
	current.improvementStatistic = statistic
	current.Count++
	data[string(key)] = current
	return writeJSONFile(path, data)
}

func (s *server) startImprovementUIStream(w http.ResponseWriter, debugModel, questionID string) (uiStream, bool) {
	stream, ok := startUIStream(w, debugModel)
	if !s.config.Mock {
		stream.improvementQuestionID = questionID
	}
	return stream, ok
}
