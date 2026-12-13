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

func Prewarm(ctx context.Context, config Config, limit int, output io.Writer) error {
	if config.Mock || !config.ChunkTranslation {
		return nil
	}
	if !config.Research.configured() {
		return errors.New("research model is not configured")
	}
	s, err := newServer(config)
	if err != nil {
		return err
	}
	corpus, err := s.references()
	if err != nil {
		return err
	}
	stats := map[string]any{"at": time.Now().UTC().Format(time.RFC3339Nano)}
	discovered, attempted, written, failures, cached := 0, 0, 0, 0, 0
	seen := make(map[string]bool)
	for _, chunk := range corpus.chunks {
		if chunk.Language == "zh" || chunk.Status == "needs-translation" {
			continue
		}
		hash := contentHash(chunk.Content)
		if seen[hash] {
			continue
		}
		seen[hash] = true
		discovered++
		if s.readTranslation(hash) != "" {
			cached++
			continue
		}
		if attempted >= min(max(limit, 1), 500) {
			continue
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		attempted++
		deadline, cancel := context.WithTimeout(ctx, 45*time.Second)
		err := s.translateAndStore(deadline, hash, chunk.Content)
		cancel()
		if err != nil || s.readTranslation(hash) == "" {
			failures++
			continue
		}
		written++
	}
	stats["discovered"], stats["attempted"], stats["written"], stats["failed"], stats["cached"] = discovered, attempted, written, failures, cached
	if err := writeJSONFile(filepath.Join(translationDirectory(s.config.CacheRoot), ".prewarm.json"), stats); err != nil {
		return err
	}
	if err := json.NewEncoder(output).Encode(stats); err != nil {
		return err
	}
	if failures > 0 {
		return fmt.Errorf("%d translations failed", failures)
	}
	return nil
}
