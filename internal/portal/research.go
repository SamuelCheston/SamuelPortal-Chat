package portal

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
)

var genericResearchTerms = strings.Fields("项目 作品 资料 文档 内容 介绍 解释 详情 详细 具体 告诉 讲讲 哪里 哪些 哪个 如何 怎样 为什么 是否 可以 需要 支持 实现 原理 project projects details detail documentation docs about explain tell repository repo overview")
var liveOnly = regexp.MustCompile(`(?i)\blatest\b|\bright now\b|\btoday\b|\bthis week\b|\bcurrent (?:release|version|status|price)\b|最新|今天|本周|刚刚|此刻|实时`)

type researchUsage struct {
	Candidates         int     `json:"candidates"`
	CandidateChars     int     `json:"candidateChars"`
	SelectedChunks     int     `json:"selectedChunks"`
	SelectedChars      int     `json:"selectedChars"`
	LocalRelevance     string  `json:"localRelevance"`
	ForcedRetrieval    bool    `json:"forcedRetrieval"`
	ModelInvoked       bool    `json:"modelInvoked"`
	Source             string  `json:"source"`
	FallbackReason     *string `json:"fallbackReason"`
	ToolChainCompleted *bool   `json:"toolChainCompleted"`
	ElapsedMs          int64   `json:"elapsedMs"`
	Truncated          bool    `json:"truncated"`
}

type researchHealth struct {
	ModelEnabled        bool           `json:"modelEnabled"`
	Invocations         int            `json:"invocations"`
	LastRunAt           *string        `json:"lastRunAt"`
	Last                *researchUsage `json:"last"`
	TotalSelectedChunks int            `json:"totalSelectedChunks"`
	TotalSelectedChars  int            `json:"totalSelectedChars"`
	MaxSelectedChunks   int            `json:"maxSelectedChunks"`
	MaxSelectedChars    int            `json:"maxSelectedChars"`
	BySource            map[string]int `json:"bySource"`
	Fallbacks           int            `json:"fallbacks"`
	CompletedToolChains int            `json:"completedToolChains"`
}

func localEvidence(query string, chunks []reference) (string, float64, int) {
	terms := slices.DeleteFunc(queryTokens(query), func(term string) bool { return slices.Contains(genericResearchTerms, term) })
	if len(chunks) == 0 {
		return "none", 0, len(terms)
	}
	present := make(map[string]bool)
	substance := false
	for _, chunk := range chunks {
		if !substantive(chunk) {
			continue
		}
		substance = true
		for _, token := range passageTokens(chunk) {
			present[token] = true
		}
	}
	matched := 0
	for _, token := range terms {
		if present[token] {
			matched++
		}
	}
	coverage := float64(matched) / float64(max(len(terms), 1))
	if substance && coverage >= .6 {
		return "strong", coverage, len(terms)
	}
	return "weak", coverage, len(terms)
}

