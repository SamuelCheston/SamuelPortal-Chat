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

func (s *server) resolveQuery(ctx context.Context, question string) queryRouting {
	mapped, matches := mapQuery(question, s.projects)
	if len(matches) > 0 {
		return queryRouting{mapped, "mapped", matches}
	}
	if hasCJK(question) && !s.config.Mock && s.config.QueryTranslation && s.config.Research.configured() {
		timeout, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		result, err := s.complete(timeout, s.config.Research, modelRequest{
			Messages: []modelMessage{
				{Role: "system", Content: "Translate the user's question into a short English search query. Keep project names, repository names, product names and version numbers unchanged. Output only the English query, no explanation."},
				{Role: "user", Content: question},
			},
			MaxTokens: 120,
		})
		text := strings.Join(strings.Fields(result.Content), " ")
		if err == nil && text != "" && !hasCJK(text) {
			return queryRouting{text, "model", []string{}}
		}
	}
	return queryRouting{question, "fallback", []string{}}
}

type preparationOptions struct {
	evidence     *[]reference
	candidates   *[]reference
	offline      bool
	conversation answerConversation
}

func (s *server) prepare(ctx context.Context, corpus corpus, messages []message, question, locale, skill string, options preparationOptions) preparedRequest {
	query := contextualize(messages, question)
	focused := focusedReference(question, corpus.chunks)
	decision := s.decideAnswer(corpus, messages, question, query, focused.ID != "", options.conversation)
	routing := queryRouting{query, "focused", []string{}}
	chunks := []reference{}
	var research *researchUsage
	if options.evidence != nil {
		routing.Source = "provided"
		chunks = s.budgetReferences(*options.evidence)
	} else if focused.ID != "" {
		chunks = append(chunks, focused)
	} else {
		routing = s.resolveQuery(ctx, query)
		s.recordRouting(routing, query)
		chunks = retrieve(query, corpus.chunks, s.projects)
		if routing.Query != query && (routing.Source == "mapped" || len(chunks) == 0) {
			chunks = mergeReferences(chunks, retrieve(routing.Query, corpus.chunks, s.projects))
		}
		var usage researchUsage
		chunks, usage = s.researchReferences(ctx, query, routing, chunks, corpus.chunks, options.candidates, options.offline)
		research = &usage
		chunks = sectionComplete(chunks, corpus.chunks)
		if locale == "zh-CN" && s.config.ChunkTranslation && !s.config.Mock {
			chunks = s.translateReferences(chunks)
		}
		chunks = s.budgetReferences(chunks)
	}
	decision.applyEvidence(chunks)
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

func (s *server) budgetReferences(chunks []reference) []reference {
	byDocument := make(map[string][]reference)
	order := []string{}
	stats := budgetStats{OriginalCount: len(chunks)}
	for _, chunk := range chunks {
		if _, ok := byDocument[chunk.DocumentID]; !ok {
			order = append(order, chunk.DocumentID)
		}
		byDocument[chunk.DocumentID] = append(byDocument[chunk.DocumentID], chunk)
		stats.DroppedChars += utf16Length(strings.TrimSpace(chunk.Content))
	}
	kept := []reference{}
	remaining := 6000
	for _, document := range order {
		documentChars := 0
		for _, chunk := range byDocument[document] {
			content := strings.TrimSpace(chunk.Content)
			size := utf16Length(content)
			if size == 0 || remaining == 0 || documentChars+size > 6000 {
				continue
			}
			documentChars += size
			chunk.Content = truncateTokens(content, min(1500, remaining))
			if cut := utf16Length(chunk.Content); cut > 0 {
				kept = append(kept, chunk)
				remaining -= estimateTokens(chunk.Content)
				stats.DroppedChars -= cut
				if cut < size {
					stats.TruncatedChunks++
				}
			}
		}
	}
	if stats.DroppedChars > 0 {
		stats.KeptCount = len(kept)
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
