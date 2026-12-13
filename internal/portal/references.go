package portal

import (
	"cmp"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

type reference struct {
	ID               string   `json:"id"`
	DocumentID       string   `json:"documentId"`
	Title            string   `json:"title"`
	Locator          string   `json:"locator"`
	Content          string   `json:"content"`
	URL              string   `json:"url,omitempty"`
	Published        string   `json:"publishedAt,omitempty"`
	Keywords         string   `json:"keywords,omitempty"`
	Language         string   `json:"lang,omitempty"`
	Status           string   `json:"status,omitempty"`
	OriginalLanguage string   `json:"originalLanguage,omitempty"`
	ContentLanguage  string   `json:"contentLanguage,omitempty"`
	Translation      string   `json:"translation,omitempty"`
	Tokens           []string `json:"-"`
	passage          []string
	originalHash     string
}

type languageStatus struct {
	RootDocuments        int      `json:"rootDocuments"`
	EnglishRootDocuments int      `json:"englishRootDocuments"`
	ChineseFallbacks     []string `json:"chineseFallbacks"`
}

type corpus struct {
	chunks   []reference
	language languageStatus
	count    int
}

const maxReferenceBytes = 512_000

var markdownHeading = regexp.MustCompile(`^#{1,6}\s+(.+)$`)
var primaryHeading = regexp.MustCompile(`(?m)^#\s+([^\r\n]+)`)
var sectionHeading = regexp.MustCompile(`(?m)^##\s+([^\r\n]+)`)

func boundedFile(filename string, maximum int64) ([]byte, error) {
	file, err := os.Open(filename)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, maximum+1))
}

func frontmatter(raw string) (map[string]string, string) {
	metadata := make(map[string]string)
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	remainder, open := strings.CutPrefix(raw, "---\n")
	if !open {
		return metadata, raw
	}
	block, body, closed := strings.Cut(remainder, "\n---\n")
	if !closed {
		return metadata, raw
	}
	for line := range strings.SplitSeq(block, "\n") {
		name, value, ok := strings.Cut(line, ":")
		if ok {
			metadata[strings.TrimSpace(name)] = strings.Trim(strings.TrimSpace(value), `"'`)
		}
	}
	return metadata, body
}

func markdownFiles(directory string) ([]string, error) {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return nil, err
	}
	var files []string
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() && strings.HasSuffix(name, ".md") && !strings.HasPrefix(name, "_") {
			files = append(files, name)
		}
	}
	return files, nil
}

func canonicalFiles(files []string) []string {
	english := make(map[string]bool)
	for _, name := range files {
		if base, ok := strings.CutSuffix(name, ".en.md"); ok {
			english[base] = true
		}
	}
	return slices.DeleteFunc(files, func(name string) bool {
		return !strings.HasSuffix(name, ".en.md") && english[strings.TrimSuffix(name, ".md")]
	})
}

// A verified release pack is immutable. Loose development directories retain
// the existing on-demand loading behavior.
func (s *server) references() (corpus, error) {
	if s.releaseCorpus != nil {
		return *s.releaseCorpus, nil
	}
	return loadCorpus(s.config.DataRoot)
}

