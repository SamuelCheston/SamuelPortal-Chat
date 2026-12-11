package portal

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

type project struct {
	Name       string
	Repository string
	Aliases    []string
	pattern    *regexp.Regexp
}

type ecosystem struct {
	Section  string
	Pattern  string
	Projects []string
	Required []string
	pattern  *regexp.Regexp
}

type projectsConfig struct {
	Version    int
	Projects   []project
	Ecosystems []ecosystem
}

func loadProjects(root string) (projectsConfig, error) {
	raw, err := os.ReadFile(filepath.Join(root, "content", "config", "projects.json"))
	if err != nil {
		return projectsConfig{}, err
	}
	var config projectsConfig
	if err := json.Unmarshal(raw, &config); err != nil {
		return projectsConfig{}, err
	}
	if config.Version != 1 {
		return projectsConfig{}, fmt.Errorf("unsupported projects config version %d", config.Version)
	}
	for i := range config.Projects {
		project := &config.Projects[i]
		project.pattern = namePattern(append([]string{project.Name}, project.Aliases...), "a-z0-9")
	}
	for i := range config.Ecosystems {
		item := &config.Ecosystems[i]
		// The MatchCore rule is a boolean match. Consuming the next character
		// gives the same result as the catalog's negative lookahead.
		pattern := strings.ReplaceAll(item.Pattern, "(?![a-z-])", "(?:[^a-z-]|$)")
		item.pattern, err = regexp.Compile("(?i)" + pattern)
		if err != nil {
			return projectsConfig{}, fmt.Errorf("compile ecosystem %q: %w", item.Section, err)
		}
	}
	return config, nil
}

func namePattern(names []string, boundary string) *regexp.Regexp {
	quoted := make([]string, len(names))
	for index, name := range names {
		quoted[index] = regexp.QuoteMeta(name)
	}
	return regexp.MustCompile("(?i)(^|[^" + boundary + "])(?:" + strings.Join(quoted, "|") + ")([^" + boundary + "]|$)")
}

func (c projectsConfig) named(query string) []project {
	var matches []project
	for _, item := range c.Projects {
		if item.pattern.MatchString(query) {
			matches = append(matches, item)
		}
	}
	return matches
}

var healthQuery = regexp.MustCompile(`(?i)(?:^|[^\w/])(?:app/api/health/route\.ts|/api/health)(?:$|[^\w/-])`)
var followUpQuery = regexp.MustCompile(`(?i)^(它|它们|这个|那个|其|这时候|那时候|什么时候|何时|呢\b|when\b|what about|tell me more)`)
var siteInfoQuery = regexp.MustCompile(`(?i)隐私|对话(历史|记录|数据)|聊天(历史|记录)|历史(保存|存储|记录)|保存在哪|存在哪|清空对话|导出对话|api ?密钥|密钥.{0,6}(保存|存储)|浏览器(历史|存储|本地)|privacy|conversation (?:history|data)|browser (?:history|storage)|api key`)
var timelineQuery = regexp.MustCompile(`(?i)改名|更名|何时|什么时候|历史|rename|rebrand|when`)
var armorialHistory = regexp.MustCompile(`(?i)hrpauth|armorial`)
var projectHistory = regexp.MustCompile(`(?i)ha-contract|ha-services|hrpauth-spigot|rw-hps|samuelportal`)
var portfolioQuery = regexp.MustCompile(`(?i)(有哪些|有什么).{0,8}(作品|项目)|(作品|项目).{0,4}(有哪些|哪些)|作品集|项目列表|(?:全部|所有|完整).{0,4}(作品|项目)|列出.{0,12}(作品|项目)|portfolio|what (?:are your projects|projects do you have|work do you do)|which projects do you have|tell me about your work|个人门户|这个门户|本门户|本站|这个网站|公开分享|做过(什么|哪些)|哪些主题|主题和内容|this (?:personal )?portal|this site|what topics|topics and projects|worth exploring|what have you (?:built|made|done)`)
var navigationQuery = regexp.MustCompile(`(?i)文档入口|资料入口|文档导航|资料导航|仓库地址|从哪里(看|找|进入)|哪里可以看|docs? (?:index|entry)|where (?:can i|do i) find|repositories`)
var conceptQuery = regexp.MustCompile(`(?i)生态|组合|配合|怎么|如何|哪些|哪个|make up|fit together|work with`)
var listQuery = regexp.MustCompile(`(?i)全部|完整|所有|清单|列出|\bevery\b|\ball\b|full list`)
var formerProject = regexp.MustCompile(`(?i)\s*[（(][^）)]*[）)]\s*$`)
var formerName = regexp.MustCompile(`(?i)[（(](?:原|formerly)\s*([^）)]+)[）)]`)
var stackSource = regexp.MustCompile(`\(from [^)]+\)`)
var stackFact = regexp.MustCompile(`(?im)^\s*-\s*(?:Runtime|Language|Frameworks|Key dependencies|Build tooling):.*$`)
var slugSeparator = regexp.MustCompile(`[^a-z0-9]+`)
var latinTerm = regexp.MustCompile(`[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*`)
var componentMappings = []string{"frontend", "backend", "desktop", "client", "webui", "cli"}

