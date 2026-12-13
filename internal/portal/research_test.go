package portal

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type researchTransport func(*http.Request) (*http.Response, error)

func (f researchTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

func TestExternalPromptFootprintUsesRelevantOfficialPassages(t *testing.T) {
	config := fixtureConfig(t)
	config.Mock = false
	service := fixtureServer(t, config)
	sourceText := map[string]string{
		"features/tools/built-in-tools.md":    "Every request from the chat interface carries the definitions of all enabled built-in tools.",
		"features/tools/index.mdx":            "With many tools enabled, their definitions can fill the request. Tool Search is off by default.",
		"troubleshooting/slow-or-cut-off.mdx": "Every message sends the whole conversation including full chat history.\n\nOpen WebUI's built-in fix summarizes history. Context Compaction is off by default.",
		"features/models/prompt-caching.mdx":  "Preload files retrieves file and knowledge chunks and injects them with the RAG template.",
		"features/models/model-settings.mdx":  "Open WebUI makes small model calls in the background for chat titles, tags, follow-ups and query rewriting.",
	}
	var calls atomic.Int32
	service.client.Transport = researchTransport(func(request *http.Request) (*http.Response, error) {
		calls.Add(1)
		if request.URL.Host == "raw.githubusercontent.com" && strings.HasSuffix(request.URL.Path, "/features/tools/built-in-tools.md") {
			if request.Header.Get("Authorization") != "" || request.URL.RawQuery != "" {
				t.Errorf("unexpected authorization or query on pinned raw request")
			}
			return &http.Response{
				StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"text/plain"}},
				Body: io.NopCloser(strings.NewReader(sourceText["features/tools/built-in-tools.md"])),
			}, nil
		}
		file, ok := strings.CutPrefix(request.URL.Path, "/repos/open-webui/docs/contents/docs/")
		body := sourceText[file]
		if !ok || body == "" || request.URL.Host != "api.github.com" || request.URL.Query().Get("ref") == "" {
			t.Errorf("unexpected outbound request: %s", request.URL)
			return &http.Response{StatusCode: http.StatusNotFound, Body: http.NoBody}, nil
		}
		if file == "features/tools/built-in-tools.md" {
			return &http.Response{StatusCode: http.StatusForbidden, Body: http.NoBody}, nil
		}
		data, err := json.Marshal(githubFile{
			HTMLURL:  "https://github.com/open-webui/docs/blob/pinned/docs/" + file,
			Encoding: "base64", Encoded: base64.StdEncoding.EncodeToString([]byte(
				strings.Repeat("Unrelated introductory text. ", 300) + "\n\n## Relevant docs\n\n" + body)),
		})
		if err != nil {
			return nil, err
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(string(data)))}, nil
	})
	question := "Open WebUI 的系统提示为什么重？"
	local := []reference{{ID: "local-text", Content: "Unrelated local system prompts", DocumentID: "portal"}}
	selected, _ := service.researchReferences(t.Context(), question, queryRouting{Query: question, Source: "fallback"}, local, nil, nil, false)
	if len(selected) != 6 || calls.Load() != int32(len(sourceText)+1) {
		t.Fatalf("selected %d passages through %d calls", len(selected), calls.Load())
	}
	prompt := referenceContext(selected, question)
	for _, cue := range []string{"all enabled built-in tools", "off by default", "full chat history", "RAG template", "chat titles"} {
		if !strings.Contains(prompt, cue) {
			t.Errorf("prompt lacked %q", cue)
		}
	}
	if strings.Contains(prompt, "Unrelated") {
		t.Fatalf("unrelated evidence leaked into the prompt: %s", prompt)
	}
}

