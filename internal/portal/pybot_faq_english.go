package portal

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// FAQ 英文副本由 Portal 维护：复用人工英文问法，缺少英文问法或答案时通过共享引擎
// 预热；按来源条目和行号关联原答，保留链接对应关系。副本只随 pybot_translation
// 下发，独立客户端继续使用 pybot2openai 的原数据。

type faqSourceEntry struct {
	Questions []string `json:"questions"`
	Answer    string   `json:"answer"`
}

type pyBotFAQCopyEntry struct {
	Index     int      `json:"index"`
	Questions []string `json:"questions"`
	Answer    string   `json:"answer"`
}

// 翻译进程单次请求最多受理 64 项，超出时整批拒绝。
const faqTranslationBatch = 64

const faqTranslationBudget = 45 * time.Second

type faqEnglishState struct {
	mu      sync.Mutex
	ready   bool
	entries []pyBotFAQCopyEntry
}

var faqLink = regexp.MustCompile("https?://[^\\s<>()\\[\\]{}\"'`]+")

// faqQuestionKey 与 pybot2openai 的同名问法判定保持一致。
func faqQuestionKey(question string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(question), "?!。？！.")
	return strings.ToLower(strings.Join(strings.Fields(trimmed), " "))
}

func faqLineLinks(text string) [][]string {
	var lines [][]string
	for _, line := range strings.Split(text, "\n") {
		found := faqLink.FindAllString(line, -1)
		slices.Sort(found)
		lines = append(lines, found)
	}
	return lines
}

func loadFAQSource(path string) ([]faqSourceEntry, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read FAQ: %w", err)
	}
	var entries []faqSourceEntry
	if err := json.Unmarshal(data, &entries); err != nil {
		return nil, fmt.Errorf("parse FAQ: %w", err)
	}
	if len(entries) == 0 {
		return nil, errors.New("FAQ must contain at least one entry")
	}
	for index, entry := range entries {
		if len(entry.Questions) == 0 || strings.TrimSpace(entry.Answer) == "" {
			return nil, fmt.Errorf("FAQ entry %d needs questions and an answer", index+1)
		}
	}
	return entries, nil
}

// englishFAQCopy 返回已就绪的英文副本。未预热完成时不下发，pybot2openai 沿用原数据。
func (s *server) englishFAQCopy() []pyBotFAQCopyEntry {
	if s.faqEnglish == nil {
		return nil
	}
	s.faqEnglish.mu.Lock()
	defer s.faqEnglish.mu.Unlock()
	if !s.faqEnglish.ready {
		return nil
	}
	return s.faqEnglish.entries
}

// prewarmFAQEnglish 预热 FAQ 英文副本并记录覆盖情况。
func (s *server) prewarmFAQEnglish(ctx context.Context) map[string]any {
	stats := map[string]any{"entries": len(s.faqSource)}
	if len(s.faqSource) == 0 {
		return stats
	}
	if s.translator == nil {
		stats["skipped"] = "engine-disabled"
		return stats
	}
	entries, detail := s.buildFAQEnglish(ctx)
	stats["ready"] = len(entries)
	stats["translatedQuestions"] = detail.questions
	stats["translatedAnswers"] = detail.answers
	stats["dropped"] = detail.dropped
	if s.faqEnglish != nil {
		s.faqEnglish.mu.Lock()
		s.faqEnglish.entries, s.faqEnglish.ready = entries, len(entries) > 0
		s.faqEnglish.mu.Unlock()
	}
	return stats
}

type faqEnglishDetail struct {
	questions int
	answers   int
	dropped   int
}

func (s *server) buildFAQEnglish(ctx context.Context) ([]pyBotFAQCopyEntry, faqEnglishDetail) {
	var detail faqEnglishDetail
	source := s.faqSource
	human := make([][]string, len(source))
	machine := make([][]string, len(source))
	// 人工问法先登记，机器译出的同名问法不得覆盖其他条目的人工问法。
	humanOwner := map[string]int{}
	for index, entry := range source {
		seen := map[string]bool{}
		for _, question := range entry.Questions {
			key := faqQuestionKey(question)
			if key == "" || seen[key] {
				continue
			}
			seen[key] = true
			if hasCJK(question) {
				continue
			}
			human[index] = append(human[index], question)
			if owner, ok := humanOwner[key]; !ok || owner == index {
				humanOwner[key] = index
			}
		}
	}
	var texts []string
	type reference struct {
		entry    int
		question bool
	}
	var refs []reference
	for index, entry := range source {
		if len(human[index]) == 0 {
			for _, question := range entry.Questions {
				if !hasCJK(question) {
					continue
				}
				texts = append(texts, question)
				refs = append(refs, reference{entry: index, question: true})
			}
		}
		if hasCJK(entry.Answer) {
			texts = append(texts, entry.Answer)
			refs = append(refs, reference{entry: index})
		}
	}
	results := make([]translationResult, len(texts))
	for start := 0; start < len(texts); start += faqTranslationBatch {
		end := min(start+faqTranslationBatch, len(texts))
		if ctx.Err() != nil {
			return nil, detail
		}
		copy(results[start:end], s.translateTexts(ctx, translationPurposeFAQ, languageEnglish, texts[start:end], faqTranslationBudget))
	}
	machineOwner := map[string]int{}
	answers := make([]string, len(source))
	translated := make([]bool, len(source))
	for position, ref := range refs {
		result := results[position]
		if result.Status != translationStatusOK || strings.TrimSpace(result.Text) == "" {
			continue
		}
		if !ref.question {
			answers[ref.entry], translated[ref.entry] = result.Text, true
			detail.answers++
			continue
		}
		key := faqQuestionKey(result.Text)
		if key == "" {
			continue
		}
		if owner, ok := humanOwner[key]; ok && owner != ref.entry {
			continue
		}
		if owner, ok := machineOwner[key]; ok && owner != ref.entry {
			continue
		}
		machineOwner[key] = ref.entry
		machine[ref.entry] = append(machine[ref.entry], result.Text)
		detail.questions++
	}

	entries := make([]pyBotFAQCopyEntry, 0, len(source))
	for index, entry := range source {
		questions := append(append([]string(nil), human[index]...), machine[index]...)
		answer := entry.Answer
		if translated[index] {
			answer = answers[index]
		}
		if len(questions) == 0 || strings.TrimSpace(answer) == "" {
			detail.dropped++
			continue
		}
		// 按来源条目和行号关联原答，并保留链接对应关系。
		if !slices.EqualFunc(faqLineLinks(answer), faqLineLinks(entry.Answer), slices.Equal[[]string]) {
			detail.dropped++
			continue
		}
		entries = append(entries, pyBotFAQCopyEntry{Index: index, Questions: questions, Answer: answer})
	}
	return entries, detail
}
