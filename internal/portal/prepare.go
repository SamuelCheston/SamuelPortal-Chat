package portal

import (
	"context"
	"slices"
	"strings"
	"time"
)

type preparedRequest struct {
	Messages      []modelMessage  `json:"messages"`
	References    []reference     `json:"references"`
	Routing       queryRouting    `json:"queryRouting"`
	AnswerRouting *answerDecision `json:"answerRouting,omitempty"`
	Research      *researchUsage  `json:"research,omitempty"`
}

type queryRouting struct {
	Query   string   `json:"query"`
	Source  string   `json:"source"`
	Matched []string `json:"matched"`
}

func contextualize(messages []message, question string) string {
	if followUpQuery.MatchString(question) {
		for i := len(messages) - 2; i >= 0; i-- {
			if messages[i].Role == "user" {
				return messages[i].Parts[0].Text + "\n" + question
			}
		}
	}
	return question
}

func (s *server) resolveQuery(question string) queryRouting {
	mapped, matches := mapQuery(question, s.projects)
	if len(matches) > 0 {
		return queryRouting{mapped, "mapped", matches}
	}
	return queryRouting{question, "fallback", []string{}}
}

type preparationOptions struct {
	evidence        *[]reference
	candidates      *[]reference
	offline         bool
	conversation    answerConversation
	shadowRehearsal bool
	// manualModel 表示访客手动选择了作答模型，跳过问答分档及其影子预演。
	manualModel bool
	// translatedQuestion 是本轮已为 PyBot 准备好的工作问句译文。
	translatedQuestion pyBotQuestionTranslation
}

func (s *server) prepare(ctx context.Context, corpus corpus, messages []message, question, locale, skill string, options preparationOptions) preparedRequest {
	completed := contextualize(messages, question)
	query := normalizeSearchText(completed)
	// 单次请求固定一个英文索引版本；未覆盖的片段仍按原文召回。
	indexed, _ := s.englishCorpus(corpus)
	focused := focusedReferences(question, indexed.chunks)
	var decision *answerDecision
	if !options.manualModel {
		decision = s.decideAnswer(corpus, messages, question, query, len(focused) > 0, options.conversation)
	}
	rehearse := options.shadowRehearsal && decision != nil && s.config.AnswerRouting.Mode == "shadow" && !s.config.Mock
	if rehearse && decision.PreReason == "default" {
		decision.Shadow = s.shadowAnswer(ctx, question, decision.PreTier)
	}
	routing := queryRouting{query, "focused", []string{}}
	chunks := []reference{}
	var research *researchUsage
	if options.evidence != nil {
		routing.Source = "provided"
		chunks = slices.Clone(*options.evidence)
	} else if len(focused) > 0 {
		chunks = focused
	} else {
		chunks = retrieve(query, indexed.chunks, s.projects)
		// 补全后的查询译英后再检索一次，原词、规则扩展和原文索引的召回按来源
		// ID 去重后保留。补全后的文本与本轮已翻译的工作问句一致时直接复用该
		// 译文，文本有变化则重新翻译。
		english := ""
		if reuse := options.translatedQuestion; reuse.english != "" && strings.TrimSpace(completed) == strings.TrimSpace(reuse.source) {
			english = reuse.english
		} else {
			english = s.englishQuery(ctx, query)
		}
		if english != query {
			chunks = mergeReferences(chunks, retrieve(english, indexed.chunks, s.projects))
		}
		routing = s.resolveQuery(query)
		s.recordRouting(routing, query)
		if routing.Source == "mapped" && routing.Query != query {
			chunks = supplementReferences(query, routing.Query, chunks, indexed.chunks, s.projects.named(query))
		}
		var usage researchUsage
		chunks, usage = s.researchReferences(ctx, query, routing, chunks, indexed.chunks, options.candidates, options.offline)
		research = &usage
		chunks = sectionComplete(chunks, indexed.chunks)
	}
	// 先按原 ID 与原定位完成范围过滤和章节补全，再统一补译缺失的英文副本，
	// 最后按实际送入的文本去重、计量和裁剪。
	chunks = s.englishReferences(ctx, chunks)
	chunks = s.budgetReferences(chunks)
	if rehearse {
		decision.ActiveRehearsal = decision.rehearseActive(chunks)
	}
	history := []modelMessage{{Role: "system", Content: buildSystemPrompt(skill, question)}}
	if !spoilerFree(question) && len(messages) > 1 {
		history = append(history, trimHistory(messages[:len(messages)-1])...)
	}
	history = append(history, modelMessage{Role: "user", Content: referenceContext(chunks, question)})
	return preparedRequest{Messages: history, References: chunks, Routing: routing, Research: research, AnswerRouting: decision}
}