func TestResearchSelectsComparisonSubjectsAndNumberedMilestonesInGo(t *testing.T) {
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Error("research or translation made a model request")
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer model.Close()
	config := fixtureConfig(t)
	config.Mock, config.ChunkTranslation = false, true
	config.Research = target{BaseURL: model.URL, APIKey: "research-fixture", Model: "research-fixture"}
	service := fixtureServer(t, config)
	service.projects.Projects = append(service.projects.Projects, project{
		Name: "Scribe", pattern: namePattern([]string{"Scribe"}, "a-z0-9_-"),
	})
	candidates := []reference{
		{ID: "armorial", DocumentID: "generated-armorial-core.roadmap", Content: "The migration roadmap for Armorial-Core includes account configuration and compatibility milestones."},
		{ID: "m0", DocumentID: "generated-scribe.roadmap", Locator: "M0", Content: "Plan M0 implements the initial migration proof of concept and context for the roadmap."},
		{ID: "m1", DocumentID: "generated-scribe.roadmap", Locator: "M1", Content: "Milestone M1 verifies migration forwarding and exposes the feature to operators."},
		{ID: "m2", DocumentID: "generated-scribe.roadmap", Locator: "M2", Content: "Milestone M2 defines how permanent account bindings are recorded after migration."},
		{ID: "noise", DocumentID: "unrelated", Content: "An unrelated document with general notes and a sufficiently long paragraph.", Keywords: "migration roadmap M0 M1 M2"},
	}
	const question = "Armorial-Core 和 Scribe 的迁移路线图有什么区别？列出 M0–M2"
	selected, usage := service.researchReferences(context.Background(), question, service.resolveQuery(question), nil, nil, &candidates, false)
	want := []string{"armorial", "m0", "m1", "m2"}
	if usage.ModelInvoked || usage.Source != "rules" || len(selected) != len(want) {
		t.Fatalf("wrong selector or selected count: %v, %+v", selected, usage)
	}
	for _, item := range selected {
		if !slices.Contains(want, item.ID) {
			t.Fatalf("irrelevant passage selected: %s", item.ID)
		}
	}
	cached := translationRecord{Version: 1, Hash: contentHash(candidates[0].Content), Translation: "已预热的译文。"}
	if err := writeJSONFile(filepath.Join(translationDirectory(service.config.CacheRoot), cached.Hash+".json"), cached); err != nil {
		t.Fatal(err)
	}
	translated := service.budgetReferences(candidates, true)
	if translated[0].Content != cached.Translation || translated[1].Content != candidates[1].Content ||
		service.translations.Hits != 1 || service.translations.Misses != len(candidates)-1 {
		t.Fatalf("unexpected result or translation stats: %v, %+v", translated, service.translations)
	}
}

