package portal

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	improvementVersion         = 1
	improvementBodyLimit       = 64 << 10
	improvementTextLimit       = 32 << 10
	improvementRecordLimit     = 128 << 10
	improvementLifetime        = 30 * 24 * time.Hour
	improvementSummaryLifetime = 90 * 24 * time.Hour
	improvementReplayWindow    = 48 * time.Hour
	improvementMaxSubmissions  = 20_000
	improvementMaxRatings      = 80_000
	improvementDeleteHeader    = "X-Improvement-Delete-Key"
)

var (
	improvementID          = regexp.MustCompile(`^[0-9a-f]{32}$`)
	improvementKey         = regexp.MustCompile(`^[0-9a-f]{64}$`)
	improvementEmail       = regexp.MustCompile(`(?i)[a-z0-9.!#$%&'*+/=?^_` + "\x60" + `{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+`)
	improvementPhone       = regexp.MustCompile(`(?:\+?\d[ .()-]*){8,15}\d|\b[3689]\d{3}[ -]?\d{4}\b`)
	improvementSecret      = regexp.MustCompile(`(?i)-----BEGIN (?:[A-Z ]*PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----|\b(?:sk-(?:proj-)?|gh[pousr]_|github_pat_|xox[baprs]-|AIza)[a-z0-9_-]{12,}|\b(?:api[_ -]?key|password|passwd|token|secret|authorization)\s*[:=]\s*(?:bearer\s+)?["']?[a-z0-9_./+=-]{8,}`)
	errImprovementConflict = errors.New("submission conflict")
	errImprovementFull     = errors.New("storage capacity reached")
)

type improvementConsent struct {
	Version int  `json:"version"`
	Enabled bool `json:"enabled"`
}

func allowsImprovement(raw json.RawMessage) bool {
	var consent improvementConsent
	return improvementObjectFields(raw, "version", "enabled") &&
		json.Unmarshal(raw, &consent) == nil && consent.Version == improvementVersion && consent.Enabled
}

func improvementObjectFields(raw []byte, allowed ...string) bool {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	first, err := decoder.Token()
	if err != nil || first != json.Delim('{') {
		return false
	}
	seen := make(map[string]bool, len(allowed))
	for decoder.More() {
		field, err := decoder.Token()
		key, ok := field.(string)
		if err != nil || !ok || seen[key] || !slices.Contains(allowed, key) {
			return false
		}
		seen[key] = true
		var value json.RawMessage
		if decoder.Decode(&value) != nil {
			return false
		}
	}
	if last, err := decoder.Token(); err != nil || last != json.Delim('}') {
		return false
	}
	_, err = decoder.Token()
	return err == io.EOF
}

type improvementTurn struct {
	User      string `json:"user,omitempty"`
	Assistant string `json:"assistant,omitempty"`
}

type improvementSubmission struct {
	ID        string            `json:"id"`
	Kind      string            `json:"kind"`
	Version   int               `json:"version"`
	Purposes  bool              `json:"purposes,omitempty"`
	Rating    string            `json:"rating,omitempty"`
	Reason    string            `json:"reason,omitempty"`
	Turns     []improvementTurn `json:"turns,omitempty"`
	DeleteKey string            `json:"deleteKey,omitempty"`
}