var sections = map[string][][2]string{
	"welcome": {{"Privacy and conversation history", "隐私与对话历史"}},
	"history": {{"Armorial rename timeline", "Armorial 品牌时间线"}, {"Renamed projects", "其他名称沿革"}},
	"projects": {
		{"Project map", "作品总览"}, {"Complete project list", "完整项目清单"},
		{"Project documentation entry", "项目文档入口"}, {"Samuel's projects: per-project notes", "Samuel 的项目目录"},
	},
	"ecosystems": {
		{"What MatchCore is", "MatchCore 全景"}, {"What MatchCore is", "MatchCore 生态全景"},
		{"Identity and skin chain", "Armorial 身份生态"}, {"Identity and skin chain", "Minecraft 皮肤站"},
		{"Design system and front-end assembly", "设计系统与前端装配"},
		{"Minecraft authentication and migration", "Minecraft 认证与账号迁移"},
		{"Rusted Warfare and matchmaking chain", "MatchCoreArena 与 Rusted Warfare"},
		{"Deployment, contracts and release chain", "部署、制品与运维"},
		{"Portals, documentation and games", "门户、文档与模拟游戏"},
	},
}

func sectionNames(document, locator string) []string {
	for _, names := range sections[document] {
		if locator == names[0] || locator == names[1] {
			return names[:]
		}
	}
	return []string{locator}
}

func findSection(chunks []reference, document, locator string) reference {
	for _, name := range sectionNames(document, locator) {
		for _, item := range chunks {
			if item.DocumentID == document && item.Locator == name {
				return item
			}
		}
	}
	return reference{}
}

func focusedReference(query string, chunks []reference) reference {
	switch {
	case healthQuery.MatchString(query):
		return findSection(chunks, "portal", "Health endpoint response")
	case spoilerFree(query):
		return findSection(chunks, "project-further", "Ending count and acceptance coverage")
	}
	return reference{}
}

func mapQuery(query string, config projectsConfig) (string, []string) {
	var terms, matched []string
	for _, item := range config.Projects {
		for _, alias := range item.Aliases {
			if namePattern([]string{alias}, "a-z0-9_-").MatchString(query) {
				terms = append(terms, item.Name)
				matched = append(matched, "project-alias:"+alias)
			}
		}
	}
	component := false
	for _, rule := range queryMappings {
		component = component || slices.Contains(componentMappings, rule.id) && rule.pattern.MatchString(query)
	}
	for _, rule := range queryMappings {
		if (!component || rule.id != "technology-stack") && rule.pattern.MatchString(query) {
			terms = append(terms, strings.Fields(rule.terms)...)
			matched = append(matched, rule.id)
		}
	}
	if len(matched) == 0 {
		return query, nil
	}
	stop := strings.Fields("a an and are as at be by can do does for from how in is it me of on or please tell that the this to what when where which who why with you your")
	for _, token := range latinTerm.FindAllString(query, -1) {
		if len(token) > 1 && !slices.Contains(stop, strings.ToLower(token)) {
			terms = append(terms, token)
		}
	}
	return strings.Join(uniqueStrings(terms, strings.ToLower), " "), matched
}

func uniqueStrings(values []string, normalize func(string) string) []string {
	var unique []string
	seen := make(map[string]bool)
	for _, value := range values {
		key := normalize(value)
		if !seen[key] {
			seen[key] = true
			unique = append(unique, value)
		}
	}
	return unique
}

func queryTokens(query string) []string {
	return uniqueStrings(tokenize(query), func(value string) string { return value })
}

func coverage(query string, chunk reference) float64 {
	terms := queryTokens(query)
	if len(terms) == 0 {
		return 0
	}
	matches := 0
	for _, term := range terms {
		if slices.Contains(chunk.Tokens, term) {
			matches++
		}
	}
	return float64(matches) / float64(len(terms))
}

