package portal

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func improvementRequest(t *testing.T, handler http.Handler, method, endpoint, origin, key string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var raw string
	switch value := body.(type) {
	case string:
		raw = value
	case nil:
	default:
		encoded, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		raw = string(encoded)
	}
	request := httptest.NewRequest(method, "https://portal.test"+endpoint, strings.NewReader(raw))
	request.Header.Set("Origin", origin)
	request.Header.Set("Content-Type", "application/json")
	if key != "" {
		request.Header.Set(improvementDeleteHeader, key)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

const improvementTestOrigin = "https://portal.test"

func improvementTestSample(id, kind string) improvementSubmission {
	input := improvementSubmission{
		Version: improvementVersion, ID: id, DeleteKey: strings.Repeat("a", 64), Kind: kind, Purposes: true,
		Turns: []improvementTurn{{User: "Synthetic feedback question", Assistant: "Synthetic feedback reply"}},
	}
	if kind == "manual" {
		input.Rating = "helpful"
	}
	return input
}

func TestImprovementIndependentChoicesHTTP(t *testing.T) {
	for options := range 8 {
		t.Run(fmt.Sprintf("%03b", options), func(t *testing.T) {
			const stats, auto, manual = 1, 2, 4
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Only this answer.\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
			}))
			defer upstream.Close()
			config := fixtureConfig(t)
			config.Mock = false
			config.Chat = target{BaseURL: upstream.URL, Model: "standard"}
			config.AnswerRouting.PyBot = target{BaseURL: upstream.URL, Model: "pybot"}
			config.RouteAuditPairingCode = "test-review-code"
			service := fixtureServer(t, config)
			chat := map[string]any{
				"messages": []message{{ID: "question", Role: "user", Parts: []part{{Type: "text", Text: "Hello!"}}}},
			}
			if options&stats != 0 {
				chat["improvementStatistics"] = improvementConsent{Version: improvementVersion, Enabled: true}
			}
			if options&auto != 0 {
				chat["improvementAutomatic"] = true
			}
			response := improvementRequest(t, service, http.MethodPost, "/api/chat", improvementTestOrigin, "", chat)
			if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "Only this answer.") {
				t.Fatalf("chat response %d: %s", response.Code, response.Body)
			}
			if marker := strings.Contains(response.Body.String(), `"type":"data-improvement-answer"`); marker != (options&auto != 0) {
				t.Fatalf("unexpected completion marker: %s", response.Body)
			}
			if options&auto != 0 {
				sample := improvementTestSample(strings.Repeat("1", 32), "automatic")
				response := improvementRequest(t, service, http.MethodPost, "/api/improvement", improvementTestOrigin, "", sample)
				if response.Code != http.StatusOK {
					t.Fatalf("auto submission: %d %s", response.Code, response.Body)
				}
			}
			if options&manual != 0 {
				rating := improvementSubmission{Version: improvementVersion, ID: strings.Repeat("2", 32), Kind: "rating", Rating: "unhelpful", Reason: "incorrect"}
				response := improvementRequest(t, service, http.MethodPost, "/api/improvement", improvementTestOrigin, "", rating)
				if response.Code != http.StatusNoContent {
					t.Fatalf("rating submission: %d %s", response.Code, response.Body)
				}
			}
			for _, fixture := range []struct {
				path string
				flag int
			}{
				{service.routeAudit.path, stats},
				{filepath.Join(service.improvement.root, "statistics"), stats},
				{filepath.Join(service.improvement.root, "samples"), auto},
				{filepath.Join(service.improvement.root, "ratings.json"), manual},
			} {
				_, err := os.Stat(fixture.path)
				if (err == nil) != (options&fixture.flag != 0) {
					t.Errorf("choice %03b: %s: %v", options, filepath.Base(fixture.path), err)
				}
			}
		})
	}
}

func TestImprovementConsentFailClosed(t *testing.T) {
	for _, raw := range []string{
		"", `true`, `null`, `{"version":0,"enabled":true}`, `{"version":1}`,
		`{"version":1,"enabled":"true"}`, `{"version":1,"Enabled":true}`,
		`{"version":1,"enabled":false,"enabled":true}`, `{"version":1,"enabled":true,"details":"hidden"}`,
	} {
		if allowsImprovement(json.RawMessage(raw)) {
			t.Errorf("unexpected opt-in for %s", raw)
		}
	}
	if !allowsImprovement(json.RawMessage(`{"enabled":true,"version":1}`)) {
		t.Fatal("active authorization was refused")
	}
}

