package portal

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

var freshQuery = regexp.MustCompile(`(?i)最新|近期|现在|目前|实时|latest|current|right now|news|release`)
var comparisonQuery = regexp.MustCompile(`(?i)\b(?:vs|versus|compare|comparison|difference)\b|区别|对比|相比|比较`)
var definitionQuery = regexp.MustCompile(`(?i)什么是|是什么|介绍|项目详情|what is|about this project`)
var markdownLink = regexp.MustCompile(`\[([^\]]+)\]\((https?://[^\s)]+)(?:\s+["'][^"']*["'])?\)`)
var linkedReadme = regexp.MustCompile(`(?i)\]\((?:\./)?(README[.-][A-Za-z0-9_-]+\.md)\)`)
var githubPart = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)
var githubCommit = regexp.MustCompile(`^[a-f0-9]{40}$`)
var htmlTags = regexp.MustCompile(`(?s)<[^>]+>`)
var htmlInactive = regexp.MustCompile(`(?is)<(?:script|style|nav|footer|header)\b[^>]*>.*?</(?:script|style|nav|footer|header)\s*>`)
var markdownDecorations = regexp.MustCompile(`(?i)!?\[[^\]]*\]\([^)]*\)|https?://[^\s)]+|<[^>]+>|[\x60*_>#|\[\]()-]`)
var blockedNetwork = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("64:ff9b::/96"), netip.MustParsePrefix("2002::/16"),
}

type remoteSource struct {
	URL     string
	Title   string
	Context string
	Focus   []string
}

type remoteStatus struct {
	Outcome               string  `json:"outcome"`
	LastAttemptAt         *string `json:"lastAttemptAt"`
	Chunks                int     `json:"chunks"`
	Failures              int     `json:"failures"`
	ConsecutiveFailures   int     `json:"consecutiveFailures"`
	LastError             *string `json:"lastError"`
	Searches              int     `json:"searches"`
	ContentChars          int     `json:"contentChars"`
	GitHubTokenConfigured bool    `json:"githubTokenConfigured"`
}

func publicIP(address netip.Addr) bool {
	address = address.Unmap()
	if !address.IsGlobalUnicast() || address.IsPrivate() || address.IsLoopback() || address.IsLinkLocalUnicast() {
		return false
	}
	for _, prefix := range blockedNetwork {
		if prefix.Contains(address) {
			return false
		}
	}
	return true
}

func publicReferenceClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil || len(ips) == 0 {
			return nil, errors.New("reference host could not be resolved")
		}
		for _, ip := range ips {
			if !publicIP(ip) {
				return nil, errors.New("reference host does not resolve exclusively to public addresses")
			}
		}
		dialer := net.Dialer{Timeout: 5 * time.Second}
		for _, ip := range ips {
			connection, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if err == nil {
				return connection, nil
			}
		}
		return nil, errors.New("reference host could not be reached")
	}
	return &http.Client{
		Transport: transport,
		CheckRedirect: func(request *http.Request, via []*http.Request) error {
			if len(via) > 5 || request.URL.Hostname() != via[0].URL.Hostname() || !validSourceURL(request.URL) ||
				via[0].URL.Scheme == "https" && request.URL.Scheme != "https" {
				return http.ErrUseLastResponse
			}
			return nil
		},
	}
}

func validSourceURL(endpoint *url.URL) bool {
	if endpoint == nil || endpoint.User != nil || endpoint.Hostname() == "" {
		return false
	}
	return endpoint.Scheme == "https" && (endpoint.Port() == "" || endpoint.Port() == "443") ||
		endpoint.Scheme == "http" && (endpoint.Port() == "" || endpoint.Port() == "80")
}