func (s *server) researchReferences(ctx context.Context, query string, routing queryRouting, local, corpus []reference, fixture *[]reference, offline bool) ([]reference, researchUsage) {
	started := time.Now()
	level, coverage, meaningful := localEvidence(query, local)
	usage := researchUsage{LocalRelevance: level, Source: "rules"}
	finish := func(candidates, selected []reference, reason string) {
		usage.Candidates = len(candidates)
		usage.CandidateChars = evidenceChars(candidates)
		usage.SelectedChunks = len(selected)
		usage.SelectedChars = evidenceChars(selected)
		usage.ElapsedMs = time.Since(started).Milliseconds()
		if reason != "" {
			usage.FallbackReason = &reason
		}
		for _, chunk := range selected {
			if estimateTokens(chunk.Content) >= 1500 {
				usage.Truncated = true
			}
		}
		s.recordResearch(usage)
	}
	if s.config.Mock {
		finish(nil, nil, "disabled")
		return local, usage
	}
	named := s.projects.named(query)
	if portalSiteInfo(query, named) || navigationQuery.MatchString(query) && len(local) == 1 && local[0].DocumentID == "projects" {
		finish(nil, nil, "no-candidates")
		return local, usage
	}
	if len(named) == 0 && ambiguousQuery.MatchString(query) && fixture == nil {
		finish(nil, nil, "ambiguous-query")
		return nil, usage
	}
	external := externalEntity(query, named, local)
	if external != "" {
		local = nil
		level, coverage, meaningful = localEvidence(query, local)
		usage.LocalRelevance = level
	}
	lookup := query
	if routing.Source != "fallback" && routing.Query != query {
		lookup += " " + routing.Query
	}
	comparison := comparisonQuery.MatchString(query)
	fresh := freshQuery.MatchString(query)
	remoteNeeded := external != "" || meaningful > 0 && coverage < .8 || comparison || fresh
	if definitionQuery.MatchString(query) {
		for _, chunk := range local {
			remoteNeeded = remoteNeeded || strings.Contains(chunk.Content, "https://github.com/")
		}
	}
	usage.ForcedRetrieval = !remoteNeeded && level != "strong" && meaningful > 0
	var candidates, preferred []reference
	if fixture != nil {
		candidates = slices.Clone(*fixture)
		for i := range candidates {
			item := &candidates[i]
			item.index()
		}
	} else if !offline && (remoteNeeded || usage.ForcedRetrieval) {
		var complete bool
		preferred, complete = s.promptInputEvidence(ctx, query, external)
		remote := preferred
		if !complete {
			discovered := s.acquireRemote(ctx, lookup, named, external)
			if external != "" || len(named) > 0 && architectureDetail.MatchString(query) {
				discovered = mergeReferences(discovered, s.proactiveDocuments(ctx, query, named, external, discovered))
			}
			remote = mergeReferences(remote, discovered)
		}
		if external == "" {
			candidates = mergeReferences(snapshotCandidates(lookup, corpus, named), remote)
		} else {
			candidates = scopeExternal(remote, external)
		}
	}
	if len(named) > 0 && (detailedResearch.MatchString(query) || numberedRange.MatchString(query) || evidenceTerms(query) != "" ||
		frontendToolkitQuery.MatchString(query)) {
		candidates = mergeReferences(candidates, scopeProjectEvidence(corpus, named))
	}
	candidates = novelReferences(local, candidates)
	topicLookup := withoutProjectNames(lookup+" "+evidenceTerms(query), named)
	if len(local) == 0 && (topicLookup == "" || definitionQuery.MatchString(query)) {
		topicLookup = lookup
	}
	selected := selectResearchEvidence(query, topicLookup, local, candidates, named)
	reason := ""
	if len(selected) == 0 {
		reason = "no-candidates"
	}
	if s.config.ResearchAgent && len(candidates) > 0 &&
		(!offline || fixture != nil && researchTargetLoopback(s.config.Research)) {
		if !s.config.Research.configured() {
			reason = "unconfigured"
		} else {
			var modelSelection []reference
			modelSelection, reason = s.modelResearch(ctx, query, level, local, candidates, named)
			usage.ModelInvoked = true
			usage.ToolChainCompleted = new(len(modelSelection) > 0)
			if len(modelSelection) > 0 {
				usage.Source = "model"
				selected = modelSelection
			}
		}
	}
	selected = mergeReferences(preferred, selected)
	if len(selected) > 0 && reason == "no-candidates" {
		reason = ""
	}
	finish(candidates, selected, reason)
	toolkit := s.frontendToolkitEvidence(query, mergeReferences(local, candidates))
	return mergeReferences(toolkit, preferred, leadResearchEvidence(query, selected), local, selected), usage
}

