package portal

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

func TestFrontendToolkitPrefersNamedManifestOverOtherProject(t *testing.T) {
	config := fixtureConfig(t)
	config.Mock = false
	s := fixtureServer(t, config)
	s.projects.Projects = append(s.projects.Projects, project{Name: "Silo40", pattern: namePattern([]string{"Silo40"}, "a-z0-9_-")})
	candidates := []reference{
		{ID: "other", DocumentID: "generated-martialartschool.stack", Locator: "frontend/package.json",
			Content: "Dependencies (from frontend/package.json): another project's UI library and development runtime."},
		{ID: "overview", DocumentID: "generated-silo40.docs", Locator: "Architecture",
			Content: "Silo40's frontend UI Toolkit uses a Wails host and a React frontend for the main game interface."},
		{ID: "manifest", DocumentID: "generated-silo40.stack", Locator: "frontend/package.json",
			Content: "Frontend dependencies (from frontend/package.json): @chakra-ui/react alongside the app's other dependencies."},
	}
	question := "What front-end UI toolkit does Silo40 actually use? Do not attribute MartialArtSchool's stack to Silo40."
	selected, _ := s.researchReferences(context.Background(), question, s.resolveQuery(question), nil, nil, &candidates, true)
	if len(selected) == 0 || selected[0].ID != "manifest" {
		t.Fatalf("missing primary UI dependency evidence: %+v", selected)
	}
}

func TestModelResearchOnlyOffersSelectionOnFifthStep(t *testing.T) {
	var calls atomic.Int64
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request modelRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		step := calls.Add(1)
		name, arguments := "searchReferences", `{"query":"archive"}`
		if step == 2 {
			name, arguments = "readReference", `{"chunkId":"fixture"}`
		}
		if step == 5 {
			want, _ := json.Marshal(forceTool("selectReferences"))
			got, _ := json.Marshal(request.ToolChoice)
			if len(request.Tools) != 1 || string(got) != string(want) {
				t.Errorf("unexpected last-step tool choice: %+v", request)
			}
			name, arguments = "selectReferences", `{"references":[{"chunkId":"fixture"}]}`
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": modelMessage{Role: "assistant", ToolCalls: []toolCall{
				{ID: fmt.Sprintf("tool-%d", step), Type: "function", Function: toolFunction{name, arguments}},
			}}}},
		})
	}))
	defer model.Close()
	config := fixtureConfig(t)
	config.Research = target{BaseURL: model.URL, Model: "research-fixture"}
	candidate := reference{ID: "fixture", Title: "Archive", Content: "The archive is inspected on the second step."}
	candidate.index()
	s := fixtureServer(t, config)
	ids, err := s.runResearch(context.Background(), "Where is the archive?", nil, []reference{candidate}, nil, "weak")
	if err != nil || calls.Load() != 5 || !slices.Equal(ids, []string{"fixture"}) {
		t.Fatalf("wrong selection after %d steps: %v, %v", calls.Load(), ids, err)
	}
}

