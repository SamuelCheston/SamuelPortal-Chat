package portal

import (
	"cmp"
	"context"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

var architectureDetail = regexp.MustCompile(`(?i)哪几|哪些|分别|各自|哪一步|具体|步骤|流程|优先级|机制|原理|细节|怎么|如何|技术栈|用什么|roadmap|结局|第二因子|清单|名单|入口|架构|配置|architecture|configuration|mechanism|how does`)
var mixedCase = regexp.MustCompile(`[a-z][A-Z]`)
var compactTerm = regexp.MustCompile(`[^a-z0-9]`)
var documentationPath = regexp.MustCompile(`(?i)\.(?:md|mdx|txt)$`)
var promptInputBudgetQuery = regexp.MustCompile(`(?i)(?:系统提示|提示词|上下文).{0,16}(?:为什么.{0,5}[重长大]|太[重长大]|占.{0,5}token)|\b(?:prompt|context)\b.{0,24}\b(?:too long|so large|so long|so heavy|token budget)\b`)
var commonWords = strings.Fields("what which this that these those portal project projects explain english can you your start with should please tell about and the for how why is are was were does did have has from into they them there here ios android app apps mobile windows linux macos")
var externalProducts = strings.Fields("kubernetes redis docker postgresql mysql mongodb sqlite nginx kafka rabbitmq elasticsearch prometheus grafana memcached linux ubuntu debian centos terraform ansible helm istio github gitlab jenkins")

var evidenceTopics = []struct {
	question *regexp.Regexp
	path     *regexp.Regexp
	terms    string
}{
	{regexp.MustCompile(`(?i)系统提示|上下文|工具|context|token|prompt|tool|schema`),
		regexp.MustCompile(`(?i)context|token|prompt|tool|config|troubleshoot|feature`), "context token prompt tool schema history system"},
	{regexp.MustCompile(`(?i)结局|ending`), regexp.MustCompile(`(?i)story|ending|good-end`), "ending good information rebellion time 共证 越岭 无人裁决"},
	{regexp.MustCompile(`(?i)七步|向导|初始化|bootstrap|wizard|setup`),
		regexp.MustCompile(`(?i)wizard|bootstrap|setup|init|config`), "wizard bootstrap setup initialization preflight"},
	{regexp.MustCompile(`(?i)路由|优先级|房号|routing|priority`), regexp.MustCompile(`(?i)routing|room|code|route`), "routing priority prefix default preregister"},
	{regexp.MustCompile(`(?i)roadmap|里程碑|阶段|m[0-7]`), regexp.MustCompile(`(?i)roadmap|milestone`), "roadmap milestone"},
	{regexp.MustCompile(`(?i)第二因子|认证|账号|auth|factor|2fa|security`),
		regexp.MustCompile(`(?i)account|auth|factor|second|security`), "second factor totp webauthn recovery email"},
}

func evidenceTerms(query string) string {
	var terms []string
	for _, topic := range evidenceTopics {
		if topic.question.MatchString(query) {
			terms = append(terms, strings.Fields(topic.terms)...)
		}
	}
	terms = append(terms, rangeTerms(query)...)
	return strings.Join(uniqueStrings(terms, strings.ToLower), " ")
}

func rangeTerms(query string) []string {
	var terms []string
	for _, match := range numberedRange.FindAllStringSubmatch(query, -1) {
		prefix := strings.ToLower(match[1])
		if match[3] != "" && !strings.EqualFold(prefix, match[3]) {
			continue
		}
		from, _ := strconv.Atoi(match[2])
		end, _ := strconv.Atoi(match[4])
		if from <= end && end-from <= 12 {
			for value := from; value <= end; value++ {
				terms = append(terms, prefix+strconv.Itoa(value))
			}
		}
	}
	return uniqueStrings(terms, strings.ToLower)
}

func compactName(value string) string {
	return compactTerm.ReplaceAllString(strings.ToLower(value), "")
}

func externalEntity(query string, named []project, local []reference) string {
	if len(named) != 0 || ambiguousQuery.MatchString(strings.TrimSpace(query)) || portfolioQuery.MatchString(query) ||
		identityQuery.MatchString(query) || siteInfoQuery.MatchString(query) {
		return ""
	}
	var terms []string
	end := -1
	for _, indices := range latinTerm.FindAllStringIndex(query, -1) {
		term := query[indices[0]:indices[1]]
		norm := strings.ToLower(term)
		proper := len(term) > 1 && !slices.Contains(commonWords, norm) &&
			(term != norm && term[0] != norm[0] || strings.ContainsAny(term, "-_") || mixedCase.MatchString(term))
		if !proper {
			if len(terms) > 0 {
				break
			}
			continue
		}
		if end >= 0 && strings.TrimSpace(query[end:indices[0]]) != "" {
			break
		}
		terms = append(terms, norm)
		end = indices[1]
	}
	if len(terms) == 0 {
		for _, term := range queryTokens(query) {
			switch term {
			case "k8s":
				term = "kubernetes"
			case "postgres":
				term = "postgresql"
			}
			if slices.Contains(externalProducts, term) {
				terms = append(terms, term)
			}
		}
	}
	terms = uniqueStrings(terms, strings.ToLower)
	if len(terms) == 0 {
		return ""
	}
	full := strings.Join(terms, " ")
	for _, item := range local {
		if len(terms) == 1 && slices.Contains(item.Tokens, terms[0]) {
			return ""
		}
		identity := item.Title + " " + item.Locator + " " + item.URL
		if len(terms) > 1 && strings.Contains(compactName(identity), compactName(full)) {
			return ""
		}
	}
	return full
}

func scopeExternal(chunks []reference, entity string) []reference {
	key := compactName(entity)
	var scoped []reference
	for _, item := range chunks {
		pieces := repoParts(item.URL)
		if len(pieces) >= 2 && (strings.Contains(compactName(pieces[1]), key) || strings.Contains(compactName(pieces[0]), key)) {
			scoped = append(scoped, item)
		}
	}
	return scoped
}

func (s *server) proactiveDocuments(ctx context.Context, query string, named []project, external string, candidates []reference) []reference {
	ctx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()
	var repos []string
	add := func(address string) {
		if parts := repoParts(address); len(parts) >= 2 {
			key := strings.Join(parts[:2], "/")
			if len(repos) < 2 && !slices.Contains(repos, key) {
				repos = append(repos, key)
			}
		}
	}
	for _, item := range named {
		add(item.Repository)
	}
	if external != "" {
		scoped := scopeExternal(candidates, external)
		slices.SortStableFunc(scoped, func(a, b reference) int {
			return cmp.Compare(strings.Count(strings.ToLower(b.URL), "docs"), strings.Count(strings.ToLower(a.URL), "docs"))
		})
		for _, item := range scoped {
			parts := repoParts(item.URL)
			if compactName(parts[0]) == compactName(external) {
				add("https://github.com/" + parts[0] + "/docs")
				add(item.URL)
				break
			}
		}
		for _, item := range scoped {
			add(item.URL)
		}
	}
	if len(repos) == 0 {
		return nil
	}

	var tasks sync.WaitGroup
	groups := make([][]reference, len(repos))
	for i, repository := range repos {
		tasks.Go(func() { groups[i] = s.repositoryDocuments(ctx, query, repository) })
	}
	tasks.Wait()
	return mergeReferences(groups...)
}

func (s *server) promptInputEvidence(ctx context.Context, query, external string) ([]reference, bool) {
	if compactName(external) != "openwebui" || !promptInputBudgetQuery.MatchString(query) || freshQuery.MatchString(query) {
		return nil, false
	}
	const docs = "https://github.com/open-webui/docs/blob/baa33de956196520e28c79cd130c396d4fd77cd7/docs/"
	sources := []remoteSource{
		{URL: docs + "features/tools/built-in-tools.md", Title: "Open WebUI built-in tool definitions", Focus: []string{"every request from the chat interface carries the definitions"}},
		{URL: docs + "features/tools/index.mdx", Title: "Open WebUI tool search", Focus: []string{"with many tools enabled, their definitions"}},
		{URL: docs + "troubleshooting/slow-or-cut-off.mdx", Title: "Open WebUI prompt length and history", Focus: []string{"every message sends the whole conversation", "open webui's built-in fix summarizes"}},
		{URL: docs + "features/models/prompt-caching.mdx", Title: "Open WebUI prompt caching and RAG", Focus: []string{"retrieves file and knowledge chunks"}},
		{URL: docs + "features/models/model-settings.mdx", Title: "Open WebUI background model tasks", Focus: []string{"open webui makes small model calls in the background"}},
	}
	groups := make([][]reference, len(sources))
	var tasks sync.WaitGroup
	for index, source := range sources {
		tasks.Go(func() { groups[index], _ = s.acquireSource(ctx, source, false) })
	}
	tasks.Wait()
	failures := 0
	for i, source := range sources {
		if len(groups[i]) < len(source.Focus) {
			failures++
		}
	}
	refs := mergeReferences(groups...)
	s.recordRemote(refs, failures, 0, "")
	return refs, failures == 0
}

func (s *server) repositoryDocuments(ctx context.Context, query, repository string) []reference {
	base := "/repos/" + repository
	var metadata struct {
		Branch string `json:"default_branch"`
	}
	if err := s.githubJSON(ctx, base, &metadata); err != nil || metadata.Branch == "" {
		return nil
	}
	var tree struct {
		Truncated bool
		Tree      []struct{ Path, Type string }
	}
	if err := s.githubJSON(ctx, base+"/git/trees/"+githubPath(metadata.Branch)+"?recursive=1", &tree); err != nil {
		return nil
	}
	type match struct {
		path  string
		score int
	}
	var docs []match
	terms := strings.Fields(evidenceTerms(query))
	for _, file := range tree.Tree {
		name := strings.ToLower(file.Path)
		if file.Type != "blob" || !documentationPath.MatchString(name) ||
			strings.Contains(name, "node_modules/") || strings.Contains(name, "vendor/") {
			continue
		}
		score := documentationPriority(query, name)
		for _, topic := range evidenceTopics {
			if topic.question.MatchString(query) && topic.path.MatchString(name) {
				score += 10
			}
		}
		for _, term := range terms {
			if strings.Contains(name, term) {
				score += 3
			}
		}
		if score == 0 && len(terms) > 0 {
			continue
		}
		if strings.HasPrefix(name, "docs/") || strings.HasPrefix(name, "knowledge/") {
			score += 6
		}
		if strings.HasSuffix(name, "readme.md") {
			score++
		}
		docs = append(docs, match{path: file.Path, score: score})
	}
	slices.SortStableFunc(docs, func(a, b match) int {
		return cmp.Or(cmp.Compare(b.score, a.score), strings.Compare(a.path, b.path))
	})
	docs = docs[:min(len(docs), 12)]
	slots := make(chan struct{}, 3)
	groups := make([][]reference, len(docs))
	var workers sync.WaitGroup
	for index, doc := range docs {
		workers.Go(func() {
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			case <-ctx.Done():
				return
			}
			address := "https://github.com/" + repository + "/blob/" + githubPath(metadata.Branch) + "/" + githubPath(doc.path)
			groups[index], _ = s.acquireSource(ctx, remoteSource{URL: address, Title: repository + "/" + doc.path, Context: evidenceTerms(query)}, freshQuery.MatchString(query))
		})
	}
	workers.Wait()
	return mergeReferences(groups...)
}

