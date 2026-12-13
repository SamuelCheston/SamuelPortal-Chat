package portal

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// 英文索引绑定资料版本、引擎版本、术语表和每个原始片段的内容指纹，发布时整体
// 原子替换。运行中的 Portal 在请求之间切换到匹配的新索引，单次请求固定一个版本。
const translationIndexVersion = 1

type translationIndexEntry struct {
	ID           string `json:"id"`
	OriginalHash string `json:"originalHash"`
	Title        string `json:"title,omitempty"`
	Keywords     string `json:"keywords,omitempty"`
	Content      string `json:"content"`
	Source       string `json:"source"`
}

type translationIndex struct {
	Version          int                     `json:"version"`
	ReferenceVersion string                  `json:"referenceVersion"`
	EngineVersion    string                  `json:"engineVersion"`
	Glossary         string                  `json:"glossary"`
	CreatedAt        int64                   `json:"createdAt"`
	Entries          []translationIndexEntry `json:"entries"`
}

type translationCoverage struct {
	Total            int    `json:"total"`
	English          int    `json:"english"`
	Translated       int    `json:"translated"`
	Pending          int    `json:"pending"`
	Ready            bool   `json:"ready"`
	EngineVersion    string `json:"engineVersion,omitempty"`
	ReferenceVersion string `json:"referenceVersion,omitempty"`
}

type translationIndexState struct {
	mu          sync.Mutex
	loaded      bool
	modTime     time.Time
	size        int64
	engine      string
	fingerprint string
	corpus      corpus
	coverage    translationCoverage
}

func translationIndexPath(root string) string {
	return filepath.Join(translationCacheDirectory(root), "index.json")
}

func readTranslationIndex(root string) translationIndex {
	var index translationIndex
	if !readJSONFile(translationIndexPath(root), 64<<20, &index) {
		return translationIndex{}
	}
	return index
}

// needsEnglish 判断片段的标题、检索摘要或正文是否仍含中文。
func needsEnglish(chunk reference) bool {
	return hasCJK(chunk.Content) || hasCJK(chunk.Title) || hasCJK(chunk.Keywords)
}

func corpusFingerprint(chunks []reference) string {
	digest := sha256.New()
	for _, chunk := range chunks {
		digest.Write([]byte(chunk.ID))
		digest.Write([]byte{0})
		digest.Write([]byte(chunk.Content))
		digest.Write([]byte{0})
	}
	return hex.EncodeToString(digest.Sum(nil))
}

// buildEnglishCorpus 用英文副本重建标题词、正文词和段落索引。原始 ID、定位、
// URL、发布日期、来源标记和内容哈希保持不变；机器译文继承原文的不可信属性。
func buildEnglishCorpus(base corpus, index translationIndex, engineVersion, glossary, referenceVersion string) (corpus, translationCoverage) {
	result := corpus{language: base.language, count: base.count}
	coverage := translationCoverage{Total: len(base.chunks), EngineVersion: engineVersion, ReferenceVersion: referenceVersion}
	usable := index.Version == translationIndexVersion && index.EngineVersion == engineVersion && index.Glossary == glossary &&
		(referenceVersion == "" || index.ReferenceVersion == referenceVersion)
	entries := make(map[string]translationIndexEntry, len(index.Entries))
	for _, entry := range index.Entries {
		entries[entry.ID] = entry
	}
	for _, chunk := range base.chunks {
		if !needsEnglish(chunk) {
			coverage.English++
			result.chunks = append(result.chunks, chunk)
			continue
		}
		entry, ok := entries[chunk.ID]
		if usable && ok && entry.Content != "" && entry.OriginalHash == contentHash(chunk.Content) {
			chunk.originalHash = entry.OriginalHash
			chunk.OriginalLanguage = entry.Source
			chunk.ContentLanguage = languageEnglish
			chunk.Translation = "machine"
			if entry.Title != "" {
				chunk.Title = entry.Title
			}
			if entry.Keywords != "" {
				// 自然语言关键词与原别名并存。
				chunk.Keywords = strings.TrimSpace(entry.Keywords + " " + chunk.Keywords)
			}
			chunk.Content = entry.Content
			chunk.index()
			coverage.Translated++
		} else {
			coverage.Pending++
		}
		result.chunks = append(result.chunks, chunk)
	}
	coverage.Ready = coverage.Pending == 0
	return result, coverage
}

// englishCorpus 返回当前请求固定的英文索引版本。索引缺失、过期或与资料版本、
// 引擎版本不匹配时沿用原文，未覆盖的片段仍按原文召回。
func (s *server) englishCorpus(base corpus) (corpus, translationCoverage) {
	coverage := translationCoverage{Total: len(base.chunks)}
	if s.translator == nil || !s.config.ChunkTranslation || s.config.Mock || len(base.chunks) == 0 {
		return base, coverage
	}
	engineVersion := s.translator.Status().Version
	fingerprint := corpusFingerprint(base.chunks)
	state := s.translationIndex
	state.mu.Lock()
	defer state.mu.Unlock()
	info, err := os.Stat(translationIndexPath(s.config.CacheRoot))
	if err != nil {
		state.loaded = false
		return base, coverage
	}
	if !state.loaded || state.modTime != info.ModTime() || state.size != info.Size() || state.engine != engineVersion || state.fingerprint != fingerprint {
		state.corpus, state.coverage = buildEnglishCorpus(base, readTranslationIndex(s.config.CacheRoot), engineVersion, s.translationGlossary, s.config.ReferenceVersion)
		state.modTime, state.size, state.engine, state.fingerprint, state.loaded = info.ModTime(), info.Size(), engineVersion, fingerprint, true
	}
	return state.corpus, state.coverage
}
