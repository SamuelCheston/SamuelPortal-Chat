package portal

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func indexFixture() (corpus, reference, reference) {
	zh := reference{ID: "generated-vicar.readme-1", DocumentID: "generated-vicar.readme", Title: "Vicar 概览", Locator: "概览",
		Content: "这个项目提供身份认证。", URL: "https://github.com/CoreMatch/Vicar", Status: "needs-translation", Keywords: "身份认证"}
	zh.index()
	en := reference{ID: "portal-1", DocumentID: "portal", Title: "Portal", Locator: "Health",
		Content: "The health endpoint reports the reference version."}
	en.index()
	return corpus{chunks: []reference{zh, en}, count: 2}, zh, en
}

func publishIndex(t *testing.T, service *server, entries ...translationIndexEntry) {
	t.Helper()
	index := translationIndex{Version: translationIndexVersion, EngineVersion: "mock-engine-1", Glossary: service.translationGlossary,
		ReferenceVersion: service.config.ReferenceVersion, CreatedAt: time.Now().UnixMilli(), Entries: entries}
	if err := writeJSONFile(translationIndexPath(service.config.CacheRoot), index); err != nil {
		t.Fatal(err)
	}
}

func TestEnglishCorpusAppliesMatchingEntries(t *testing.T) {
	mock := newMockTranslationServer(t, okTranslation)
	service := translationService(t, mock)
	base, zh, en := indexFixture()
	publishIndex(t, service,
		translationIndexEntry{ID: zh.ID, OriginalHash: contentHash(zh.Content), Title: "Vicar overview",
			Keywords: "identity authentication", Content: "This project provides identity authentication.", Source: "zh"},
		translationIndexEntry{ID: en.ID, OriginalHash: contentHash(en.Content), Content: "stale", Source: "zh"},
	)
	indexed, coverage := service.englishCorpus(base)
	if coverage.Total != 2 || coverage.English != 1 || coverage.Translated != 1 || coverage.Pending != 0 || !coverage.Ready {
		t.Fatalf("unexpected coverage: %+v", coverage)
	}
	chunk := indexed.chunks[0]
	if chunk.Content != "This project provides identity authentication." || chunk.Title != "Vicar overview" {
		t.Fatalf("entry was not applied: %+v", chunk)
	}
	// 原始 ID、定位、URL、来源标记和内容哈希保持不变。
	if chunk.ID != zh.ID || chunk.Locator != zh.Locator || chunk.URL != zh.URL || chunk.Status != zh.Status ||
		chunk.OriginalLanguage != "zh" || chunk.ContentLanguage != languageEnglish || chunk.Translation != "machine" ||
		chunk.originalHash != contentHash(zh.Content) {
		t.Fatalf("source fields changed: %+v", chunk)
	}
	if !strings.Contains(chunk.Keywords, "identity authentication") || !strings.Contains(chunk.Keywords, "身份认证") {
		t.Fatalf("keywords and original aliases do not coexist: %q", chunk.Keywords)
	}
	if !slices.Contains(chunk.Tokens, "authentication") || !slices.Contains(chunk.Tokens, "身份") {
		t.Fatalf("index was not rebuilt: %v", chunk.Tokens)
	}
	if indexed.chunks[1].Content != en.Content {
		t.Fatalf("English chunk was overwritten: %+v", indexed.chunks[1])
	}
}

func TestEnglishCorpusRejectsStaleEntries(t *testing.T) {
	mock := newMockTranslationServer(t, okTranslation)
	service := translationService(t, mock)
	base, zh, _ := indexFixture()
	publishIndex(t, service, translationIndexEntry{ID: zh.ID, OriginalHash: contentHash("旧内容"), Content: "stale", Source: "zh"})
	indexed, coverage := service.englishCorpus(base)
	if indexed.chunks[0].Content != zh.Content || coverage.Pending != 1 || coverage.Translated != 0 {
		t.Fatalf("stale entry was applied: %+v %+v", indexed.chunks[0], coverage)
	}

	// 引擎升级后旧索引整体失效，未覆盖的片段仍按原文召回。
	mock.mu.Lock()
	mock.version = "mock-engine-2"
	mock.mu.Unlock()
	publishIndex(t, service, translationIndexEntry{ID: zh.ID, OriginalHash: contentHash(zh.Content), Content: "stale", Source: "zh"})
	indexed, coverage = service.englishCorpus(base)
	if indexed.chunks[0].Content != zh.Content || coverage.Pending != 1 || coverage.EngineVersion != "mock-engine-2" {
		t.Fatalf("index from an older engine was reused: %+v %+v", indexed.chunks[0], coverage)
	}
}