func TestModelResearchSnapshotsAndRuleFallback(t *testing.T) {
	const question = "How does deployment validate the service binary?"
	candidates := []reference{
		{ID: "verified", DocumentID: "release-guide", Title: "Deployment validation",
			Content: "The deployment process stages the validated binary and checks its version before enabling traffic."},
		{ID: "unread", DocumentID: "wan-guide", Title: "Deployment context",
			Content: "Deployment should occur during a maintenance window to avoid interrupting active requests."},
		{ID: "large-fixture", DocumentID: "other-guide", Title: "Unrelated notes",
			Content: strings.Repeat("Explanation of the unrelated background fixture. ", 900)},
	}
	var calls atomic.Int64
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request modelRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil ||
			r.Header.Get("Authorization") != "Bearer independent-research-only" ||
			request.Model != "research-fixture" || request.Stream {
			t.Errorf("unexpected research request: %+v, %v", request, err)
		}
		step := calls.Add(1)
		var call toolCall
		switch step {
		case 1:
			if len(request.Tools) != 1 || !strings.Contains(request.Messages[1].Content, question) {
				t.Errorf("initial research step must offer only search: %+v", request)
			}
			call = toolCall{ID: "search", Type: "function", Function: toolFunction{"searchReferences", `{"query":"deployment","limit":2}`}}
		case 2:
			call = toolCall{ID: "read", Type: "function", Function: toolFunction{"readReference", `{"chunkId":"verified","relatedChunkIds":["invented"]}`}}
		case 3:
			last := request.Messages[len(request.Messages)-1].Content
			if !strings.Contains(last, "stages the validated binary") || !strings.Contains(last, "UNDISCOVERED_REFERENCE") {
				t.Errorf("read result did not enforce discovery: %s", last)
			}
			call = toolCall{ID: "select", Type: "function", Function: toolFunction{"selectReferences", `{"references":[{"chunkId":"unread"},{"chunkId":"invented"},{"chunkId":"verified"}]}`}}
		default:
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": modelMessage{Role: "assistant", ToolCalls: []toolCall{call}}}},
		})
	}))
	defer model.Close()
	config := fixtureConfig(t)
	config.Mock = false
	config.ChunkTranslation = false
	config.Research = target{BaseURL: model.URL, APIKey: "independent-research-only", Model: "research-fixture"}
	snapshotInput := snapshotInput{ID: "research", Question: question, Locale: "en", Candidates: &candidates}
	raw, err := json.Marshal(snapshotInput)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) <= maxBodyBytes {
		t.Fatal("fixture must exceed the ordinary chat request size")
	}
	run := func() preparedRequest {
		t.Helper()
		var output strings.Builder
		if err := Snapshots(context.Background(), config, strings.NewReader(string(raw)), &output, true); err != nil {
			t.Fatal(err)
		}
		var result snapshot
		if err := json.Unmarshal([]byte(output.String()), &result); err != nil {
			t.Fatal(err)
		}
		if result.Result.Research == nil {
			t.Fatal("missing research metadata")
		}
		return result.Result
	}
	baseline := run()
	if baseline.Research.ModelInvoked || baseline.Research.Source != "rules" || calls.Load() != 0 {
		t.Fatalf("configured research target activated the default: %+v", baseline.Research)
	}
	config.ResearchAgent = true
	optedIn := run()
	if calls.Load() != 3 || optedIn.Research.Source != "model" || !optedIn.Research.ModelInvoked ||
		optedIn.Research.ToolChainCompleted == nil || !*optedIn.Research.ToolChainCompleted {
		t.Fatalf("unexpected model research: %+v after %d calls", optedIn.Research, calls.Load())
	}
	for _, row := range optedIn.References {
		if row.ID == "unread" || row.ID == "invented" || row.ID == "large-fixture" {
			t.Fatalf("uninspected candidate was included: %s", row.ID)
		}
	}
	if !slices.ContainsFunc(optedIn.References, func(row reference) bool { return row.ID == "verified" }) {
		t.Fatal("inspected target candidate was missing")
	}
	fallback := run()
	if calls.Load() != 4 || !fallback.Research.ModelInvoked || fallback.Research.Source != "rules" ||
		fallback.Research.FallbackReason == nil || *fallback.Research.FallbackReason != "model-error" {
		t.Fatalf("missing model failure fallback: %+v", fallback.Research)
	}
	if !slices.EqualFunc(fallback.References, baseline.References, func(a, b reference) bool { return a.ID == b.ID }) {
		t.Fatal("fallback evidence differs from default rules")
	}
	config.Research.BaseURL = "https://research.example.test/v1"
	offline := run()
	if offline.Research.ModelInvoked || offline.Research.Source != "rules" {
		t.Fatalf("local replay tried a non-loopback model: %+v", offline.Research)
	}
}