func rankReferences(query string, chunks []reference) []reference {
	terms := queryTokens(query)
	if len(terms) == 0 || len(chunks) == 0 {
		return nil
	}
	total := 0
	frequencies := make(map[string]int)
	for _, chunk := range chunks {
		total += len(chunk.Tokens)
		for _, term := range terms {
			if slices.Contains(chunk.Tokens, term) {
				frequencies[term]++
			}
		}
	}
	average := float64(max(total, len(chunks))) / float64(len(chunks))
	type match struct {
		chunk reference
		score float64
	}
	scores := make([]match, 0, len(chunks))
	best := 0.0
	for _, chunk := range chunks {
		score := 0.0
		for _, term := range terms {
			frequency := 0.0
			for _, token := range chunk.Tokens {
				if token == term {
					frequency++
				}
			}
			count := frequencies[term]
			idf := math.Log(1 + (float64(len(chunks)-count)+0.5)/(float64(count)+0.5))
			length := frequency + 1.5*(.25+.75*float64(len(chunk.Tokens))/average)
			score += idf * frequency * 2.5 / length
		}
		best = max(best, score)
		scores = append(scores, match{chunk, score})
	}
	slices.SortStableFunc(scores, func(a, b match) int { return cmp.Compare(b.score, a.score) })
	var ranked []reference
	for _, score := range scores {
		if score.score < max(.2, best*.2) {
			break
		}
		ranked = append(ranked, score.chunk)
	}
	return ranked
}

func entryName(locator string) string {
	return strings.TrimSpace(formerProject.ReplaceAllString(locator, ""))
}

func findProject(chunks []reference, document, target string) reference {
	for _, chunk := range chunks {
		if chunk.DocumentID == document && strings.EqualFold(entryName(chunk.Locator), entryName(target)) {
			return chunk
		}
	}
	return reference{}
}

func projectDetails(query string, chunks []reference) []reference {
	var details []reference
	for _, chunk := range chunks {
		if chunk.DocumentID != "project-further" || chunk.Locator == "Samuel 项目进一步参考" ||
			chunk.Locator == "Samuel's projects: further reference" {
			continue
		}
		names := []string{entryName(chunk.Locator)}
		if match := formerName.FindStringSubmatch(chunk.Locator); match != nil {
			names = append(names, strings.TrimSpace(match[1]))
		}
		if namePattern(names, "a-z0-9").MatchString(query) {
			details = append(details, chunk)
		}
	}
	return details
}

func stackID(project string) string {
	return "generated-" + strings.Trim(slugSeparator.ReplaceAllString(strings.ToLower(project), "-"), "-") + ".stack"
}

func isStack(chunk reference) bool {
	return strings.HasPrefix(chunk.DocumentID, "generated-") && strings.HasSuffix(chunk.DocumentID, ".stack")
}

func stackEvidence(chunk reference) bool {
	return isStack(chunk) && stackSource.MatchString(chunk.Content)
}

func projectStack(chunks []reference, document string) []reference {
	var all, evidence []reference
	for _, chunk := range chunks {
		if chunk.DocumentID == document {
			all = append(all, chunk)
			if stackEvidence(chunk) {
				evidence = append(evidence, chunk)
			}
		}
	}
	if len(evidence) > 0 {
		return evidence
	}
	return all
}

func primaryStack(chunks []reference) reference {
	order := strings.Fields("package.json go.mod cargo.toml pyproject.toml composer.json requirements.txt pom.xml build.gradle build.gradle.kts cmakelists.txt makefile dockerfile containerfile")
	rank := func(chunk reference) int {
		index := slices.Index(order, strings.ToLower(path.Base(chunk.Locator)))
		if index < 0 {
			index = len(order)
		}
		return index
	}
	facts := func(chunk reference) int {
		count := 0
		for _, fact := range stackFact.FindAllString(chunk.Content, -1) {
			if !strings.Contains(strings.ToLower(fact), "not declared") {
				count++
			}
		}
		return count
	}
	if len(chunks) == 0 {
		return reference{}
	}
	return slices.MinFunc(chunks, func(left, right reference) int {
		return cmp.Or(cmp.Compare(facts(right), facts(left)),
			cmp.Compare(strings.Count(left.Locator, "/"), strings.Count(right.Locator, "/")), cmp.Compare(rank(left), rank(right)))
	})
}