func (s *server) curatedSources() []remoteSource {
	directory := filepath.Join(s.config.DataRoot, "content", "references")
	names, _ := markdownFiles(directory)
	names = names[:min(len(names), 50)]
	var sources []remoteSource
	seen := make(map[string]bool)
	add := func(raw, title, context string) {
		endpoint, err := url.Parse(raw)
		if err != nil || !validSourceURL(endpoint) {
			return
		}
		endpoint.Fragment = ""
		raw = endpoint.String()
		if !seen[raw] {
			sources = append(sources, remoteSource{URL: raw, Title: title, Context: context})
			seen[raw] = true
		}
	}
	for _, name := range names {
		raw, err := boundedFile(filepath.Join(directory, name), maxReferenceBytes)
		if err != nil || len(raw) > maxReferenceBytes {
			continue
		}
		metadata, body := frontmatter(string(raw))
		title := metadata["title"]
		add(metadata["url"], title, metadata["summary"]+" "+metadata["tags"])
		heading := title
		for line := range strings.SplitSeq(body, "\n") {
			if match := markdownHeading.FindStringSubmatch(line); match != nil {
				heading = match[1]
			}
			for _, link := range markdownLink.FindAllStringSubmatch(line, -1) {
				add(link[2], link[1], heading+" "+line)
			}
		}
	}
	for _, item := range s.projects.Projects {
		add(item.Repository, item.Name, strings.Join(item.Aliases, " "))
	}
	return sources
}

func repoParts(address string) []string {
	endpoint, err := url.Parse(address)
	if err != nil || (endpoint.Hostname() != "github.com" && endpoint.Hostname() != "raw.githubusercontent.com") {
		return nil
	}
	pieces := strings.Split(strings.Trim(endpoint.Path, "/"), "/")
	if len(pieces) < 2 || !githubPart.MatchString(pieces[0]) || !githubPart.MatchString(pieces[1]) ||
		pieces[0] == "." || pieces[0] == ".." || pieces[1] == "." || pieces[1] == ".." {
		return nil
	}
	return pieces
}

func (s *server) githubJSON(ctx context.Context, path string, value any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com"+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	if s.config.GitHubToken != "" {
		req.Header.Set("Authorization", "Bearer "+s.config.GitHubToken)
	}
	response, err := s.client.Do(req)
	if err != nil {
		return errors.New("GitHub API request failed")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("GitHub API returned HTTP %d", response.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(value)
}

type githubFile struct {
	Body        string `json:"body"`
	Title       string `json:"title"`
	Encoded     string `json:"content"`
	Encoding    string `json:"encoding"`
	HTMLURL     string `json:"html_url"`
	Path        string `json:"path"`
	DownloadURL string `json:"download_url"`
}

func (s *server) githubDocument(ctx context.Context, source remoteSource, repo []string) ([]reference, error) {
	repository := "/repos/" + url.PathEscape(repo[0]) + "/" + url.PathEscape(repo[1])
	var file githubFile
	if len(repo) == 4 && (repo[2] == "issues" || repo[2] == "pull") {
		if _, err := strconv.ParseUint(repo[3], 10, 64); err != nil {
			return nil, errors.New("invalid GitHub issue number")
		}
		if err := s.githubJSON(ctx, repository+"/issues/"+repo[3], &file); err != nil {
			return nil, err
		}
		return remoteReferences(source, file.Title+"\n\n"+file.Body), nil
	}
	endpoint := repository + "/readme"
	ref, relative := "", ""
	location, _ := url.Parse(source.URL)
	switch {
	case location.Hostname() == "raw.githubusercontent.com" && len(repo) >= 4:
		ref, relative = repo[2], strings.Join(repo[3:], "/")
	case len(repo) >= 5 && repo[2] == "blob":
		ref, relative = repo[3], strings.Join(repo[4:], "/")
	case len(repo) > 2:
		return s.publicDocument(ctx, source)
	}
	if relative != "" {
		endpoint = repository + "/contents/" + githubPath(relative) + "?" + url.Values{"ref": {ref}}.Encode()
	}
	if err := s.githubJSON(ctx, endpoint, &file); err != nil {
		return nil, err
	}
	body, err := file.content()
	if err != nil {
		return nil, err
	}
	if file.HTMLURL != "" {
		source.URL = file.HTMLURL
	}
	chunks := remoteReferences(source, body)
	for _, match := range linkedReadme.FindAllStringSubmatch(body, 3) {
		directory := filepath.ToSlash(filepath.Dir(file.Path))
		name := match[1]
		if directory != "." && directory != "" {
			name = directory + "/" + name
		}
		var linked githubFile
		path := repository + "/contents/" + githubPath(name)
		if ref != "" {
			path += "?" + url.Values{"ref": {ref}}.Encode()
		}
		if err := s.githubJSON(ctx, path, &linked); err == nil {
			if content, err := linked.content(); err == nil && linked.HTMLURL != "" {
				chunks = append(chunks, remoteReferences(remoteSource{URL: linked.HTMLURL, Title: source.Title + "/" + name, Context: source.Context}, content)...)
			}
		}
	}
	return chunks, nil
}

func githubPath(path string) string {
	pieces := strings.Split(path, "/")
	for i := range pieces {
		pieces[i] = url.PathEscape(pieces[i])
	}
	return strings.Join(pieces, "/")
}

func (file githubFile) content() (string, error) {
	if file.Encoding != "base64" {
		return "", errors.New("GitHub file encoding unsupported")
	}
	data, err := base64.StdEncoding.DecodeString(file.Encoded)
	return string(data), err
}

func (s *server) publicDocument(ctx context.Context, source remoteSource) ([]reference, error) {
	return fetchRemoteDocument(ctx, s.publicClient, source.URL, source)
}

func fetchRemoteDocument(ctx context.Context, client *http.Client, address string, source remoteSource) ([]reference, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil || !validSourceURL(request.URL) {
		return nil, errors.New("invalid reference URL")
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, errors.New("public reference request failed")
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return nil, fmt.Errorf("public reference returned HTTP %d", response.StatusCode)
	}
	contentType := response.Header.Get("Content-Type")
	if !strings.HasPrefix(contentType, "text/") && !strings.Contains(contentType, "json") {
		return nil, nil
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, 2_000_001))
	if err != nil || len(body) > 2_000_000 {
		return nil, errors.New("public reference exceeds response budget")
	}
	text := string(body)
	if strings.Contains(contentType, "text/html") {
		text = html.UnescapeString(htmlTags.ReplaceAllString(htmlInactive.ReplaceAllString(text, " "), "\n"))
	}
	return remoteReferences(source, text), nil
}

