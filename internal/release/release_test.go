package release

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func writeFixture(t *testing.T, root, name, text string, mode os.FileMode) {
	t.Helper()
	destination := filepath.Join(root, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(destination), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(destination, []byte(text), mode); err != nil {
		t.Fatal(err)
	}
}

func releaseInputs(t *testing.T, buildID, version string) (app, refs string) {
	t.Helper()
	app, refs = t.TempDir(), t.TempDir()
	for _, file := range []string{"messages/en.json", "messages/zh-CN.json", "content/skills/portal-fixed/SKILL.md", "web/dist/index.html"} {
		writeFixture(t, app, file, "fixture", 0644)
	}
	writeFixture(t, app, "BUILD_ID", buildID+"\n", 0644)
	writeFixture(t, app, "portal", "test binary", 0755)
	const file = "content/config/projects.json"
	writeFixture(t, refs, file, version, 0644)
	digest := sha256.Sum256([]byte(version))
	aggregate := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%x\n", file, digest)))
	manifest, err := json.Marshal(map[string]any{
		"formatVersion": 1, "contentVersion": hex.EncodeToString(aggregate[:]),
		"files": []map[string]string{{"path": file, "sha256": hex.EncodeToString(digest[:])}},
	})
	if err != nil {
		t.Fatal(err)
	}
	writeFixture(t, refs, "references-manifest.json", string(manifest), 0644)
	return app, refs
}

func TestVerifiedActivationAndRollbackKeepsApplicationAndDataPaired(t *testing.T) {
	var lock sync.Mutex
	var running Pair
	decline := false
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lock.Lock()
		defer lock.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok": !(decline && running.BuildID == "two"), "buildId": running.BuildID,
			"referenceVersion": running.ReferenceVersion, "referenceCount": 89, "modelMode": "mock",
		})
	}))
	defer service.Close()
	root := t.TempDir()
	config := Config{Root: root, HealthURL: service.URL, Unit: "fixture", MinCount: 80, Timeout: 175 * time.Millisecond,
		Restart: func(_ context.Context, unit string) error {
			if unit != "fixture" {
				t.Errorf("unexpected unit %q", unit)
			}
			pair, err := readPair(filepath.Join(root, "current"))
			lock.Lock()
			running = pair
			lock.Unlock()
			return err
		},
	}
	app, data := releaseInputs(t, "one", "dataset-one")
	first, err := Stage(config, app, data)
	if err != nil {
		t.Fatal(err)
	}
	app, data = releaseInputs(t, "two", "dataset-two")
	second, err := Stage(config, app, data)
	if err != nil {
		t.Fatal(err)
	}
	if first.ReferenceVersion == second.ReferenceVersion {
		t.Fatal("different content must have different release identities")
	}
	ctx := context.Background()
	assertLink := func(name string, pair Pair) {
		t.Helper()
		got, err := currentLink(root, name)
		if err != nil || got != filepath.Join("releases", ID(pair)) {
			t.Fatalf("%s points to %s: %v", name, got, err)
		}
	}
	if err := Activate(ctx, config, ID(first)); err != nil {
		t.Fatal(err)
	}
	lock.Lock()
	decline = true
	lock.Unlock()
	if err := Activate(ctx, config, ID(second)); err == nil {
		t.Fatal("expected an unhealthy activation to fail")
	}
	assertLink("current", first)
	lock.Lock()
	decline = false
	lock.Unlock()
	if err := Activate(ctx, config, ID(second)); err != nil {
		t.Fatal(err)
	}
	assertLink("current", second)
	assertLink("previous", first)
	if err := Rollback(ctx, config); err != nil {
		t.Fatal(err)
	}
	assertLink("current", first)
	assertLink("previous", second)
}

func TestStageRejectsModifiedReferencePack(t *testing.T) {
	app, data := releaseInputs(t, "one", "known data")
	writeFixture(t, data, "content/config/projects.json", "modified", 0644)
	root := t.TempDir()
	if _, err := Stage(Config{Root: root}, app, data); err == nil {
		t.Fatal("unverified pack was staged")
	}
	if entries, err := os.ReadDir(filepath.Join(root, "releases")); err != nil || len(entries) != 0 {
		t.Fatalf("failed staging left an installable release: %v, %v", entries, err)
	}
}

func TestFailedFirstReleaseStopsTheCandidate(t *testing.T) {
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer service.Close()
	app, data := releaseInputs(t, "first", "dataset")
	config := Config{
		Root: t.TempDir(), HealthURL: service.URL, Timeout: 30 * time.Millisecond,
		Restart: func(context.Context, string) error { return nil },
	}
	stopped := false
	config.Stop = func(context.Context, string) error { stopped = true; return nil }
	pair, err := Stage(config, app, data)
	if err != nil {
		t.Fatal(err)
	}
	if err := Activate(context.Background(), config, ID(pair)); err == nil || !stopped {
		t.Fatalf("expected the initial unhealthy process to be stopped, got %v and stopped=%t", err, stopped)
	}
	if current, err := currentLink(config.Root, "current"); err != nil || current != "" {
		t.Fatalf("failed initial deployment kept %q: %v", current, err)
	}
}