func TestSiteAndExternalEvidenceBoundaries(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	corpus, err := loadCorpus(service.config.Root)
	if err != nil {
		t.Fatal(err)
	}
	for _, question := range []string{
		"What does /api/health report?",
		"Which fallback does SamuelPortal's health endpoint use when BUILD_ID is empty?",
		"SamuelPortal 的健康接口在什么情况下返回 HTTP 500？",
	} {
		prepared := service.prepare(t.Context(), corpus, nil, question, "en", "", preparationOptions{offline: true})
		if prepared.Routing.Source != "focused" || len(prepared.References) != 2 ||
			!strings.Contains(prepared.Messages[len(prepared.Messages)-1].Content, "buildId: null") {
			t.Errorf("%q: focus mismatch: %+v, references: %+v", question, prepared.Routing, prepared.References)
		}
	}
	for _, question := range []string{
		"When does Cupbearer's health endpoint fail?",
		"Vicar 的健康接口会返回 HTTP 500 吗？",
		"What is SamuelPortal's extension API?",
	} {
		if focused := focusedReferences(question, corpus.chunks); len(focused) > 0 {
			t.Errorf("%q: unexpected focus: %+v", question, focused)
		}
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

func TestNamedStackUsesCatalogWhenManifestIsMissing(t *testing.T) {
	projects := projectsConfig{Projects: []project{
		{Name: "SamuelWiki", pattern: namePattern([]string{"SamuelWiki"}, "a-z0-9")},
	}}
	chunks := []reference{
		{ID: "wiki", DocumentID: "projects", Locator: "SamuelWiki (knowledge base)", Content: "- Stack: VitePress."},
		{ID: "unrelated", DocumentID: "projects", Locator: "OtherWiki", Content: "- Stack: Docusaurus."},
	}
	question := "What is SamuelWiki built with, and how often do you guarantee it will be updated?"
	got := retrieve(question, chunks, projects)
	if len(got) != 1 || got[0].ID != "wiki" {
		t.Fatalf("expected the named project's catalog stack, got %#v", got)
	}
}

func TestExpandedLookupPreservesOriginalResultsAndProjectScope(t *testing.T) {
	projects := fixtureServer(t, fixtureConfig(t)).projects
	question := normalizeSearchText("ＨＲＰＡｕｔｈ 的双因素认证和令牌预算是什么？")
	lookup, matched := mapQuery(question, projects)
	for _, rule := range []string{"project-alias:HRPAuth", "second-factor", "context-window"} {
		if !slices.Contains(matched, rule) {
			t.Fatalf("missing rule %q for %q: %v", rule, lookup, matched)
		}
	}
	if _, rules := mapQuery("HRPAuth-Spigot 的认证", projects); slices.Contains(rules, "project-alias:HRPAuth") {
		t.Fatalf("incorrect alias match inside another project name: %v", rules)
	}
	projects.Projects = append(projects.Projects, project{
		Name: "Armorial-WebUI", pattern: namePattern([]string{"Armorial-WebUI"}, "a-z0-9_-"),
	})
	if _, rules := mapQuery("Armorial-WebUI 有哪些工具和服务？", projects); slices.Contains(rules, "webui") || slices.Contains(rules, "tooling") {
		t.Fatalf("project names and generic nouns inflated the query: %v", rules)
	}
	chunks := []reference{
		{ID: "same", DocumentID: "generated-armorial-core.docs", Content: "The second factor is verified before issuing authentication tokens for the session."},
		{ID: "unrelated", DocumentID: "generated-other.docs", Content: "Second factor authentication. Second factor authentication. Second factor authentication."},
		{ID: "original", DocumentID: "history", Content: "The original question matched a known migration timeline and its historical context."},
	}
	got := supplementReferences(question, lookup, chunks[2:], chunks, projects.named(question))
	if len(got) != 2 || got[0].ID != "original" || got[1].ID != "same" {
		t.Fatalf("incorrect supplemental evidence: %#v", got)
	}
}

func TestExpandedVocabularyClaimsSpecificPhrasesAndKeepsLongestProjectMention(t *testing.T) {
	projects := fixtureServer(t, fixtureConfig(t)).projects
	projects.Projects = append(projects.Projects, project{
		Name: "HRPAuth-Velocity", Aliases: []string{"HRPAuth Velocity"},
		pattern: namePattern([]string{"HRPAuth-Velocity", "HRPAuth Velocity"}, "a-z0-9_-"),
		aliases: []*regexp.Regexp{namePattern([]string{"HRPAuth Velocity"}, "a-z0-9_-")},
	})
	const question = "ＨＲＰＡｕｔｈ Velocity 的客戶端憑據與會話續期怎麼做？"
	_, matched := mapQuery(question, projects)
	if !slices.Equal(matched, []string{"project-alias:HRPAuth Velocity", "oauth-client-credentials", "session-renewal"}) {
		t.Fatalf("unexpected mapping for overlapping names and terms: %v", matched)
	}
	if len(projects.named("HRPAuth Velocity vs HRPAuth")) != 2 {
		t.Fatal("a separately mentioned project disappeared")
	}
	if got := queryTokens("續期令牌"); !slices.Equal(got, queryTokens("续期令牌")) {
		t.Fatalf("source tokens did not normalize: %v", got)
	}
}

func TestAnswerEvidenceBudgetCountsEscapingAndDeduplicates(t *testing.T) {
	body := strings.Repeat("Known <reference> & evidence. ", 40)
	var chunks []reference
	for i, id := range []string{"first", "duplicate", "second", "third", "fourth", "fifth", "sixth"} {
		content := body
		if i > 1 {
			content = strings.Repeat(id+" 数据 & 条目。", 360)
		}
		chunks = append(chunks, reference{ID: id, DocumentID: "doc-" + id, Title: "Source " + id, Content: content})
	}
	selected, stats := fitReferences(chunks)
	if len(selected) < 2 || selected[0].ID != "first" || selected[1].ID != "second" || stats.DroppedChars == 0 {
		t.Fatalf("incorrect evidence order or duplicate accounting: %+v", stats)
	}
	context := strings.SplitN(referenceContext(selected, "Question"), "\n</reference_set>", 2)[0]
	context = strings.TrimPrefix(context, "<reference_set>\n")
	if utf16Length(context) > maxReferenceContextChars || estimateTokens(context) > maxReferenceContextTokens {
		t.Fatalf("evidence budget exceeded: %d UTF-16 units, %d estimated tokens", utf16Length(context), estimateTokens(context))
	}
}

func TestRoutineResearchUsesGoRankingWithConfiguredModel(t *testing.T) {
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Error("research model was called for a routine question")
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer model.Close()
	config := fixtureConfig(t)
	config.Mock = false
	config.Research = target{BaseURL: model.URL, APIKey: "research-fixture", Model: "research-fixture"}
	service := fixtureServer(t, config)
	const question = "Armorial-Core device code authorization?"
	candidates := []reference{
		{ID: "evidence", DocumentID: "generated-armorial-core.docs", Content: "Armorial Core validates the device code before returning the requested authorization to a client."},
		{ID: "context", DocumentID: "generated-armorial-core.docs", Content: "The authorization endpoint tracks how long a device code remains valid and how often the device can poll."},
		{ID: "noise", DocumentID: "generated-armorial-core.docs", Content: "The contributors page lists repository maintainers and links to governance notes.", Keywords: question},
	}
	selected, usage := service.researchReferences(context.Background(), question, queryRouting{Query: question, Source: "fallback"}, nil, nil, &candidates, false)
	if usage.ModelInvoked || usage.Source != "rules" || len(selected) != 2 {
		t.Fatalf("unexpected research result: %v, %+v", selected, usage)
	}
}

func TestNumberedMilestonesReachTheAnswerBudget(t *testing.T) {
	const question = "Scribe 的 roadmap 里 M0–M7 各自做到哪一步？"
	const address = "https://github.com/CoreMatch/Scribe/blob/main/docs/roadmap.md"
	if documentationPriority(question, address) <= documentationPriority(question, "https://github.com/CoreMatch/Scribe/blob/main/README.md") {
		t.Fatal("the requested roadmap must outrank the project overview")
	}
	var candidates []reference
	for i, marker := range rangeTerms(question) {
		clutter := reference{
			ID: marker + "-summary", DocumentID: "generated-scribe.partial", Locator: "General summary",
			Content: strings.Repeat("Roadmap milestones M0 M1 M2 M3 M4 M5 M6 M7 are roadmap stages. ", 12),
		}
		section := reference{
			ID: marker, DocumentID: "web-scribe-roadmap", Locator: strings.ToUpper(marker) + "：阶段说明",
			URL: address, Content: strings.Repeat("## "+strings.ToUpper(marker)+"\nThis section gives the concrete deliverable and acceptance requirement.\n", i+10),
		}
		candidates = append(candidates, clutter, section)
	}
	selected := selectResearchEvidence(question, question, nil, candidates, nil)
	fitted, _ := fitReferences(leadResearchEvidence(question, selected))
	if got := len(fitted); got != 8 {
		t.Fatalf("got %d budgeted sections, want all eight milestone headings", got)
	}
	for i, marker := range rangeTerms(question) {
		if fitted[i].ID != marker || !strings.Contains(fitted[i].Content, "concrete deliverable") {
			t.Errorf("milestone %s: got id %s, content %q", marker, fitted[i].ID, fitted[i].Content)
		}
	}
}
