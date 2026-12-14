package portal

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"
	"time"
)

type snapshotInput struct {
	ID             string            `json:"id"`
	Question       string            `json:"question"`
	Locale         string            `json:"locale"`
	Messages       []json.RawMessage `json:"messages,omitempty"`
	Evidence       *[]reference      `json:"evidence,omitempty"`
	Candidates     *[]reference      `json:"candidateFixture,omitempty"`
	ConversationID string            `json:"conversationId,omitempty"`
	RouteReceipt   string            `json:"answerRouteReceipt,omitempty"`
}

type snapshot struct {
	Version          int             `json:"version"`
	BuildID          string          `json:"buildId"`
	ReferenceVersion string          `json:"referenceVersion"`
	ID               string          `json:"id"`
	Question         string          `json:"question"`
	Locale           string          `json:"locale"`
	Result           preparedRequest `json:"result"`
}

// A snapshot can replay a captured candidate pool, which is larger than a chat request.
const maxSnapshotBytes = 2 << 20

func Snapshots(ctx context.Context, config Config, input io.Reader, output io.Writer, local bool) error {
	if err := config.AnswerRouting.validate(true); err != nil {
		return err
	}
	if local {
		config.Mock = false
		config.ChunkTranslation = false
		config.SharedTranslation = false
	}
	s, err := newServer(config)
	if err != nil {
		return err
	}
	corpus, err := s.references()
	if err != nil {
		return err
	}
	skill, err := loadSkill(s.config.Root)
	if err != nil {
		return err
	}
	entries := bufio.NewScanner(input)
	entries.Buffer(make([]byte, 4096), maxSnapshotBytes)
	encoder := json.NewEncoder(output)
	encoder.SetEscapeHTML(false)
	for number := 1; entries.Scan(); number++ {
		if len(strings.TrimSpace(entries.Text())) == 0 {
			continue
		}
		var entry snapshotInput
		if err := json.Unmarshal(entries.Bytes(), &entry); err != nil {
			return fmt.Errorf("snapshot line %d: %w", number, err)
		}
		question := strings.TrimSpace(entry.Question)
		if question == "" || utf16Length(question) > 4000 {
			return fmt.Errorf("snapshot line %d: invalid question", number)
		}
		messages := sanitizeMessages(entry.Messages)
		if len(entry.Messages) > 0 && len(messages) == 0 {
			return fmt.Errorf("snapshot line %d: invalid messages", number)
		}
		if len(messages) == 0 {
			messages = []message{{ID: "question", Role: "user", Parts: []part{{Type: "text", Text: question}}}}
		} else if strings.TrimSpace(messages[len(messages)-1].Parts[0].Text) != question {
			return fmt.Errorf("snapshot line %d: final user message differs from question", number)
		}
		if entry.Locale == "" {
			entry.Locale = "en"
		}
		if entry.Locale != "en" && entry.Locale != "zh-CN" {
			return fmt.Errorf("snapshot line %d: invalid locale", number)
		}
		deadline, cancel := context.WithTimeout(ctx, 120*time.Second)
		prepared := s.prepare(deadline, corpus, messages, question, entry.Locale, skill, preparationOptions{
			evidence: entry.Evidence, candidates: entry.Candidates, offline: local, shadowRehearsal: local,
			conversation: answerConversation{id: entry.ConversationID, receipt: entry.RouteReceipt},
		})
		err := deadline.Err()
		cancel()
		if err != nil {
			return fmt.Errorf("prepare snapshot line %d: %w", number, err)
		}
		if err := encoder.Encode(snapshot{
			Version: 1, BuildID: config.BuildID, ReferenceVersion: s.config.ReferenceVersion, ID: entry.ID, Locale: entry.Locale, Question: question, Result: prepared,
		}); err != nil {
			return err
		}
	}
	return entries.Err()
}