func licenseEvidence(chunks []reference) []reference {
	families := []string{"GNU AFFERO GENERAL PUBLIC LICENSE", "GENERAL PUBLIC LICENSE", "MIT LICENSE", "APACHE LICENSE", "MOZILLA PUBLIC LICENSE", "BSD"}
	documents := []string{"generated-armorial-core.license", "generated-bedwarsrel-mca.license", "generated-samuelcheston.license"}
	for _, chunk := range chunks {
		if strings.HasPrefix(chunk.DocumentID, "generated-") && strings.HasSuffix(chunk.DocumentID, ".license") && !slices.Contains(documents, chunk.DocumentID) {
			documents = append(documents, chunk.DocumentID)
		}
	}
	seen := make(map[string]bool)
	var result []reference
	for _, document := range documents {
		for _, chunk := range chunks {
			if chunk.DocumentID != document {
				continue
			}
			family := ""
			for _, item := range families {
				if strings.Contains(strings.ToUpper(chunk.Content), item) {
					family = item
					break
				}
			}
			if family != "" {
				if !seen[family] {
					result = append(result, chunk)
					seen[family] = true
				}
				break
			}
		}
		if len(result) >= 4 {
			break
		}
	}
	return result
}

func hasCJK(text string) bool {
	for _, char := range text {
		if unicode.Is(unicode.Han, char) {
			return true
		}
	}
	return false
}