func remoteReferences(source remoteSource, body string) []reference {
	id := "web-" + contentHash(source.URL)[:16]
	metadata := map[string]string{"title": source.Title, "url": source.URL, "summary": source.Context}
	if len(source.Focus) > 0 {
		var selected []reference
		chunks := createReferences(id, truncateChars(body, maxReferenceBytes), metadata)
		for _, phrase := range source.Focus {
			for _, chunk := range chunks {
				if strings.Contains(strings.ToLower(chunk.Content), phrase) && substantive(chunk) {
					selected = mergeReferences(selected, []reference{chunk})
					break
				}
			}
		}
		return selected
	}
	chunks := createReferences(id, truncateChars(body, 6000), metadata)
	return slices.DeleteFunc(chunks, func(chunk reference) bool { return !substantive(chunk) })
}

func substantive(chunk reference) bool {
	readable := markdownDecorations.ReplaceAllString(chunk.Content, " ")
	return utf16Length(strings.Join(strings.Fields(readable), "")) >= 40
}

func (s *server) discoverSources(ctx context.Context, query string, owners map[string]bool, external string) ([]remoteSource, int, error) {
	stop := strings.Fields("are about what with which your does from this that how latest current compare versus difference explain repository project github now and can the")
	var terms []string
	for _, term := range latinTerm.FindAllString(query, -1) {
		if len(term) > 2 && !slices.Contains(stop, strings.ToLower(term)) {
			terms = append(terms, term)
		}
	}
	terms = uniqueStrings(terms, strings.ToLower)
	if external != "" {
		terms = []string{strings.ReplaceAll(external, " ", "-"), strings.ReplaceAll(external, " ", "")}
		terms = uniqueStrings(terms, strings.ToLower)
	}
	var sources []remoteSource
	searches := 0
	var lastError error
	for _, term := range terms[:min(len(terms), 2)] {
		var response struct {
			Items []struct {
				URL         string `json:"html_url"`
				Name        string `json:"full_name"`
				Description string `json:"description"`
				Private     bool   `json:"private"`
			} `json:"items"`
		}
		searches++
		if err := s.githubJSON(ctx, "/search/repositories?"+url.Values{"q": {term + " in:name"}, "per_page": {"5"}}.Encode(), &response); err != nil {
			lastError = err
			continue
		}
		for _, item := range response.Items {
			if repo := repoParts(item.URL); !item.Private && len(repo) == 2 && (owners[strings.ToLower(repo[0])] ||
				external != "" && (compactName(repo[1]) == compactName(external) || compactName(repo[0]) == compactName(external))) {
				sources = append(sources, remoteSource{URL: item.URL, Title: item.Name, Context: item.Description})
				break
			}
		}
	}
	if external != "" && len(sources) > 1 {
		for _, source := range sources {
			parts := repoParts(source.URL)
			if len(parts) == 2 && compactName(parts[0]) == compactName(external) {
				return slices.DeleteFunc(sources, func(item remoteSource) bool {
					return !strings.EqualFold(repoParts(item.URL)[0], parts[0])
				}), searches, lastError
			}
		}
	}
	return sources, searches, lastError
}