var documentationCues = []struct {
	question *regexp.Regexp
	path     *regexp.Regexp
	weight   int
}{
	{regexp.MustCompile(`(?i)好结局|good endings?`), regexp.MustCompile(`(?i)good-endings?\.md$`), 40},
	{regexp.MustCompile(`(?i)好结局|good endings?`), regexp.MustCompile(`(?i)/good-endings?/`), 10},
	{regexp.MustCompile(`(?i)第二因子|2fa|second factor`), regexp.MustCompile(`(?i)second[-_ ]factors?|2fa`), 25},
	{regexp.MustCompile(`(?i)七步|向导|wizard|bootstrap`), regexp.MustCompile(`(?i)bootstrap.*wizard|wizard.*bootstrap`), 25},
	{regexp.MustCompile(`(?i)roadmap|里程碑|阶段`), regexp.MustCompile(`(?i)(?:^|/)roadmap\.md$`), 20},
	{regexp.MustCompile(`(?i)路由优先级|routing priority|房号`), regexp.MustCompile(`(?i)room[-_ ]code.*rout`), 20},
	{regexp.MustCompile(`(?i)系统提示|system prompt`), regexp.MustCompile(`(?i)context[-_ ]length|context[-_ ]window|prompt|tool[-_ ]calling`), 18},
}

func documentationPriority(query, path string) int {
	score := 0
	for _, cue := range documentationCues {
		if cue.question.MatchString(query) && cue.path.MatchString(path) {
			score += cue.weight
		}
	}
	return score
}