func retrieve(query string, chunks []reference, config projectsConfig) []reference {
	if focus := focusedReference(query, chunks); focus.ID != "" {
		return []reference{focus}
	}
	var route *ecosystem
	for i := range config.Ecosystems {
		if config.Ecosystems[i].pattern.MatchString(query) {
			route = &config.Ecosystems[i]
			break
		}
	}
	projects := config.named(query)
	details := projectDetails(query, chunks)
	var timeline string
	if timelineQuery.MatchString(query) {
		switch {
		case armorialHistory.MatchString(query):
			timeline = "Armorial rename timeline"
		case projectHistory.MatchString(query):
			timeline = "Renamed projects"
		}
	}
	var selected []reference
	seen := make(map[string]bool)
	add := func(item reference) {
		if item.ID != "" && !seen[item.ID] {
			selected = append(selected, item)
			seen[item.ID] = true
		}
	}
	section := func(document, name string) { add(findSection(chunks, document, name)) }
	projectEntry := func(name string) { add(findProject(chunks, "projects", name)) }
	projectDoc := func(name string) { add(findProject(chunks, "project-further", name)) }
	identity := func() {
		for _, chunk := range chunks {
			if chunk.DocumentID == "generated-samuelcheston.readme" {
				add(chunk)
				break
			}
		}
		projectEntry("SamuelCheston")
	}

	stackProjects := len(projects) > 0 && stackQuery.MatchString(query)
	genericStack := false
	namedStackIDs := make(map[string]bool)
	for _, project := range projects {
		namedStackIDs[stackID(project.Name)] = true
	}
	expanded := query
	limit := 4
	switch {
	case siteInfoQuery.MatchString(query):
		section("welcome", "Privacy and conversation history")
		if len(selected) == 0 {
			for _, chunk := range chunks {
				if chunk.DocumentID == "welcome" {
					add(chunk)
					break
				}
			}
		}
		return selected
	case timeline != "":
		section("history", timeline)
		expanded += " " + timeline
		limit = 2
	case frontendComponentQuery.MatchString(query) && frontendTechQuery.MatchString(query) && len(projects) == 0 && len(details) == 0:
		section("ecosystems", "Design system and front-end assembly")
		for _, project := range []string{"ha-ui", "ha-assets", "MatchCoreArena-MaintenanceView"} {
			projectDoc(project)
		}
		for _, project := range []string{"Armorial-WebUI", "MatchCoreArena-Client", "SamuelClient"} {
			add(primaryStack(projectStack(chunks, stackID(project))))
		}
		limit = 7
	case strongStackQuery.MatchString(query) || stackProjects:
		genericStack = len(projects) == 0
		if !genericStack {
			limit = 6
			for _, project := range projects {
				for _, chunk := range projectStack(chunks, stackID(project.Name)) {
					add(chunk)
				}
			}
		}
	case len(details) == 1 && !conceptQuery.MatchString(query):
		add(details[0])
		limit = 3
	case route != nil:
		section("ecosystems", route.Section)
		for _, project := range route.Required {
			projectDoc(project)
		}
		expanded += " " + strings.Join(append(sectionNames("ecosystems", route.Section), route.Projects...), " ")
		limit = len(route.Required) + 2
	case len(details) > 0:
		for _, item := range details {
			add(item)
		}
		limit = 3
	case startHereQuery.MatchString(query):
		section("projects", "Project map")
		section("ecosystems", "What MatchCore is")
		for _, project := range []string{"Armorial-Core", "Armorial-WebUI", "MatchCoreArena-Server", "Avalon", "Cupbearer", "MatchCore-Portal", "Silo40"} {
			if item := findProject(chunks, "projects", project); item.ID != "" {
				add(item)
			} else {
				projectDoc(project)
			}
		}
		section("ecosystems", "Silo40 versus MartialArtSchool")
		limit = 10
	case portfolioQuery.MatchString(query):
		section("projects", "Project map")
		section("projects", "Samuel's projects: per-project notes")
		section("ecosystems", "What MatchCore is")
		if listQuery.MatchString(query) {
			section("projects", "Complete project list")
		} else {
			limit = 3
		}
	case navigationQuery.MatchString(query):
		section("projects", "Project documentation entry")
		limit = 1
	case contactQuery.MatchString(query):
		identity()
		section("projects", "Project documentation entry")
	case licenseQuery.MatchString(query):
		for _, item := range licenseEvidence(chunks) {
			add(item)
		}
		projectEntry("SamuelCheston")
		section("projects", "Project documentation entry")
		section("portal", "What it shares")
		section("projects", "Project map")
		section("projects", "Complete project list")
	case mobileAppQuery.MatchString(query):
		for _, project := range []string{"SamuelClient", "MatchCoreArena-Client", "MatchCoreArena-MaintenanceView"} {
			projectEntry(project)
		}
		section("projects", "Project map")
	case ambiguousQuery.MatchString(strings.TrimSpace(query)) && len(projects) == 0:
		section("projects", "Project map")
		section("projects", "Complete project list")
	case identityQuery.MatchString(query):
		identity()
	}

	candidates := make([]reference, 0, len(chunks))
	for _, item := range chunks {
		if item.DocumentID == "welcome" || item.DocumentID == "projects" &&
			(slices.Contains(sectionNames("projects", "Complete project list"), item.Locator) ||
				slices.Contains(sectionNames("projects", "Project documentation entry"), item.Locator)) {
			continue
		}
		candidates = append(candidates, item)
	}
	ranked := rankReferences(expanded, candidates)
	if genericStack {
		documents := make(map[string]bool)
		for _, item := range ranked {
			if len(selected) >= limit {
				break
			}
			if stackEvidence(item) && !documents[item.DocumentID] {
				documents[item.DocumentID] = true
				add(primaryStack(projectStack(chunks, item.DocumentID)))
			}
		}
		if len(selected) == 0 {
			return nil
		}
		for _, item := range ranked {
			if len(selected) >= limit {
				break
			}
			if !documents[item.DocumentID] {
				add(item)
			}
		}
		return selected
	}
	if len(selected) == 0 && (len(ranked) == 0 || coverage(query, ranked[0]) < .3) {
		return nil
	}
	if len(projects) > 0 && timeline == "" {
		var roles []reference
		for _, project := range projects {
			if role := findProject(chunks, "project-further", project.Name); role.ID != "" {
				roles = append(roles, role)
			}
		}
		roleSlots := min(len(roles), max(limit-1, 0))
		stackSlots := max(limit-roleSlots, 1)
		stackCount := 0
		for _, item := range selected {
			if stackEvidence(item) && namedStackIDs[item.DocumentID] {
				stackCount++
			}
		}
		for _, item := range ranked {
			if stackCount >= stackSlots {
				break
			}
			if stackEvidence(item) && namedStackIDs[item.DocumentID] && !seen[item.ID] {
				add(item)
				stackCount++
			}
		}
		for _, role := range roles[:roleSlots] {
			add(role)
		}
	}
	for _, item := range ranked {
		if len(selected) >= limit {
			break
		}
		if len(projects) == 0 || timeline != "" || !isStack(item) || stackEvidence(item) && namedStackIDs[item.DocumentID] {
			add(item)
		}
	}
	if frontendComponentQuery.MatchString(query) && len(projects) == 0 {
		replacements := make(map[string]reference)
		for _, project := range []string{"Armorial-WebUI", "MatchCoreArena-Client", "SamuelClient"} {
			id := stackID(project)
			if item := primaryStack(projectStack(chunks, id)); stackEvidence(item) {
				replacements[id] = item
			}
		}
		results := selected
		selected = nil
		clear(seen)
		for _, item := range results {
			if replacement, ok := replacements[item.DocumentID]; ok {
				item = replacement
			}
			add(item)
		}
	}
	return selected
}