func trimHistory(messages []message) []modelMessage {
	var history []modelMessage
	remaining := 1200
	for i := len(messages) - 1; i >= 0 && remaining > 1; i-- {
		text := messages[i].Parts[0].Text
		cut := truncateTokens(text, remaining-1)
		if cut != "" {
			history = append(history, modelMessage{Role: messages[i].Role, Content: cut})
			remaining -= estimateTokens(cut) + 1
		}
		if text != cut {
			break
		}
	}
	slices.Reverse(history)
	return history
}

type budgetStats struct {
	OriginalCount   int `json:"originalCount"`
	KeptCount       int `json:"keptCount"`
	DroppedChars    int `json:"droppedChars"`
	TruncatedChunks int `json:"truncatedChunks"`
}

type budgetHealth struct {
	Events            int          `json:"events"`
	LastAt            *string      `json:"lastAt"`
	Last              *budgetStats `json:"last"`
	TotalDroppedChars int          `json:"totalDroppedChars"`
	MaxDroppedChars   int          `json:"maxDroppedChars"`
}

const (
	maxReferenceContextChars  = 6000
	maxReferenceContextTokens = 2400
	maxReferenceChunkTokens   = 1200
	maxReferenceChunks        = 12
)

func fitReferences(chunks []reference) ([]reference, budgetStats) {
	stats := budgetStats{OriginalCount: len(chunks)}
	kept := make([]reference, 0, min(len(chunks), 8))
	seen := make(map[string]bool)
	chars, tokens := maxReferenceContextChars, maxReferenceContextTokens
	for _, chunk := range chunks {
		content := strings.TrimSpace(chunk.Content)
		size := utf16Length(content)
		stats.DroppedChars += size
		key := strings.Join(strings.Fields(content), " ")
		if size == 0 || seen[key] || len(kept) == maxReferenceChunks || chars <= 0 || tokens <= 0 {
			continue
		}
		chunk.Content = ""
		overhead := formatReference(chunk, len(kept)+1) + "\n\n"
		bodyChars := chars - utf16Length(overhead)
		bodyTokens := min(tokens-estimateTokens(overhead), maxReferenceChunkTokens)
		if bodyChars < min(size, 100) || bodyTokens < min(estimateTokens(content), 40) {
			continue
		}
		chunk.Content = fitReferenceText(content, bodyChars, bodyTokens)
		if chunk.Content == "" {
			continue
		}
		cut := utf16Length(chunk.Content)
		if cut < size && chunk.originalHash == "" {
			chunk.originalHash = contentHash(content)
		}
		seen[key] = true
		kept = append(kept, chunk)
		block := formatReference(chunk, len(kept)) + "\n\n"
		chars -= utf16Length(block)
		tokens -= estimateTokens(block)
		stats.DroppedChars -= cut
		if cut < size {
			stats.TruncatedChunks++
		}
	}
	stats.KeptCount = len(kept)
	return kept, stats
}

func (s *server) budgetReferences(chunks []reference) []reference {
	kept, stats := fitReferences(chunks)
	if stats.DroppedChars > 0 {
		now := time.Now().UTC().Format(time.RFC3339Nano)
		s.mu.Lock()
		s.budget.Events++
		s.budget.LastAt, s.budget.Last = &now, &stats
		s.budget.TotalDroppedChars += stats.DroppedChars
		s.budget.MaxDroppedChars = max(s.budget.MaxDroppedChars, stats.DroppedChars)
		s.mu.Unlock()
	}
	return kept
}