func TestImprovementSampleRetryDeletionAndIsolationHTTP(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	const endpoint = "/api/improvement"
	sample := improvementTestSample(strings.Repeat("a", 32), "manual")

	for _, check := range []struct {
		origin string
		body   any
		status int
	}{
		{"https://other.test", sample, http.StatusForbidden},
		{"", sample, http.StatusForbidden},
		{improvementTestOrigin, `{"version":1,"kind":"rating","id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","rating":"helpful","turns":null}`, http.StatusBadRequest},
		{improvementTestOrigin, `{"version":1,"kind":"rating","id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","rating":"helpful","ip":"example"}`, http.StatusBadRequest},
	} {
		response := improvementRequest(t, service, http.MethodPost, endpoint, check.origin, "", check.body)
		if response.Code != check.status {
			t.Fatalf("want HTTP %d, got %d: %s", check.status, response.Code, response.Body)
		}
	}

	key := sample.DeleteKey
	path := service.improvement.samplePath(sample.ID)
	count := 0
	for range 2 {
		response := improvementRequest(t, service, http.MethodPost, endpoint, improvementTestOrigin, "", sample)
		if response.Code != http.StatusOK || strings.Contains(response.Body.String(), key) {
			t.Fatalf("sample response %d: %s", response.Code, response.Body)
		}
		data, err := os.ReadFile(path)
		if err != nil || strings.Contains(string(data), key) {
			t.Fatalf("storage error %v or leaked deletion key", err)
		}
		count++
	}
	if count != 2 {
		t.Fatal("both original and retry must succeed")
	}
	if response := improvementRequest(t, service, http.MethodDelete, endpoint+"/"+sample.ID, improvementTestOrigin, strings.Repeat("b", 64), nil); response.Code != http.StatusNotFound {
		t.Fatalf("incorrect key produced HTTP %d", response.Code)
	}
	changed := sample
	changed.Turns = []improvementTurn{{User: "Other question", Assistant: "Other answer"}}
	if response := improvementRequest(t, service, http.MethodPost, endpoint, improvementTestOrigin, "", changed); response.Code != http.StatusConflict {
		t.Fatalf("rewrite produced HTTP %d", response.Code)
	}
	sensitive := sample
	sensitive.ID = strings.Repeat("b", 32)
	sensitive.Turns = []improvementTurn{{User: "Test address example@example.test"}}
	if response := improvementRequest(t, service, http.MethodPost, endpoint, improvementTestOrigin, "", sensitive); response.Code != http.StatusBadRequest || strings.Contains(response.Body.String(), "example@example.test") {
		t.Fatalf("sensitive body unexpectedly accepted or echoed: %d %s", response.Code, response.Body)
	}

	var healthBody string
	response := improvementRequest(t, service, http.MethodGet, "/api/health", improvementTestOrigin, "", nil)
	healthBody = response.Body.String()
	if strings.Contains(healthBody, sample.Turns[0].User) || strings.Contains(healthBody, key) || strings.Contains(healthBody, sample.ID) {
		t.Fatalf("public health response leaked improvement data")
	}
	for range 2 {
		if response := improvementRequest(t, service, http.MethodDelete, endpoint+"/"+sample.ID, improvementTestOrigin, key, nil); response.Code != http.StatusNoContent {
			t.Fatalf("delete produced HTTP %d: %s", response.Code, response.Body)
		}
	}
	if response := improvementRequest(t, service, http.MethodPost, endpoint, improvementTestOrigin, "", sample); response.Code != http.StatusConflict {
		t.Fatalf("deleted sample resurrected with HTTP %d", response.Code)
	}
	data, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(data), sample.Turns[0].User) || strings.Contains(string(data), sample.Turns[0].Assistant) {
		t.Fatalf("deleted sample still has shared text: %v", err)
	}
}

func TestImprovementConcurrentDeleteWins(t *testing.T) {
	store := newImprovementStore(t.TempDir())
	sample := improvementTestSample(strings.Repeat("c", 32), "manual")
	var group sync.WaitGroup
	group.Go(func() {
		if _, err := store.save(sample); err != nil && !errors.Is(err, errImprovementConflict) {
			t.Errorf("upload failed unexpectedly: %v", err)
		}
	})
	group.Go(func() {
		if found, err := store.remove(sample.ID, sample.DeleteKey); !found || err != nil {
			t.Errorf("delete: %t, %v", found, err)
		}
	})
	group.Wait()
	if _, err := store.currentSample(sample.ID); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("concurrent delete did not hide sample: %v", err)
	}
	if _, err := store.save(sample); !errors.Is(err, errImprovementConflict) {
		t.Errorf("concurrent delete did not prevent retry: %v", err)
	}
}

