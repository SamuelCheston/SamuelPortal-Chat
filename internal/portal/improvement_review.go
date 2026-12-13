package portal

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type improvementReview struct {
	Decision string            `json:"decision"`
	Targets  []improvementTurn `json:"targets,omitempty"`
}

type improvementReviewView struct {
	Targets []improvementTurn `json:"targets,omitempty"`
	improvementReceipt
	Kind       string            `json:"kind"`
	Rating     string            `json:"rating,omitempty"`
	Reason     string            `json:"reason,omitempty"`
	Turns      []improvementTurn `json:"turns,omitempty"`
	Review     string            `json:"review"`
	ReviewedAt time.Time         `json:"reviewedAt,omitzero"`
}

func reviewView(record improvementRecord, withText bool) improvementReviewView {
	view := improvementReviewView{
		improvementReceipt: record.improvementReceipt, Kind: record.Kind, Rating: record.Rating,
		Reason: record.Reason, Review: record.Review, ReviewedAt: record.ReviewedAt,
	}
	if withText {
		view.Turns = record.Turns
		view.Targets = record.Targets
	}
	return view
}

func (store *improvementStore) currentSample(id string) (improvementRecord, error) {
	var record improvementRecord
	if _, err := store.readRevocation(id); !errors.Is(err, os.ErrNotExist) {
		if err == nil {
			err = fs.ErrNotExist
		}
		return record, err
	}
	err := readImprovementFile(store.samplePath(id), improvementRecordLimit, &record)
	if err == nil && (!record.DeletedAt.IsZero() || !store.now().Before(record.ExpiresAt) ||
		record.Version != improvementVersion || !record.Purposes) {
		err = fs.ErrNotExist
	}
	return record, err
}

func (store *improvementStore) samplesForReview() ([]improvementReviewView, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	records := []improvementReviewView{}
	entries, err := os.ReadDir(filepath.Join(store.root, "samples"))
	if errors.Is(err, os.ErrNotExist) {
		return records, nil
	}
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !improvementID.MatchString(id) || entry.Name() != id+".json" {
			continue
		}
		record, err := store.currentSample(id)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		records = append(records, reviewView(record, false))
	}
	sort.Slice(records, func(i, j int) bool {
		return records[j].CreatedAt.Before(records[i].CreatedAt)
	})
	return records, nil
}

func (store *improvementStore) review(id string, review improvementReview) error {
	now := store.now().UTC()
	store.mu.Lock()
	record, err := store.currentSample(id)
	if err != nil {
		store.mu.Unlock()
		return err
	}
	if review.Decision == "reject" {
		err := store.revoke(store.samplePath(id), record.improvementReceipt, record.KeyHash, now)
		wait := store.cancelSampleTasks(id)
		store.mu.Unlock()
		return errors.Join(err, wait())
	}
	if record.Review != "pending" {
		store.mu.Unlock()
		return errImprovementConflict
	}
	record.Review = review.Decision
	record.ReviewedAt = now
	record.Targets = review.Targets
	err = writeJSONFile(store.samplePath(id), record)
	store.mu.Unlock()
	return err
}

