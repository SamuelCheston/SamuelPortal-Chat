package portal

import (
	"cmp"
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

type translationRecord struct {
	Version     int    `json:"version"`
	Hash        string `json:"hash"`
	StoredAt    int64  `json:"storedAt"`
	Translation string `json:"translation"`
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

func translationDirectory(root string) string {
	return filepath.Join(root, "chunk-translations")
}

func (s *server) readTranslation(hash string) string {
	var record translationRecord
	path := filepath.Join(translationDirectory(s.config.CacheRoot), hash+".json")
	if readJSONFile(path, 128_000, &record) && record.Version == 1 && record.Hash == hash {
		return record.Translation
	}
	return ""
}

func (s *server) translateReferences(chunks []reference) []reference {
	for i, chunk := range chunks {
		if chunk.Language == "zh" || chunk.Status == "needs-translation" || chunk.Content == "" {
			continue
		}
		hash := contentHash(chunk.Content)
		text := s.readTranslation(hash)
		s.mu.Lock()
		if text != "" {
			s.translations.Hits++
			s.mu.Unlock()
			chunks[i].Content = text
			continue
		}
		s.translations.Misses++
		run := s.config.Research.configured() && !s.translationPending[hash] && len(s.translationPending) < 24
		if run {
			s.translationPending[hash] = true
		}
		s.mu.Unlock()
		if run {
			go s.backgroundTranslation(hash, chunk.Content)
		}
	}
	return chunks
}

func (s *server) backgroundTranslation(hash, content string) {
	s.translationSlots <- struct{}{}
	defer func() { <-s.translationSlots }()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	err := s.translateAndStore(ctx, hash, content)
	s.mu.Lock()
	delete(s.translationPending, hash)
	if err != nil {
		s.translations.Failures++
	} else {
		s.translations.Writes++
	}
	s.mu.Unlock()
}

func (s *server) translateAndStore(ctx context.Context, hash, content string) error {
	result, err := s.complete(ctx, s.config.Research, modelRequest{Messages: []modelMessage{
		{Role: "system", Content: "Translate the reference excerpt into Simplified Chinese for a portal visitor. Keep headings, code blocks, identifiers, repository names, product names, URLs and version numbers unchanged. Output only the translation."},
		{Role: "user", Content: content},
	}, MaxTokens: 2000})
	if err != nil {
		return err
	}
	text := strings.TrimSpace(result.Content)
	if text == "" {
		return nil
	}
	directory := translationDirectory(s.config.CacheRoot)
	record := translationRecord{Version: 1, Hash: hash, StoredAt: time.Now().UnixMilli(), Translation: text}
	if err := writeJSONFile(filepath.Join(directory, hash+".json"), record); err != nil {
		return err
	}
	pruneTranslations(directory)
	return nil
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