func TestImprovementReviewAndExpiry(t *testing.T) {
	store := newImprovementStore(t.TempDir())
	now := time.Now().UTC()
	store.now = func() time.Time { return now }
	sample := improvementTestSample(strings.Repeat("d", 32), "manual")
	receipt, err := store.save(sample)
	if err != nil {
		t.Fatal(err)
	}
	input := improvementTaskInput{Purpose: "training", Samples: []string{sample.ID}}
	if _, err := store.registerTask(context.Background(), input); !errors.Is(err, errImprovementConflict) {
		t.Fatalf("unreviewed sample accepted for training: %v", err)
	}
	decision := improvementReview{Decision: "training", Targets: []improvementTurn{{User: "A reviewed question", Assistant: "Verified target"}}}
	if !validateImprovementReview(decision) {
		t.Fatal("valid reviewed target rejected")
	}
	if err := store.review(sample.ID, decision); err != nil {
		t.Fatal(err)
	}
	task, err := store.registerTask(context.Background(), input)
	if err != nil {
		t.Fatal(err)
	}
	if got := task.input.Samples[0].Turns[0].Assistant; got != "Verified target" {
		t.Fatalf("training input was not the reviewed target: %q", got)
	}
	store.finishTask(task)

	now = receipt.ExpiresAt
	store = newImprovementStore(filepath.Dir(store.root))
	store.now = func() time.Time { return now }
	if _, err := store.registerTask(context.Background(), input); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("expired sample available after restart: %v", err)
	}
	if err := store.sweep(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(store.samplePath(sample.ID))
	if err != nil || strings.Contains(string(data), "Verified target") || strings.Contains(string(data), sample.Turns[0].User) {
		t.Fatalf("expired text was not physically erased: %v", err)
	}
}

func TestImprovementArtifactTensorLayout(t *testing.T) {
	for _, tc := range []struct {
		name, header string
		length       int
		valid        bool
	}{
		{"ordered coverage", `{"other":{"dtype":"F16","shape":[2],"data_offsets":[4,8]},"weight":{"dtype":"F32","shape":[],"data_offsets":[0,4]},"__metadata__":{"format":"pt"}}`, 8, true},
		{"empty tensor", `{"weight":{"dtype":"F32","shape":[1],"data_offsets":[0,4]},"empty":{"dtype":"F16","shape":[0,5],"data_offsets":[0,0]}}`, 4, true},
		{"trailing bytes", `{"weight":{"dtype":"F32","shape":[1],"data_offsets":[0,4]}}`, 8, false},
		{"interior gap", `{"one":{"dtype":"F32","shape":[1],"data_offsets":[0,4]},"two":{"dtype":"F32","shape":[1],"data_offsets":[8,12]}}`, 12, false},
		{"overlap", `{"one":{"dtype":"F32","shape":[1],"data_offsets":[0,4]},"two":{"dtype":"F16","shape":[2],"data_offsets":[2,6]}}`, 6, false},
		{"shape mismatch", `{"weight":{"dtype":"F16","shape":[1],"data_offsets":[0,4]}}`, 4, false},
		{"oversized dimension", `{"weight":{"dtype":"F64","shape":[18446744073709551615],"data_offsets":[0,8]}}`, 8, false},
		{"unknown dtype", `{"weight":{"dtype":"TEXT","shape":[1],"data_offsets":[0,4]}}`, 4, false},
		{"duplicate tensor", `{"weight":{"dtype":"F32","shape":[1],"data_offsets":[0,4]},"weight":{"dtype":"F32","shape":[1],"data_offsets":[0,4]}}`, 4, false},
		{"duplicate field", `{"weight":{"dtype":"F32","shape":[1],"shape":[1],"data_offsets":[0,4]}}`, 4, false},
		{"free form metadata", `{"weight":{"dtype":"F32","shape":[1],"data_offsets":[0,4]},"__metadata__":{"note":"sample text"}}`, 4, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "result.safetensors")
			artifact := binary.LittleEndian.AppendUint64(nil, uint64(len(tc.header)))
			artifact = append(artifact, tc.header...)
			artifact = append(artifact, make([]byte, tc.length)...)
			if err := os.WriteFile(path, artifact, 0600); err != nil {
				t.Fatal(err)
			}
			if err := validateImprovementArtifact(path); (err == nil) != tc.valid {
				t.Fatalf("valid = %t, error = %v", tc.valid, err)
			}
		})
	}
}