func (s *server) acquireRemote(ctx context.Context, query string, named []project, external string) []reference {
	ctx, cancel := context.WithTimeout(ctx, 22*time.Second)
	defer cancel()
	sources := s.curatedSources()
	owners := make(map[string]bool)
	ranking := make([]reference, 0, len(sources))
	for _, item := range sources {
		if repo := repoParts(item.URL); len(repo) >= 2 {
			owners[strings.ToLower(repo[0])] = true
		}
		ranking = append(ranking, reference{ID: item.URL, Tokens: tokenize(item.Title + " " + item.Context + " " + item.URL)})
	}
	byURL := make(map[string]remoteSource)
	for _, source := range sources {
		byURL[source.URL] = source
	}
	var selected []remoteSource
	seen := make(map[string]bool)
	add := func(source remoteSource) {
		if len(selected) < 6 && !seen[source.URL] {
			selected = append(selected, source)
			seen[source.URL] = true
		}
	}
	searches, failures := 0, 0
	lastError := ""
	if len(named) == 0 && (external != "" || !hasCJK(query)) {
		discovered, attempts, err := s.discoverSources(ctx, query, owners, external)
		searches = attempts
		if err != nil {
			failures++
			lastError = err.Error()
		}
		for _, source := range discovered {
			add(source)
		}
	}
	repositories := make(map[string]bool)
	for _, project := range named {
		if pieces := repoParts(project.Repository); len(pieces) >= 2 {
			repositories[strings.ToLower(strings.Join(pieces[:2], "/"))] = true
		}
		add(remoteSource{URL: project.Repository, Title: project.Name, Context: strings.Join(project.Aliases, " ")})
	}
	if githubDetailQuery.MatchString(query) {
		for _, source := range selected {
			if parts := repoParts(source.URL); len(parts) >= 2 {
				repositories[strings.ToLower(strings.Join(parts[:2], "/"))] = true
			}
		}
		if len(repositories) > 0 {
			direct, attempts, err := s.githubDirectSources(ctx, query, repositories)
			searches += attempts
			if err != nil {
				failures++
				lastError = err.Error()
			}
			for _, source := range direct {
				add(source)
			}
		}
	}
	for _, item := range rankReferences(query, ranking) {
		if repo := repoParts(item.ID); external == "" && len(repositories) == 0 || len(repo) >= 2 &&
			(repositories[strings.ToLower(strings.Join(repo[:2], "/"))] ||
				external != "" && strings.Contains(compactName(strings.Join(repo[:2], "/")), compactName(external))) {
			add(byURL[item.ID])
		}
	}

	type acquisition struct {
		chunks []reference
		err    error
	}
	groups := make([]acquisition, len(selected))
	var tasks sync.WaitGroup
	for index, source := range selected {
		tasks.Go(func() {
			groups[index].chunks, groups[index].err = s.acquireSource(ctx, source, freshQuery.MatchString(query))
		})
	}
	tasks.Wait()
	var chunks []reference
	added := make(map[string]bool)
	for _, group := range groups {
		if group.err != nil {
			failures++
			lastError = group.err.Error()
		}
		for _, item := range group.chunks {
			if !added[item.ID] {
				chunks = append(chunks, item)
				added[item.ID] = true
			}
		}
	}
	s.recordRemote(chunks, failures, searches, lastError)
	return chunks
}