func (s *server) frontendToolkitEvidence(query string, candidates []reference) []reference {
	// A follow-up sentence can name another project solely to rule it out.
	// Prefer first-party dependency facts for the subject of the actual question.
	if end := strings.IndexAny(query, "?？"); end >= 0 {
		query = query[:end]
	}
	if !frontendToolkitQuery.MatchString(query) {
		return nil
	}
	subjects := s.projects.named(query)
	if len(subjects) != 1 {
		return nil
	}
	document := stackID(subjects[0].Name)
	for _, candidate := range candidates {
		path := strings.ToLower(candidate.Locator)
		if candidate.DocumentID == document && strings.Contains(path, "front") && strings.HasSuffix(path, "package.json") && stackEvidence(candidate) {
			return []reference{candidate}
		}
	}
	return nil
}

func (s *server) modelResearch(ctx context.Context, query, level string, local, candidates []reference, named []project) ([]reference, string) {
	deadline, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	// 研究模型看到的本地上下文、搜索预览和读取结果使用同一份英文副本。
	local = s.englishReferences(deadline, slices.Clone(local))
	candidates = s.englishReferences(deadline, slices.Clone(candidates))
	ids, err := s.runResearch(deadline, query, local, candidates, named, level)
	switch {
	case errors.Is(deadline.Err(), context.DeadlineExceeded):
		return nil, "timeout"
	case deadline.Err() != nil:
		return nil, "canceled"
	case err != nil:
		return nil, "model-error"
	}

	byID := make(map[string]reference, len(candidates))
	for _, candidate := range candidates {
		byID[candidate.ID] = candidate
	}
	var selected []reference
	for _, id := range ids {
		if candidate, ok := byID[id]; ok && substantive(candidate) {
			selected = append(selected, candidate)
		}
	}
	selected = novelReferences(local, selected)
	if len(selected) == 0 {
		return nil, "no-selection"
	}
	return selected, ""
}

func (s *server) recordResearch(usage researchUsage) {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	s.mu.Lock()
	s.research.Invocations++
	s.research.LastRunAt, s.research.Last = &now, &usage
	s.research.TotalSelectedChunks += usage.SelectedChunks
	s.research.TotalSelectedChars += usage.SelectedChars
	s.research.MaxSelectedChunks = max(s.research.MaxSelectedChunks, usage.SelectedChunks)
	s.research.MaxSelectedChars = max(s.research.MaxSelectedChars, usage.SelectedChars)
	s.research.BySource[usage.Source]++
	if usage.FallbackReason != nil {
		s.research.Fallbacks++
	}
	if usage.ToolChainCompleted != nil && *usage.ToolChainCompleted {
		s.research.CompletedToolChains++
	}
	s.mu.Unlock()
	encoded, _ := json.Marshal(usage)
	log.Printf("[reference-agent] research_complete %s", encoded)
}

func mergeReferences(groups ...[]reference) []reference {
	result := []reference{}
	seen := make(map[string]bool)
	for _, group := range groups {
		for _, chunk := range group {
			if !seen[chunk.ID] {
				seen[chunk.ID] = true
				result = append(result, chunk)
			}
		}
	}
	return result
}

func referenceOwner(chunk reference) string {
	if slug, ok := strings.CutPrefix(chunk.DocumentID, "generated-"); ok {
		owner, _, _ := strings.Cut(slug, ".")
		return owner
	}
	if chunk.DocumentID == "projects" || chunk.DocumentID == "project-further" {
		return strings.ToLower(entryName(chunk.Locator))
	}
	if repo := repoParts(chunk.URL); len(repo) >= 2 {
		return strings.ToLower(repo[1])
	}
	return ""
}