func loadCorpus(root string) (corpus, error) {
	references := filepath.Join(root, "content", "references")
	curated, err := markdownFiles(references)
	if err != nil {
		return corpus{}, err
	}
	generated, err := markdownFiles(filepath.Join(references, "generated"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return corpus{}, err
	}
	curated = canonicalFiles(curated)
	result := corpus{language: languageStatus{RootDocuments: len(curated), ChineseFallbacks: []string{}}}
	type document struct{ path, id string }
	var rootDocs, standard, stack, pinned []document
	for _, name := range curated {
		id := strings.TrimSuffix(strings.TrimSuffix(name, ".md"), ".en")
		if strings.HasSuffix(name, ".en.md") {
			result.language.EnglishRootDocuments++
		} else {
			result.language.ChineseFallbacks = append(result.language.ChineseFallbacks, id)
		}
		rootDocs = append(rootDocs, document{name, id})
	}
	for _, name := range canonicalFiles(generated) {
		doc := document{filepath.Join("generated", name), "generated-" + strings.TrimSuffix(name, ".md")}
		switch {
		case name == "samuelcheston.readme.md" || name == "samuelcheston.license.md" || name == "samuelportal-chat.docs.en.md":
			pinned = append(pinned, doc)
		case strings.HasSuffix(name, ".stack.md"):
			stack = append(stack, doc)
		default:
			standard = append(standard, doc)
		}
	}
	docs := slices.Concat(rootDocs[:min(len(rootDocs), 50)], standard[:min(len(standard), max(0, 50-len(rootDocs)))], stack, pinned)
	for _, doc := range docs {
		raw, err := boundedFile(filepath.Join(references, doc.path), maxReferenceBytes)
		if err != nil {
			return corpus{}, err
		}
		if len(raw) > maxReferenceBytes {
			continue
		}
		metadata, body := frontmatter(string(raw))
		chunks := createReferences(doc.id, body, metadata)
		if len(chunks) > 0 {
			result.count++
			result.chunks = append(result.chunks, chunks...)
		}
	}
	return result, nil
}

func createReferences(id, markdown string, metadata map[string]string) []reference {
	title := metadata["title"]
	if title == "" {
		if match := primaryHeading.FindStringSubmatch(markdown); match != nil {
			title = strings.TrimSpace(match[1])
		}
	}
	title = cmp.Or(title, id)
	source := metadata["url"]
	if endpoint, err := url.Parse(source); err != nil || endpoint.Host == "" || (endpoint.Scheme != "https" && endpoint.Scheme != "http") {
		source = ""
	}
	keywords := strings.TrimSpace(metadata["summary"] + " " + metadata["tags"])
	out := []reference{}
	for index, content := range splitMarkdown(markdown) {
		locator := title
		if match := sectionHeading.FindStringSubmatch(content); match != nil {
			locator = match[1]
		}
		chunk := reference{
			ID: fmt.Sprintf("%s-%d", id, index+1), DocumentID: id, Title: title, Locator: locator,
			Content: content, URL: source, Published: metadata["publishedAt"],
			Keywords: keywords, Language: metadata["lang"], Status: metadata["status"],
		}
		chunk.index()
		out = append(out, chunk)
	}
	return out
}

func (chunk *reference) index() {
	chunk.passage = tokenize(chunk.Locator + " " + chunk.Content)
	chunk.Tokens = append(tokenize(chunk.Title+" "+chunk.Title+" "+chunk.Keywords), chunk.passage...)
}

func passageTokens(chunk reference) []string {
	if chunk.passage == nil {
		return tokenize(chunk.Locator + " " + chunk.Content)
	}
	return chunk.passage
}

func splitMarkdown(markdown string) []string {
	const maxChars = 1200
	var chunks, lines []string
	var heading string
	flush := func() {
		content := []rune(strings.TrimSpace(strings.Join(lines, "\n")))
		lines = lines[:0]
		if len(content) == 0 {
			return
		}
		prefix := ""
		if heading != "" {
			prefix = "## " + heading + "\n\n"
		}
		budget := max(maxChars-len([]rune(prefix)), maxChars/2)
		for len(content) > budget {
			split := strings.LastIndex(string(content[:budget+1]), "\n")
			if split >= 0 {
				split = len([]rune(string(content[:budget+1])[:split]))
			}
			if split < budget/2 {
				split = budget
			}
			chunks = append(chunks, prefix+strings.TrimSpace(string(content[:split])))
			content = []rune(strings.TrimSpace(string(content[split:])))
		}
		if len(content) > 0 {
			chunks = append(chunks, prefix+string(content))
		}
	}
	for line := range strings.SplitSeq(markdown, "\n") {
		if match := markdownHeading.FindStringSubmatch(line); match != nil {
			flush()
			heading = strings.TrimSpace(match[1])
		} else if strings.TrimSpace(line) == "" {
			flush()
		} else {
			lines = append(lines, line)
		}
	}
	flush()
	return chunks
}

var stopWords = strings.Fields("the a an and or of to in on for is are was were be been it this that what which who how when where why do does did can could will would should i my me you your we our they their with as by 关于 一个 什么 怎么 如何 什么时候 在 的 了 是 和 有 吗 呢 以及")

func tokenize(text string) []string {
	var terms []string
	var word strings.Builder
	var previous rune
	flush := func() {
		if word.Len() > 0 {
			term := word.String()
			if !slices.Contains(stopWords, term) {
				terms = append(terms, term)
			}
			word.Reset()
		}
	}
	for _, char := range strings.ToLower(normalizeSearchText(text)) {
		switch {
		case unicode.In(char, unicode.Han, unicode.Hiragana, unicode.Katakana):
			flush()
			if previous != 0 {
				terms = append(terms, string([]rune{previous, char}))
			}
			if !slices.Contains(stopWords, string(char)) {
				terms = append(terms, string(char))
			}
			previous = char
		case unicode.IsLetter(char) || unicode.IsNumber(char):
			previous = 0
			word.WriteRune(char)
		default:
			previous = 0
			flush()
		}
	}
	flush()
	return terms
}