func TestImprovementRestartErasesInterruptedArtifacts(t *testing.T) {
	config := fixtureConfig(t)
	config.CacheRoot = t.TempDir()
	root := filepath.Join(config.CacheRoot, "improvement-v1")
	staged := filepath.Join(root, "task-work", "task-interrupted")
	orphan := filepath.Join(root, "task-results", "task-legacy")
	complete := filepath.Join(root, "task-results", "task-complete")
	for _, file := range []string{
		filepath.Join(staged, "result-pending", "result.safetensors"),
		filepath.Join(orphan, "result.safetensors"),
		filepath.Join(complete, "result.safetensors"),
		filepath.Join(complete, "manifest.json"),
	} {
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte("fixture"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := NewWithContext(t.Context(), config); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{staged, orphan} {
		if _, err := os.Lstat(dir); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("interrupted result still present: %s: %v", dir, err)
		}
	}
	if entries, err := os.ReadDir(complete); err != nil || len(entries) != 2 {
		t.Fatalf("completed result was modified: %v, %v", entries, err)
	}
}

func TestImprovementPrivateWorkerCancelsOnDelete(t *testing.T) {
	bwrap, err := exec.LookPath("bwrap")
	if err != nil || exec.Command(bwrap, "--unshare-all", "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib64", "/lib64", "/usr/bin/true").Run() != nil {
		t.Skip("private bubblewrap sandbox is unavailable")
	}
	store := newImprovementStore(t.TempDir())
	sample := improvementTestSample(strings.Repeat("e", 32), "manual")
	if _, err := store.save(sample); err != nil {
		t.Fatal(err)
	}
	if err := store.review(sample.ID, improvementReview{Decision: "evaluation"}); err != nil {
		t.Fatal(err)
	}
	source := t.TempDir()
	script := "worker.py"
	if err := os.WriteFile(filepath.Join(source, script), []byte(`
import pathlib
import sys
import time
pathlib.Path("/work/derived.txt").write_text(sys.stdin.read())
time.sleep(30)
`), 0600); err != nil {
		t.Fatal(err)
	}
	handler := store.taskHandler(improvementWorkers{source: source, script: script})
	response := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		body := fmt.Sprintf(`{"purpose":"evaluation","samples":[%q]}`, sample.ID)
		request := httptest.NewRequest(http.MethodPost, "/tasks", strings.NewReader(body))
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		response <- recorder
	}()
	timer := time.NewTimer(8 * time.Second)
	defer timer.Stop()
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	derived := ""
	for derived == "" {
		select {
		case got := <-response:
			t.Fatalf("worker exited before producing its intermediate file: %d, %s", got.Code, got.Body)
		case <-timer.C:
			t.Fatal("worker never started")
		case <-tick.C:
			paths, err := filepath.Glob(filepath.Join(store.root, "task-work", "task-*", "derived.txt"))
			if err != nil {
				t.Fatal(err)
			}
			if len(paths) > 0 {
				derived = paths[0]
			}
		}
	}
	if ok, err := store.remove(sample.ID, sample.DeleteKey); !ok || err != nil {
		t.Fatalf("delete did not cancel the worker: %t, %v", ok, err)
	}
	select {
	case got := <-response:
		if got.Code != http.StatusConflict {
			t.Fatalf("canceled worker returned %d: %s", got.Code, got.Body)
		}
	case <-timer.C:
		t.Fatal("canceled worker did not terminate")
	}
	if _, err := os.Stat(derived); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("derived text survived cancellation: %v", err)
	}
}

func TestImprovementSnapshotRestoreHonorsRevocation(t *testing.T) {
	root := t.TempDir()
	store := newImprovementStore(root)
	sample := improvementTestSample(strings.Repeat("f", 32), "manual")
	if _, err := store.save(sample); err != nil {
		t.Fatal(err)
	}
	path := store.samplePath(sample.ID)
	snapshot, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if found, err := store.remove(sample.ID, sample.DeleteKey); !found || err != nil {
		t.Fatalf("delete: %t, %v", found, err)
	}
	if err := os.WriteFile(path, snapshot, 0600); err != nil {
		t.Fatal(err)
	}
	restarted := newImprovementStore(root)
	if _, err := restarted.currentSample(sample.ID); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("snapshot restored revoked text: %v", err)
	}
	if err := restarted.sweep(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(data), sample.Turns[0].User) {
		t.Fatalf("revoked text remained after startup cleanup: %v", err)
	}
}