func TestEnglishQueryTranslatesOnlyWhenNeeded(t *testing.T) {
	mock := newMockTranslationServer(t, okTranslation)
	service := translationService(t, mock)
	if got := service.englishQuery(t.Context(), "Vicar 的官网在哪"); got != "EN<Vicar 的官网在哪>" {
		t.Fatalf("query was not translated: %q", got)
	}
	if got := service.englishQuery(t.Context(), "Where is the website"); got != "Where is the website" {
		t.Fatalf("English query was translated: %q", got)
	}
	if len(mock.translateRequests()) != 1 {
		t.Fatalf("unexpected translation requests: %d", len(mock.translateRequests()))
	}
}

func TestSnapshotCandidatesKeepPendingTranslationChunks(t *testing.T) {
	chunk := reference{ID: "generated-vicar.readme-1", DocumentID: "generated-vicar.readme", Title: "Vicar", Locator: "Overview",
		Status:  "needs-translation",
		Content: "Vicar authenticates players through the Armorial identity chain and stores skins in the gallery."}
	chunk.index()
	candidates := snapshotCandidates("Vicar authentication skins", []reference{chunk}, nil)
	if len(candidates) != 1 || candidates[0].ID != chunk.ID {
		t.Fatalf("pending translation chunk was skipped: %+v", candidates)
	}
}

func TestPrewarmPublishesEnglishIndex(t *testing.T) {
	mock := newMockTranslationServer(t, func(item translationWireItem) translationResult {
		if strings.Contains(item.Text, "失败") {
			return translationResult{ID: item.ID, Status: translationStatusFailed, Target: item.Target, Failure: "timeout", Version: "mock-engine-1"}
		}
		return okTranslation(item)
	})
	config := fixtureConfig(t)
	config.Mock = false
	config.SharedTranslation = true
	config.ChunkTranslation = true
	config.TranslationSocket = mock.socket
	config.CacheRoot = filepath.Join(config.Root, ".cache")
	directory := filepath.Join(config.Root, "content", "references", "generated")
	if err := os.MkdirAll(directory, 0o755); err != nil {
		t.Fatal(err)
	}
	document := "---\ntitle: Vicar 概览\nsummary: 身份认证\nstatus: needs-translation\n---\n\n这个项目提供身份认证。\n\n这段翻译会失败。\n"
	if err := os.WriteFile(filepath.Join(directory, "vicar.readme.md"), []byte(document), 0o644); err != nil {
		t.Fatal(err)
	}

	var output bytes.Buffer
	err := Prewarm(t.Context(), config, 10, &output)
	if err == nil || !strings.Contains(err.Error(), "1 translations failed") {
		t.Fatalf("failed chunk was not reported: %v", err)
	}
	var stats struct {
		Discovered, Ready, Attempted, Failed, Pending, Fallback int
		EngineVersion                                           string
	}
	if err := json.Unmarshal(output.Bytes(), &stats); err != nil {
		t.Fatal(err)
	}
	if stats.Discovered != 2 || stats.Ready != 1 || stats.Attempted != 2 || stats.Failed != 1 || stats.Pending != 0 || stats.Fallback != 1 {
		t.Fatalf("unexpected prewarm stats: %+v", stats)
	}
	if stats.EngineVersion != "mock-engine-1" {
		t.Fatalf("unexpected engine version: %+v", stats)
	}

	index := readTranslationIndex(config.CacheRoot)
	if index.Version != translationIndexVersion || index.EngineVersion != "mock-engine-1" || len(index.Entries) != 1 {
		t.Fatalf("unexpected published index: %+v", index)
	}
	entry := index.Entries[0]
	if entry.Content != "EN<这个项目提供身份认证。>" || entry.Title != "EN<Vicar 概览>" || entry.Keywords != "EN<身份认证>" || entry.Source != "zh" {
		t.Fatalf("unexpected entry: %+v", entry)
	}

	// 第二次预热复用已发布的条目，不再请求模型。
	before := len(mock.translateRequests())
	output.Reset()
	if err := Prewarm(t.Context(), config, 10, &output); err == nil {
		t.Fatal("failed chunk was not reported again")
	}
	if got := len(mock.translateRequests()); got != before+1 {
		t.Fatalf("cached entry was translated again: %d requests", got-before)
	}
}