func (s *server) acquireSource(ctx context.Context, source remoteSource, fresh bool) ([]reference, error) {
	key := source.URL
	if len(source.Focus) > 0 {
		key += "\n" + strings.Join(source.Focus, "\n")
	}
	path := filepath.Join(s.config.CacheRoot, "go-remote-references", contentHash(key)+".json")
	var maxAge time.Duration
	if fresh {
		maxAge = 20 * time.Minute
	}
	if chunks, ok := cached[[]reference](path, maxAge); ok {
		for i := range chunks {
			chunks[i].index()
		}
		return chunks, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var chunks []reference
	var err error
	if repo := repoParts(source.URL); len(repo) > 0 {
		chunks, err = s.githubDocument(ctx, source, repo)
		if err != nil && len(source.Focus) > 0 && len(repo) >= 5 && repo[2] == "blob" && githubCommit.MatchString(repo[3]) {
			// Focused sources are pinned by the portal. Retry on GitHub's
			// fixed raw host without sending the API token or visitor input.
			raw := "https://raw.githubusercontent.com/" + githubPath(strings.Join(repo[:2], "/")+"/"+strings.Join(repo[3:], "/"))
			chunks, err = fetchRemoteDocument(ctx, s.client, raw, source)
		}
	} else {
		chunks, err = s.publicDocument(ctx, source)
	}
	if err == nil {
		ttl := 24 * time.Hour
		if len(chunks) == 0 {
			ttl = 10 * time.Minute
		}
		_ = cache(path, chunks, ttl)
	}
	return chunks, err
}

func (s *server) recordRemote(chunks []reference, failures, searches int, lastError string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	outcome, consecutive := "empty", 0
	switch {
	case len(chunks) > 0 && failures > 0:
		outcome = "degraded"
	case len(chunks) > 0:
		outcome = "ok"
	case failures > 0:
		outcome, consecutive = "failed", s.remote.ConsecutiveFailures+1
	case searches > 0:
		outcome = "exhausted"
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	var message *string
	if lastError != "" {
		message = &lastError
	}
	s.remote = remoteStatus{
		Outcome: outcome, LastAttemptAt: &now, Chunks: len(chunks), Failures: failures, ConsecutiveFailures: consecutive,
		LastError: message, Searches: searches, ContentChars: evidenceChars(chunks), GitHubTokenConfigured: s.config.GitHubToken != "",
	}
}

func evidenceChars(chunks []reference) int {
	total := 0
	for _, chunk := range chunks {
		total += utf16Length(chunk.Content)
	}
	return total
}

var githubDetailQuery = regexp.MustCompile(`(?i)issue|pull request|merge request|源码|代码|实现文件|bug|缺陷|报错|source code|schema`)

func (s *server) githubDirectSources(ctx context.Context, query string, repositories map[string]bool) ([]remoteSource, int, error) {
	if len(repositories) == 0 {
		return nil, 0, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var terms []string
	stop := strings.Fields("the code what where does github issue source pull request is are how")
	for _, term := range latinTerm.FindAllString(query, -1) {
		if len(term) > 2 && !slices.Contains(stop, strings.ToLower(term)) {
			terms = append(terms, term)
		}
	}
	terms = uniqueStrings(terms, strings.ToLower)
	terms = terms[:min(len(terms), 3)]
	for i, term := range terms {
		terms[i] = strconv.Quote(term)
	}
	if len(terms) == 0 {
		return nil, 0, nil
	}
	var scope []string
	for repository := range repositories {
		scope = append(scope, "repo:"+repository)
	}
	slices.Sort(scope)
	scope = scope[:min(len(scope), 2)]
	prefix := strings.Join(terms, " ") + " " + strings.Join(scope, " ")
	type searchResult struct {
		Items []struct {
			HTMLURL string `json:"html_url"`
			Title   string `json:"title"`
			Name    string `json:"name"`
		} `json:"items"`
	}
	var out []remoteSource
	searches := 0
	var resultErr error
	for _, kind := range []string{"issues", "code"} {
		if kind == "code" && s.config.GitHubToken == "" {
			continue
		}
		query := prefix
		if kind == "code" {
			query += " extension:md"
		}
		var result searchResult
		searches++
		parameters := url.Values{"q": {query}, "per_page": {"5"}}
		if err := s.githubJSON(ctx, "/search/"+kind+"?"+parameters.Encode(), &result); err != nil {
			resultErr = err
			continue
		}
		for _, item := range result.Items {
			parts := repoParts(item.HTMLURL)
			if len(parts) < 4 || !repositories[strings.ToLower(strings.Join(parts[:2], "/"))] {
				continue
			}
			title := item.Title
			if title == "" {
				title = item.Name
			}
			out = append(out, remoteSource{URL: item.HTMLURL, Title: title, Context: strings.Join(terms, " ")})
			if len(out) >= 3 {
				return out, searches, resultErr
			}
		}
	}
	return out, searches, resultErr
}