func snapshotCandidates(query string, corpus []reference, named []project) []reference {
	if liveOnly.MatchString(query) {
		return nil
	}
	terms := slices.DeleteFunc(queryTokens(query), func(term string) bool { return utf16Length(term) <= 1 })
	if len(terms) == 0 {
		return nil
	}
	type rankedItem struct {
		chunk reference
		owner string
		score float64
	}
	var index, ranked []rankedItem
	frequencies := make(map[string]int)
	for _, chunk := range corpus {
		owner := referenceOwner(chunk)
		if owner == "" {
			continue
		}
		index = append(index, rankedItem{chunk: chunk, owner: owner})
		for _, term := range terms {
			if slices.Contains(chunk.Tokens, term) {
				frequencies[term]++
			}
		}
	}
	for _, item := range index {
		if !substantive(item.chunk) {
			continue
		}
		matched, rare := 0, false
		for _, term := range terms {
			if slices.Contains(item.chunk.Tokens, term) {
				matched++
				rare = rare || utf16Length(term) >= 4 && frequencies[term] <= 16
				item.score += math.Log1p(float64(len(index)) / float64(1+frequencies[term]))
			}
		}
		if matched >= 2 || rare {
			ranked = append(ranked, item)
		}
	}
	slices.SortStableFunc(ranked, func(a, b rankedItem) int { return cmp.Compare(b.score, a.score) })
	var chosen []reference
	if len(named) == 0 {
		for _, entry := range ranked[:min(6, len(ranked))] {
			chosen = append(chosen, entry.chunk)
		}
		return chosen
	}
	lanes := make(map[string][]reference)
	for _, item := range ranked {
		if len(lanes[item.owner]) < 3 {
			lanes[item.owner] = append(lanes[item.owner], item.chunk)
		}
	}
	for position := 0; position < 3; position++ {
		for _, item := range named {
			if candidates := lanes[strings.ToLower(item.Name)]; len(candidates) > position && len(chosen) < 6 {
				chosen = append(chosen, candidates[position])
			}
		}
	}
	return chosen
}

var detailedResearch = regexp.MustCompile(`(?i)哪几|哪些|分别|各自|哪一步|步骤|清单|名单|优先级|结局|roadmap|阶段|第二因子|七步|几步|routing priority|bootstrap wizard|enumerate`)
var numberedRange = regexp.MustCompile(`(?i)\b([a-z]{1,3})(\d{1,2})\s*(?:[-–—~～]|至|到|to)\s*(?:([a-z]{1,3}))?(\d{1,2})\b`)

func novelReferences(existing, candidates []reference) []reference {
	seen := make(map[string]bool, len(existing)+len(candidates))
	for _, chunk := range existing {
		seen[strings.Join(strings.Fields(chunk.Content), " ")] = true
	}
	var result []reference
	for _, chunk := range candidates {
		key := strings.Join(strings.Fields(chunk.Content), " ")
		if !seen[key] && substantive(chunk) {
			seen[key] = true
			result = append(result, chunk)
		}
	}
	return result
}