func validateImprovementReview(review improvementReview) bool {
	switch review.Decision {
	case "reject", "evaluation":
		return len(review.Targets) == 0
	case "training", "both":
		// A reviewer supplies verified user/answer pairs for training. The
		// visitor's original answer stays available for evaluation only.
		input := improvementSubmission{
			ID: strings.Repeat("a", 32), DeleteKey: strings.Repeat("a", 64), Version: improvementVersion,
			Kind: "manual", Turns: review.Targets, Rating: "helpful", Purposes: true,
		}
		if validImprovementSubmission(input) != "" {
			return false
		}
		for _, target := range review.Targets {
			if strings.TrimSpace(target.User) == "" || strings.TrimSpace(target.Assistant) == "" {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func improvementReviewFailure(w http.ResponseWriter, err error) {
	code := http.StatusServiceUnavailable
	switch {
	case errors.Is(err, os.ErrNotExist):
		code = http.StatusNotFound
	case errors.Is(err, errImprovementConflict):
		code = http.StatusConflict
	}
	writeJSON(w, code, map[string]string{"error": http.StatusText(code)})
}

func (store *improvementStore) reviewHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /samples", func(w http.ResponseWriter, _ *http.Request) {
		records, err := store.samplesForReview()
		if err != nil {
			improvementReviewFailure(w, err)
			return
		}
		writeJSON(w, http.StatusOK, records)
	})
	mux.HandleFunc("GET /samples/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if !improvementID.MatchString(id) {
			improvementReviewFailure(w, fs.ErrNotExist)
			return
		}
		store.mu.Lock()
		defer store.mu.Unlock()
		record, err := store.currentSample(id)
		if err != nil {
			improvementReviewFailure(w, err)
			return
		}
		writeJSON(w, http.StatusOK, reviewView(record, true))
	})
	mux.HandleFunc("POST /samples/{id}/review", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if !improvementID.MatchString(id) {
			improvementReviewFailure(w, fs.ErrNotExist)
			return
		}
		var review improvementReview
		if decodeImprovement(http.MaxBytesReader(w, r.Body, improvementBodyLimit), &review) != nil ||
			!validateImprovementReview(review) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid review"})
			return
		}
		if err := store.review(id, review); err != nil {
			improvementReviewFailure(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	return mux
}

type improvementWorkers struct {
	source string
	script string
	models string
}

func (s *server) startImprovementPrivateServices(ctx context.Context) {
	if s.config.ImprovementReviewEnabled {
		s.improvement.startSocket(ctx, "review.sock", s.improvement.reviewHandler())
	}
	if s.config.ImprovementModelLab != "" && s.config.ImprovementWorker != "" {
		worker := improvementWorkers{
			source: s.config.ImprovementModelLab, script: s.config.ImprovementWorker,
			models: s.config.ImprovementModels,
		}
		if worker.valid() {
			s.improvement.startSocket(ctx, "model-lab.sock", s.improvement.taskHandler(worker))
		} else {
			log.Print("visitor improvement: invalid private ModelLab worker configuration")
		}
	}
}

func (worker improvementWorkers) valid() bool {
	return filepath.IsAbs(worker.source) &&
		fs.ValidPath(worker.script) && worker.script != "." && path.Ext(worker.script) == ".py" &&
		(worker.models == "" || filepath.IsAbs(worker.models))
}

func (store *improvementStore) startSocket(ctx context.Context, name string, handler http.Handler) {
	if err := os.MkdirAll(store.root, 0700); err != nil {
		log.Print("visitor improvement: unable to open private service directory")
		return
	}
	info, err := os.Lstat(store.root)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		log.Print("visitor improvement: private service directory must be owner-only")
		return
	}
	socketPath := filepath.Join(store.root, name)
	if info, err := os.Lstat(socketPath); err == nil && info.Mode()&os.ModeSocket != 0 {
		// A normal shutdown removes the socket. Only replace a stale one.
		active, dialErr := net.DialTimeout("unix", socketPath, 500*time.Millisecond)
		if dialErr == nil {
			_ = active.Close()
			log.Print("visitor improvement: private service already running")
			return
		}
		if err := os.Remove(socketPath); err != nil {
			log.Print("visitor improvement: unable to remove stale socket")
			return
		}
	}
	listener, err := net.Listen("unix", socketPath)
	if err != nil {
		log.Print("visitor improvement: unable to listen privately")
		return
	}
	if err := os.Chmod(socketPath, 0600); err != nil {
		_ = listener.Close()
		log.Print("visitor improvement: unable to protect the private listener")
		return
	}
	mux := &http.Server{
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       30 * time.Second,
		BaseContext:       func(_ net.Listener) context.Context { return ctx },
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			handler.ServeHTTP(w, r)
		}),
	}
	go func() {
		<-ctx.Done()
		_ = mux.Close()
	}()
	go func() {
		defer listener.Close()
		if err := mux.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
			log.Print("visitor improvement: private service stopped")
		}
	}()
}