type improvementReceipt struct {
	ID        string    `json:"id"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type improvementRecord struct {
	improvementReceipt
	Kind       string            `json:"kind,omitempty"`
	Version    int               `json:"version,omitempty"`
	Purposes   bool              `json:"purposes,omitempty"`
	Rating     string            `json:"rating,omitempty"`
	Reason     string            `json:"reason,omitempty"`
	Turns      []improvementTurn `json:"turns,omitempty"`
	Targets    []improvementTurn `json:"targets,omitempty"`
	KeyHash    string            `json:"keyHash"`
	Digest     string            `json:"digest,omitempty"`
	DeletedAt  time.Time         `json:"deletedAt,omitzero"`
	Review     string            `json:"review,omitempty"`
	ReviewedAt time.Time         `json:"reviewedAt,omitzero"`
}

type improvementRatings struct {
	Submissions map[string]string         `json:"submissions"`
	Counts      map[string]map[string]int `json:"counts"`
}

type improvementStore struct {
	revocations        string
	tasks              map[string]*improvementTask
	mu                 sync.Mutex
	root               string
	now                func() time.Time
	lastStatisticError time.Time
}

func newImprovementStore(cacheRoot string) *improvementStore {
	return &improvementStore{
		root:        filepath.Join(cacheRoot, "improvement-v1"),
		revocations: filepath.Join(cacheRoot, "improvement-revocations-v1"),
		now:         time.Now,
	}
}

func decodeImprovement(reader io.Reader, out any) error {
	decoder := json.NewDecoder(reader)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(out); err != nil {
		return err
	}
	var trailing json.RawMessage
	if err := decoder.Decode(&trailing); err != io.EOF {
		return errors.New("trailing data")
	}
	return nil
}

func sameImprovementOrigin(r *http.Request) bool {
	site := r.Header.Get("Sec-Fetch-Site")
	if site != "" && site != "same-origin" {
		return false
	}
	origin, err := url.Parse(r.Header.Get("Origin"))
	if err != nil || origin.User != nil || origin.Path != "" || origin.RawQuery != "" || origin.Fragment != "" ||
		(origin.Scheme != "http" && origin.Scheme != "https") {
		return false
	}
	if r.TLS != nil && origin.Scheme != "https" {
		return false
	}
	return strings.EqualFold(origin.Host, r.Host)
}

func validImprovementRating(rating, reason string) bool {
	if rating != "helpful" && rating != "unhelpful" {
		return false
	}
	switch reason {
	case "", "incorrect", "irrelevant", "outdated", "unsupported", "missing-context", "language", "slow":
		return true
	default:
		return false
	}
}

func validImprovementSubmission(input improvementSubmission) string {
	if !improvementID.MatchString(input.ID) || input.Version != improvementVersion {
		return "invalid-submission"
	}
	if input.Kind == "rating" {
		if input.Purposes || input.Turns != nil || input.DeleteKey != "" || !validImprovementRating(input.Rating, input.Reason) {
			return "invalid-submission"
		}
		return ""
	}
	if !input.Purposes || !improvementKey.MatchString(input.DeleteKey) || len(input.Turns) == 0 || len(input.Turns) > 3 {
		return "invalid-submission"
	}
	switch input.Kind {
	case "automatic":
		if len(input.Turns) != 1 || input.Rating != "" || input.Reason != "" ||
			strings.TrimSpace(input.Turns[0].User) == "" || strings.TrimSpace(input.Turns[0].Assistant) == "" {
			return "invalid-submission"
		}
	case "manual":
		if !validImprovementRating(input.Rating, input.Reason) {
			return "invalid-submission"
		}
	default:
		return "invalid-submission"
	}
	total := 0
	for _, turn := range input.Turns {
		if strings.TrimSpace(turn.User) == "" && strings.TrimSpace(turn.Assistant) == "" {
			return "invalid-submission"
		}
		for _, value := range []string{turn.User, turn.Assistant} {
			total += len(value)
			if !utf8.ValidString(value) || strings.IndexFunc(value, func(char rune) bool {
				return unicode.IsControl(char) && char != '\n' && char != '\r' && char != '\t'
			}) >= 0 {
				return "invalid-submission"
			}
			if improvementEmail.MatchString(value) || improvementPhone.MatchString(value) || improvementSecret.MatchString(value) {
				return "sensitive-content"
			}
		}
	}
	if total > improvementTextLimit {
		return "content-too-large"
	}
	return ""
}

func (s *server) submitImprovement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	fail := func(status int, code string) { writeJSON(w, status, map[string]string{"error": code}) }
	if !sameImprovementOrigin(r) {
		fail(http.StatusForbidden, "origin")
		return
	}
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mediaType != "application/json" {
		fail(http.StatusUnsupportedMediaType, "content-type")
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, improvementBodyLimit))
	var input improvementSubmission
	if err == nil {
		err = decodeImprovement(bytes.NewReader(raw), &input)
	}
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			fail(http.StatusRequestEntityTooLarge, "content-too-large")
		} else {
			fail(http.StatusBadRequest, "invalid-submission")
		}
		return
	}
	fields := []string{"version", "id", "kind", "rating", "reason"}
	if input.Kind != "rating" {
		fields = append(fields, "purposes", "turns", "deleteKey")
	}
	if !utf8.Valid(raw) || !improvementObjectFields(raw, fields...) {
		fail(http.StatusBadRequest, "invalid-submission")
		return
	}
	if reason := validImprovementSubmission(input); reason != "" {
		fail(http.StatusBadRequest, reason)
		return
	}
	if retry := s.improvementRate.retry(requestClient(r), time.Now(), 24); retry > 0 {
		w.Header().Set("Retry-After", "60")
		fail(http.StatusTooManyRequests, "rate-limited")
		return
	}
	var receipt *improvementReceipt
	if input.Kind == "rating" {
		err = s.improvement.rate(input)
	} else {
		receipt, err = s.improvement.save(input)
	}
	switch {
	case errors.Is(err, errImprovementConflict):
		fail(http.StatusConflict, "conflict")
	case err != nil:
		fail(http.StatusServiceUnavailable, "unavailable")
	default:
		if receipt == nil {
			w.WriteHeader(http.StatusNoContent)
		} else {
			writeJSON(w, http.StatusOK, receipt)
		}
	}
}

func (s *server) deleteImprovement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !sameImprovementOrigin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin"})
		return
	}
	id, key := r.PathValue("id"), r.Header.Get(improvementDeleteHeader)
	if !improvementID.MatchString(id) || !improvementKey.MatchString(key) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid-credential"})
		return
	}
	if retry := s.improvementDeleteRate.retry(requestClient(r), time.Now(), 120); retry > 0 {
		w.Header().Set("Retry-After", "60")
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "rate-limited"})
		return
	}
	ok, err := s.improvement.remove(id, key)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
	} else if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not-found"})
	} else {
		w.WriteHeader(http.StatusNoContent)
	}
}

type improvementRateLimit struct {
	mu      sync.Mutex
	windows map[string]rateWindow
}

func (limit *improvementRateLimit) retry(peer string, now time.Time, requests int) int {
	limit.mu.Lock()
	defer limit.mu.Unlock()
	if limit.windows == nil {
		limit.windows = make(map[string]rateWindow)
	}
	for key, window := range limit.windows {
		if !now.Before(window.expires) {
			delete(limit.windows, key)
		}
	}
	window, found := limit.windows[peer]
	if !found {
		window.expires = now.Add(time.Minute)
		if len(limit.windows) >= 20_000 {
			return 60
		}
	}
	if window.count >= requests {
		return 60
	}
	window.count++
	limit.windows[peer] = window
	return 0
}

func readImprovementFile(path string, maximum int64, value any) error {
	raw, err := boundedFile(path, maximum)
	if err != nil {
		return err
	}
	if int64(len(raw)) > maximum {
		return errors.New("improvement file too large")
	}
	return json.Unmarshal(raw, value)
}

func (store *improvementStore) samplePath(id string) string {
	return filepath.Join(store.root, "samples", id+".json")
}

func (store *improvementStore) save(input improvementSubmission) (*improvementReceipt, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	path, now := store.samplePath(input.ID), store.now().UTC()
	if _, err := store.readRevocation(input.ID); !errors.Is(err, os.ErrNotExist) {
		if err == nil {
			err = errImprovementConflict
		}
		return nil, err
	}
	keyHash := contentHash(input.DeleteKey)
	input.DeleteKey = ""
	body, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	digest := contentHash(string(body))
	var stored improvementRecord
	err = readImprovementFile(path, improvementRecordLimit, &stored)
	switch {
	case err == nil:
		if stored.DeletedAt.IsZero() && now.Before(stored.ExpiresAt) &&
			subtle.ConstantTimeCompare([]byte(keyHash), []byte(stored.KeyHash)) == 1 && digest == stored.Digest {
			return &stored.improvementReceipt, nil
		}
		return nil, errImprovementConflict
	case !errors.Is(err, os.ErrNotExist):
		return nil, err
	}
	entries, err := os.ReadDir(filepath.Dir(path))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if len(entries) >= improvementMaxSubmissions {
		return nil, errImprovementFull
	}
	receipt := improvementReceipt{ID: input.ID, CreatedAt: now, ExpiresAt: now.Add(improvementLifetime)}
	stored = improvementRecord{improvementReceipt: receipt, Kind: input.Kind, Version: input.Version,
		Purposes: true, Rating: input.Rating, Reason: input.Reason, Turns: input.Turns,
		KeyHash: keyHash, Digest: digest, Review: "pending"}
	if err := writeJSONFile(path, stored); err != nil {
		return nil, err
	}
	return &receipt, nil
}

func (store *improvementStore) remove(id, secret string) (bool, error) {
	store.mu.Lock()
	ok, err := store.removeRecord(id, secret)
	wait := func() error { return nil }
	if ok {
		wait = store.cancelSampleTasks(id)
	}
	store.mu.Unlock()
	return ok, errors.Join(err, wait())
}

func (store *improvementStore) removeRecord(id, secret string) (bool, error) {
	path, now := store.samplePath(id), store.now().UTC()
	keyHash := contentHash(secret)
	var stored improvementRecord
	if entry, err := store.readRevocation(id); err == nil {
		if subtle.ConstantTimeCompare([]byte(keyHash), []byte(entry.KeyHash)) != 1 {
			return false, nil
		}
		if err := readImprovementFile(path, improvementRecordLimit, &stored); errors.Is(err, os.ErrNotExist) ||
			err == nil && !stored.DeletedAt.IsZero() {
			return true, nil
		} else if err != nil {
			return true, err
		}
		return true, store.tombstone(path, stored.improvementReceipt, keyHash, entry.RevokedAt)
	} else if !errors.Is(err, os.ErrNotExist) {
		return false, err
	}
	err := readImprovementFile(path, improvementRecordLimit, &stored)
	if errors.Is(err, os.ErrNotExist) {
		entries, listErr := os.ReadDir(filepath.Dir(path))
		if listErr != nil && !errors.Is(listErr, os.ErrNotExist) {
			return false, listErr
		}
		if len(entries) >= improvementMaxSubmissions {
			return false, errImprovementFull
		}
		// The submit can still be queued when the browser didn't receive a reply.
		// Reserve deletion first so the matching upload cannot recreate the body.
		return true, store.revoke(path, improvementReceipt{ID: id}, keyHash, now)
	}
	if err != nil {
		return false, err
	}
	if subtle.ConstantTimeCompare([]byte(keyHash), []byte(stored.KeyHash)) != 1 {
		return false, nil
	}
	if !stored.DeletedAt.IsZero() {
		return true, nil
	}
	return true, store.revoke(path, stored.improvementReceipt, keyHash, now)
}

func (store *improvementStore) tombstone(path string, receipt improvementReceipt, keyHash string, now time.Time) error {
	return writeJSONFile(path, improvementRecord{improvementReceipt: receipt, KeyHash: keyHash, DeletedAt: now})
}

func (store *improvementStore) loadRatings() (improvementRatings, error) {
	data := improvementRatings{Submissions: make(map[string]string), Counts: make(map[string]map[string]int)}
	err := readImprovementFile(filepath.Join(store.root, "ratings.json"), 16<<20, &data)
	if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if data.Submissions == nil || data.Counts == nil {
		return data, errors.New("invalid rating ledger")
	}
	return data, err
}

func (store *improvementStore) rate(input improvementSubmission) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	data, err := store.loadRatings()
	if err != nil {
		return err
	}
	// A pure rating keeps only a random deduplication ID and its date.
	if _, ok := data.Submissions[input.ID]; ok {
		return nil
	}
	if len(data.Submissions) >= improvementMaxRatings {
		return errImprovementFull
	}
	date := store.now().UTC().Format(time.DateOnly)
	data.Submissions[input.ID] = date
	counts := data.Counts[date]
	if counts == nil {
		counts = make(map[string]int)
		data.Counts[date] = counts
	}
	counts[input.Rating+":"+input.Reason]++
	return writeJSONFile(filepath.Join(store.root, "ratings.json"), data)
}

func (store *improvementStore) sweep() error {
	store.mu.Lock()
	var cancellations []func() error
	defer func() {
		store.mu.Unlock()
		for _, wait := range cancellations {
			if wait() != nil {
				log.Print("visitor improvement: unable to erase expired task work")
			}
		}
	}()
	now := store.now().UTC()
	var failures []error
	samples := filepath.Join(store.root, "samples")
	entries, err := os.ReadDir(samples)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		failures = append(failures, err)
	}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !improvementID.MatchString(id) || entry.Name() != id+".json" {
			continue
		}
		path := store.samplePath(id)
		var record improvementRecord
		if err := readImprovementFile(path, improvementRecordLimit, &record); err != nil {
			failures = append(failures, err)
		} else if !record.DeletedAt.IsZero() {
			if !now.Before(record.DeletedAt.Add(improvementReplayWindow)) {
				failures = append(failures, os.Remove(path))
			}
		} else {
			entry, err := store.readRevocation(id)
			switch {
			case err == nil:
				failures = append(failures, store.tombstone(path, record.improvementReceipt, entry.KeyHash, entry.RevokedAt))
				cancellations = append(cancellations, store.cancelSampleTasks(id))
			case !errors.Is(err, os.ErrNotExist):
				failures = append(failures, err)
			case !now.Add(time.Minute).Before(record.ExpiresAt):
				failures = append(failures, store.revoke(path, record.improvementReceipt, record.KeyHash, now))
				cancellations = append(cancellations, store.cancelSampleTasks(id))
			}
		}
	}
	failures = append(failures, store.sweepRevocations(now))
	cutoff := now.Add(-improvementSummaryLifetime).Format(time.DateOnly)
	ratings, err := store.loadRatings()
	if err != nil {
		failures = append(failures, err)
	} else {
		changed := false
		for date := range ratings.Counts {
			if date < cutoff {
				delete(ratings.Counts, date)
				changed = true
			}
		}
		for id, date := range ratings.Submissions {
			if date < cutoff {
				delete(ratings.Submissions, id)
				changed = true
			}
		}
		if changed {
			failures = append(failures, writeJSONFile(filepath.Join(store.root, "ratings.json"), ratings))
		}
	}
	stats := filepath.Join(store.root, "statistics")
	days, err := os.ReadDir(stats)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		failures = append(failures, err)
	}
	for _, day := range days {
		date := strings.TrimSuffix(day.Name(), ".json")
		if _, err := time.Parse(time.DateOnly, date); err == nil && date < cutoff {
			failures = append(failures, os.Remove(filepath.Join(stats, day.Name())))
		}
	}
	return errors.Join(failures...)
}

func (s *server) sweepImprovement() {
	if err := s.improvement.sweep(); err != nil {
		log.Print("visitor improvement: unable to finish retention cleanup")
	}
	if err := s.improvement.cleanupTaskWork(); err != nil {
		log.Print("visitor improvement: unable to finish sandbox cleanup")
	}
	if err := s.routeAudit.expire(time.Now().Add(time.Minute)); err != nil {
		log.Print("routing audit: unable to expire old records")
	}
}