// Prewarm 用共享翻译引擎把中文片段译成英文，在缓存目录构建并原子发布英文索引。
// 预热不再依赖 Research 模型；失败项如实报告并允许下次重试。配置了 FAQ 数据时
// 同时预热随请求下发的 FAQ 英文副本，它不受 CHUNK_TRANSLATION 控制。
func Prewarm(ctx context.Context, config Config, limit int, output io.Writer) error {
	if config.Mock || !config.SharedTranslation {
		return nil
	}
	s, err := newServer(config)
	if err != nil {
		return err
	}
	if s.translator == nil {
		return errors.New("shared translation engine is not enabled")
	}
	if len(s.faqSource) > 0 {
		if err := json.NewEncoder(output).Encode(map[string]any{"faq": s.prewarmFAQEnglish(ctx)}); err != nil {
			return err
		}
	}
	if !config.ChunkTranslation {
		return nil
	}
	corpus, err := s.references()
	if err != nil {
		return err
	}
	engineVersion := s.translator.Status().Version
	if engineVersion == "" {
		return errors.New("shared translation engine is unavailable")
	}
	index := readTranslationIndex(s.config.CacheRoot)
	// 旧索引只在资料版本、引擎版本和术语表都匹配时复用。
	if index.Version != translationIndexVersion || index.EngineVersion != engineVersion || index.Glossary != s.translationGlossary ||
		(config.ReferenceVersion != "" && index.ReferenceVersion != config.ReferenceVersion) {
		index = translationIndex{}
	}
	existing := make(map[string]translationIndexEntry, len(index.Entries))
	for _, entry := range index.Entries {
		existing[entry.ID] = entry
	}

	batch := min(max(limit, 1), 500)
	discovered, ready, cached, attempted, failed, pending := 0, 0, 0, 0, 0, 0
	var entries []translationIndexEntry
	for _, chunk := range corpus.chunks {
		if !needsEnglish(chunk) {
			continue
		}
		discovered++
		hash := contentHash(chunk.Content)
		if entry, ok := existing[chunk.ID]; ok && entry.Content != "" && entry.OriginalHash == hash {
			cached++
			ready++
			entries = append(entries, entry)
			continue
		}
		if attempted >= batch {
			pending++
			continue
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		attempted++
		entry, ok := s.translateChunk(ctx, chunk, hash)
		if !ok {
			failed++
			continue
		}
		ready++
		entries = append(entries, entry)
	}

	published := translationIndex{
		Version: translationIndexVersion, ReferenceVersion: config.ReferenceVersion, EngineVersion: engineVersion,
		Glossary: s.translationGlossary, CreatedAt: time.Now().UnixMilli(), Entries: entries,
	}
	if err := writeJSONFile(translationIndexPath(s.config.CacheRoot), published); err != nil {
		return err
	}
	stats := map[string]any{
		"at": time.Now().UTC().Format(time.RFC3339Nano), "discovered": discovered, "ready": ready, "cached": cached,
		"attempted": attempted, "failed": failed, "pending": pending, "fallback": failed + pending,
		"engineVersion": engineVersion, "referenceVersion": config.ReferenceVersion,
	}
	if err := writeJSONFile(filepath.Join(translationCacheDirectory(s.config.CacheRoot), ".prewarm.json"), stats); err != nil {
		return err
	}
	if err := json.NewEncoder(output).Encode(stats); err != nil {
		return err
	}
	if failed > 0 {
		return fmt.Errorf("%d translations failed", failed)
	}
	return nil
}

// translateChunk 翻译标题、检索摘要和正文。原始 ID、定位、URL 和来源标记不变；
// 任一字段失败时整片留给原文，不写入索引。
func (s *server) translateChunk(ctx context.Context, chunk reference, hash string) (translationIndexEntry, bool) {
	fields := []string{chunk.Title, chunk.Keywords, chunk.Content}
	var positions []int
	var texts []string
	for position, field := range fields {
		if hasCJK(field) {
			positions = append(positions, position)
			texts = append(texts, field)
		}
	}
	deadline, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	results := s.translateTexts(deadline, translationPurposePrewarm, languageEnglish, texts, 45*time.Second)
	translated := make(map[int]translationResult, len(positions))
	for index, position := range positions {
		result := results[index]
		if result.Status != translationStatusOK || result.Text == "" {
			return translationIndexEntry{}, false
		}
		translated[position] = result
	}
	entry := translationIndexEntry{ID: chunk.ID, OriginalHash: hash, Source: languageChinese, Content: chunk.Content}
	if result, ok := translated[0]; ok {
		entry.Title = result.Text
	}
	if result, ok := translated[1]; ok {
		entry.Keywords = result.Text
	}
	if result, ok := translated[2]; ok {
		entry.Content, entry.Source = result.Text, result.Source
	}
	if entry.Source == "" {
		entry.Source = languageChinese
	}
	return entry, true
}