func selectResearchEvidence(question, lookup string, local, candidates []reference, named []project) []reference {
	ranked := rankEvidence(lookup, candidates)
	positions := make(map[string]int, len(ranked))
	for i, item := range ranked {
		positions[item.ID] = i + 1
	}
	comparison := comparisonQuery.MatchString(question)
	detailed := detailedResearch.MatchString(question)
	markers := rangeTerms(question)
	limit, perDocument := 4, 2
	if detailed {
		limit, perDocument = 6, 3
	}
	if len(markers) > 0 {
		limit = min(max(8, len(markers)), maxReferenceChunks)
		perDocument = limit
	}

	var selected []reference
	seen := make(map[string]bool)
	counts := make(map[string]int)
	add := func(item reference) {
		selected = append(selected, item)
		seen[item.ID] = true
		counts[item.DocumentID]++
	}
	if comparison {
		// Balance named subjects before filling remaining slots by relevance.
		// If no passage matches the comparison topic, keep an existing local
		// description for that subject instead of adding an arbitrary document.
		for _, project := range named {
			if len(selected) == limit {
				break
			}
			owner := strings.ToLower(project.Name)
			for _, item := range ranked {
				if referenceOwner(item) == owner && !seen[item.ID] && counts[item.DocumentID] < perDocument {
					add(item)
					break
				}
			}
		}
	}
	type passage struct {
		reference
		topics    []string
		headings  []string
		pathScore int
		score     float64
		pathOnly  bool
	}
	covered := make(map[string]bool)
	terms := queryTokens(lookup)
	if len(markers) > 0 {
		terms = markers
	} else {
		for _, item := range local {
			for _, token := range passageTokens(item) {
				covered[token] = true
			}
		}
	}
	wanted := make(map[string]bool, len(terms))
	for _, term := range terms {
		wanted[term] = true
	}
	var pool []passage
	for _, item := range candidates {
		position := positions[item.ID]
		pathScore := documentationPriority(question, item.URL)
		var headings []string
		if len(markers) > 0 {
			headings = queryTokens(item.Locator)
		}
		if position == 0 && !(detailed && pathScore > 0) &&
			!slices.ContainsFunc(headings, func(heading string) bool { return wanted[heading] }) {
			continue
		}
		tokens := passageTokens(item)
		var topics []string
		for _, token := range tokens {
			if wanted[token] && !slices.Contains(topics, token) {
				topics = append(topics, token)
			}
		}
		score := float64(pathScore) / 35
		if position > 0 {
			score += 2 / math.Sqrt(float64(position))
		}
		pool = append(pool, passage{reference: item, topics: topics, headings: headings, pathScore: pathScore, score: score, pathOnly: position == 0})
	}
	// Give explicit numbered headings their own coverage before ranking prose
	// that merely mentions the markers. Keep room for each heading and excerpt.
	for _, marker := range markers {
		if len(selected) >= limit {
			break
		}
		if slices.ContainsFunc(selected, func(item reference) bool {
			return slices.Contains(queryTokens(item.Locator), marker)
		}) {
			continue
		}
		best := -1
		for index, item := range pool {
			if !seen[item.ID] && slices.Contains(item.headings, marker) &&
				(best < 0 || item.pathScore > pool[best].pathScore ||
					item.pathScore == pool[best].pathScore && item.score > pool[best].score) {
				best = index
			}
		}
		if best >= 0 {
			item := pool[best].reference
			size := max(160, maxReferenceContextChars/(len(markers)+1)-120)
			tokens := max(40, maxReferenceContextTokens/(len(markers)+1)-40)
			item.Content = fitReferenceText(item.Content, size, tokens)
			add(item)
		}
	}
	for _, item := range selected {
		for _, token := range passageTokens(item) {
			covered[token] = true
		}
	}
	for len(selected) < limit {
		best, bestScore := -1, 0.0
		for i, item := range pool {
			if seen[item.ID] || counts[item.DocumentID] >= perDocument || item.pathOnly && counts[item.DocumentID] > 0 {
				continue
			}
			novel := 0
			for _, topic := range item.topics {
				if !covered[topic] {
					novel++
				}
			}
			score := item.score + .2*float64(min(novel, 5))
			if len(markers) > 0 {
				score += float64(novel)
			}
			if score > bestScore {
				best, bestScore = i, score
			}
		}
		if best < 0 {
			break
		}
		item := pool[best]
		add(item.reference)
		for _, topic := range item.topics {
			covered[topic] = true
		}
	}
	if len(markers) > 0 {
		// Put numbered sections in the user's requested order. A passage
		// whose heading names a milestone is stronger than a passing mention.
		markerOrder := func(item reference) int {
			heading := queryTokens(item.Locator)
			for i, marker := range markers {
				if slices.Contains(heading, marker) {
					return i
				}
			}
			return len(markers)
		}
		slices.SortStableFunc(selected, func(a, b reference) int {
			return cmp.Compare(markerOrder(a), markerOrder(b))
		})
	}
	return selected
}

func leadResearchEvidence(question string, selected []reference) []reference {
	if len(rangeTerms(question)) > 0 {
		return selected
	}
	if detailedResearch.MatchString(question) {
		return selected[:min(2, len(selected))]
	}
	return nil
}
