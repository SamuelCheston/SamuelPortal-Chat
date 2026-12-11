package portal

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestResearchSnapshotRequiresDiscoveredAndReadEvidence(t *testing.T) {
	var steps atomic.Int64
	var selected = []reference{
		{ID: "evidence", DocumentID: "fixture-a", Title: "Chat deployment",
			Content: "The deployment process stages the validated binary and checks the version before enabling traffic."},
		{ID: "unread", DocumentID: "fixture-b", Title: "Secret placeholder",
			Content: "The other document contains additional discussion about unrelated options and has not been inspected."},
	}
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request modelRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil ||
			r.Header.Get("Authorization") != "Bearer research-only" || request.Model != "research-fixture" {
			t.Errorf("unexpected research request: %v", err)
		}
		step := steps.Add(1)
		calls := []toolCall{
			{ID: "search", Type: "function", Function: toolFunction{"searchReferences", `{"query":"deployment validated binary"}`}},
			{ID: "read", Type: "function", Function: toolFunction{"readReference", `{"chunkId":"evidence","relatedChunkIds":["unread"]}`}},
			{ID: "select", Type: "function", Function: toolFunction{"selectReferences", `{"references":[{"chunkId":"unread"},{"chunkId":"evidence"},{"chunkId":"invented"}]}`}},
		}
		if step > int64(len(calls)) {
			t.Error("cached replay unexpectedly invoked the model")
			w.WriteHeader(500)
			return
		}
		if step == 3 && !strings.Contains(request.Messages[len(request.Messages)-1].Content, "UNDISCOVERED_REFERENCE") {
			t.Error("research tool read an undiscovered reference")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": modelMessage{Role: "assistant", ToolCalls: []toolCall{calls[step-1]}}}},
		})
	}))
	defer model.Close()
	config := fixtureConfig(t)
	config.Mock = false
	config.Research = target{BaseURL: model.URL, APIKey: "research-only", Model: "research-fixture"}
	service := fixtureServer(t, config)
	const question = "How is the deployment validated?"
	for i := range selected {
		selected[i].Tokens = tokenize(selected[i].Title + " " + selected[i].Content)
	}
	first, source, invoked := service.selectResearch(context.Background(), question, nil, selected, nil, "weak")
	if !invoked || source != "model" || !first.ChainComplete || !slices.Equal(first.IDs, []string{"evidence"}) {
		t.Fatalf("unexpected model selection %+v, %s, %t", first, source, invoked)
	}
	second, source, invoked := service.selectResearch(context.Background(), question, nil, selected, nil, "weak")
	if invoked || source != "cache" || !slices.Equal(second.IDs, first.IDs) || steps.Load() != 3 {
		t.Fatalf("unexpected replay %+v, %s, %t", second, source, invoked)
	}
}

func TestSiteAndExternalEvidenceBoundaries(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	corpus, err := loadCorpus(service.config.Root)
	if err != nil {
		t.Fatal(err)
	}
	focused := focusedReference("What does /api/health report?", corpus.chunks)
	if focused.DocumentID != "portal" || focused.Locator != "Health endpoint response" {
		t.Fatalf("focus mismatch: %+v", focused)
	}
	if mapped, rules := mapQuery("HRPAuth 的后端技术栈是什么", service.projects); !strings.Contains(mapped, "Armorial-Core") || !slices.Contains(rules, "project-alias:HRPAuth") {
		t.Fatalf("alias mapping mismatch: %s %v", mapped, rules)
	}
	external := externalEntity("Open WebUI 的工具 schema 在哪里定义？", nil, corpus.chunks)
	if external != "open webui" {
		t.Fatalf("external product was not detected: %q", external)
	}
	chunks := []reference{
		{ID: "external", URL: "https://github.com/open-webui/docs/blob/main/docs/features/tool.md"},
		{ID: "portal", URL: "https://github.com/example/unrelated-webui"},
	}
	if scoped := scopeExternal(chunks, external); len(scoped) != 1 || scoped[0].ID != "external" {
		t.Fatalf("incorrect external scope: %#v", scoped)
	}
}

func TestSnapshotsWithProvidedEvidence(t *testing.T) {
	config := fixtureConfig(t)
	const request = `{"id":"public-example","question":"Where are records stored?","locale":"en","evidence":[{"id":"example","documentId":"public","title":"Privacy","locator":"Local records","content":"The portal stores these records in the browser."}]}`
	var output strings.Builder
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := Snapshots(ctx, config, strings.NewReader(request), &output, true); err != nil {
		t.Fatal(err)
	}
	var snapshot snapshot
	if err := json.Unmarshal([]byte(output.String()), &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot.Version != 1 || snapshot.Result.Routing.Source != "provided" ||
		!strings.Contains(snapshot.Result.Messages[len(snapshot.Result.Messages)-1].Content, "stores these records in the browser") {
		t.Fatalf("snapshot does not use supplied evidence: %s", output.String())
	}
}

func TestNamedProjectDetailsSurviveNonEnglishQuestionVocabulary(t *testing.T) {
	chunks := createReferences("project-further", "## SamuelClient-releaser\n\nThe Worker reads the stable manifest and platform artifacts from R2.", nil)
	question := "Comment SamuelClient-releaser publie-t-il les mises à jour signées ?"
	got := retrieve(question, chunks, projectsConfig{})
	if len(got) == 0 || got[0].Locator != "SamuelClient-releaser" {
		t.Fatalf("catalog project evidence was dropped: %#v", got)
	}
}
