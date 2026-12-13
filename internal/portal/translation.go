package portal

import (
	"cmp"
	"context"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// 新缓存键包含完整源文本哈希、源语、目标语、引擎版本（模型与分词器版本、量化与
// 解码配置、分段与保护规则版本）和术语表版本。旧版 chunk-translations 的 v1 记录
// 不参与新索引。
const translationCacheVersion = 2

const referenceTranslationBudget = 12 * time.Second

type translationCacheRecord struct {
	Version       int    `json:"version"`
	Key           string `json:"key"`
	EngineVersion string `json:"engineVersion"`
	Glossary      string `json:"glossary"`
	Source        string `json:"source"`
	Target        string `json:"target"`
	StoredAt      int64  `json:"storedAt"`
	Translation   string `json:"translation"`
}

type translationHealth struct {
	Hits     int            `json:"hits"`
	Misses   int            `json:"misses"`
	Writes   int            `json:"writes"`
	Failures int            `json:"failures"`
	Enabled  bool           `json:"enabled"`
	InFlight int            `json:"inFlight"`
	Prewarm  map[string]any `json:"prewarm"`
}

func translationCacheDirectory(root string) string {
	return filepath.Join(root, "chunk-translations-v2")
}

func translationCacheKey(engineVersion, glossary, source, target, text string) string {
	return contentHash(strings.Join([]string{engineVersion, glossary, source, target, text}, "\x00"))
}

func (s *server) readTranslation(key, engineVersion, glossary, target string) string {
	var record translationCacheRecord
	if !readJSONFile(filepath.Join(translationCacheDirectory(s.config.CacheRoot), key+".json"), 1<<20, &record) {
		return ""
	}
	if record.Version != translationCacheVersion || record.Key != key || record.EngineVersion != engineVersion ||
		record.Glossary != glossary || record.Target != target || record.Translation == "" {
		return ""
	}
	return record.Translation
}

func (s *server) writeTranslation(key, engineVersion, glossary, source, target, translation string) error {
	directory := translationCacheDirectory(s.config.CacheRoot)
	record := translationCacheRecord{
		Version: translationCacheVersion, Key: key, EngineVersion: engineVersion, Glossary: glossary,
		Source: source, Target: target, StoredAt: time.Now().UnixMilli(), Translation: translation,
	}
	if err := writeJSONFile(filepath.Join(directory, key+".json"), record); err != nil {
		return err
	}
	pruneTranslations(directory)
	return nil
}

func (s *server) cachedTranslation(target, text string) string {
	if s.translator == nil {
		return ""
	}
	version := s.translator.Status().Version
	if version == "" {
		return ""
	}
	return s.readTranslation(translationCacheKey(version, s.translationGlossary, "auto", target, text), version, s.translationGlossary, target)
}

// translateTexts 翻译一组文本。只有公共用途读写版本化缓存；用户输入、历史、查询
// 和生成正文只在请求内复用。
func (s *server) translateTexts(ctx context.Context, purpose, target string, texts []string, budget time.Duration) []translationResult {
	results := make([]translationResult, len(texts))
	if len(texts) == 0 {
		return results
	}
	if s.translator == nil {
		for index := range results {
			results[index] = translationResult{Status: translationStatusFailed, Target: target, Failure: "disabled"}
		}
		return results
	}
	cacheable := purpose == translationPurposeReference || purpose == translationPurposeFAQ || purpose == translationPurposePrewarm
	engineVersion := s.translator.Status().Version
	useCache := cacheable && engineVersion != ""
	var missing []int
	var items []translationItem
	for index, text := range texts {
		if text == "" {
			results[index] = translationResult{Status: translationStatusPassthrough, Target: target}
			continue
		}
		if useCache {
			if cached := s.readTranslation(translationCacheKey(engineVersion, s.translationGlossary, "auto", target, text), engineVersion, s.translationGlossary, target); cached != "" {
				results[index] = translationResult{Status: translationStatusOK, Text: cached, Target: target, Version: engineVersion, Cacheable: true}
				s.noteTranslation(func(health *translationHealth) { health.Hits++ })
				continue
			}
			s.noteTranslation(func(health *translationHealth) { health.Misses++ })
		}
		missing = append(missing, index)
		items = append(items, translationItem{ID: strconv.Itoa(index), Purpose: purpose, Target: target, Text: text, Budget: budget})
	}
	if len(items) == 0 {
		return results
	}
	s.noteTranslation(func(health *translationHealth) { health.InFlight += len(items) })
	translated := s.translator.Translate(ctx, items)
	s.noteTranslation(func(health *translationHealth) { health.InFlight -= len(items) })
	byID := make(map[string]translationResult, len(translated))
	for _, result := range translated {
		byID[result.ID] = result
	}
	for _, index := range missing {
		result, ok := byID[strconv.Itoa(index)]
		if !ok {
			result = translationResult{ID: strconv.Itoa(index), Status: translationStatusFailed, Target: target, Failure: "missing-result"}
		}
		if result.Status == translationStatusPassthrough {
			result.Text = texts[index]
		}
		results[index] = result
		if !result.Usable() {
			s.noteTranslation(func(health *translationHealth) { health.Failures++ })
			continue
		}
		if useCache && result.Cacheable && result.Status == translationStatusOK && result.Version == engineVersion {
			key := translationCacheKey(engineVersion, s.translationGlossary, "auto", target, texts[index])
			if s.writeTranslation(key, engineVersion, s.translationGlossary, result.Source, target, result.Text) == nil {
				s.noteTranslation(func(health *translationHealth) { health.Writes++ })
			}
		}
	}
	return results
}

func (s *server) noteTranslation(update func(*translationHealth)) {
	s.mu.Lock()
	update(&s.translations)
	s.mu.Unlock()
}

// englishReferences 为入选证据补齐英文副本。失败按片恢复原文，原 ID、定位、来源
// 标记和内容哈希保持不变。
func (s *server) englishReferences(ctx context.Context, chunks []reference) []reference {
	if s.translator == nil || !s.config.ChunkTranslation || s.config.Mock || len(chunks) == 0 {
		return chunks
	}
	var pending []int
	var texts []string
	for index, chunk := range chunks {
		if chunk.Content == "" || !hasCJK(chunk.Content) {
			continue
		}
		pending = append(pending, index)
		texts = append(texts, chunk.Content)
	}
	if len(texts) == 0 {
		return chunks
	}
	results := s.translateTexts(ctx, translationPurposeReference, "en", texts, referenceTranslationBudget)
	for position, index := range pending {
		result := results[position]
		if result.Status != translationStatusOK || result.Text == "" {
			continue
		}
		chunk := &chunks[index]
		if chunk.originalHash == "" {
			chunk.originalHash = contentHash(chunk.Content)
		}
		chunk.OriginalLanguage = result.Source
		chunk.ContentLanguage = "en"
		chunk.Translation = "machine"
		chunk.Content = result.Text
	}
	return chunks
}

func pruneTranslations(directory string) {
	entries, err := os.ReadDir(directory)
	if err != nil || len(entries) <= 2000 {
		return
	}
	type stored struct {
		name string
		at   int64
	}
	var files []stored
	for _, entry := range entries {
		if len(entry.Name()) != 69 || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		if info, err := entry.Info(); err == nil && info.Mode().IsRegular() {
			files = append(files, stored{entry.Name(), info.ModTime().UnixNano()})
		}
	}
	if len(files) <= 2000 {
		return
	}
	slices.SortStableFunc(files, func(a, b stored) int { return cmp.Compare(a.at, b.at) })
	for _, oldest := range files[:len(files)-2000] {
		_ = os.Remove(filepath.Join(directory, oldest.name))
	}
}
