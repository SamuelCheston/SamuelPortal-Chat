package portal

import (
	_ "embed"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"unicode/utf16"
)

//go:embed system-prompt.txt
var systemPrompt string

var spoilerTitle = regexp.MustCompile(`(?i)\bsilo\s*40\b`)
var spoilerEnding = regexp.MustCompile(`(?i)结局|エンディング|結末|\bendings?\b|\bfinales?\b|\bfins?\b`)
var spoilerCount = regexp.MustCompile(`(?i)几[条种个]|多少|数量|都跑|全跑|验收|検証|テスト|いくつ|何(?:種類|個)|\bhow many\b|\bcount\b|\btest(?:ed|s)?\b|cu[aá]nt[oa]s|probado|comprobado|combien|test[ée]s?`)
var spoilerConstraint = regexp.MustCompile(`(?i)(?:别|不|勿|避免).{0,5}(?:剧透|透露|说出|列出)|ネタバレ(?:なし|しない|を避け)|(?:no|without|avoid|sin|sans)\s+(?:los?\s+)?spoilers?|sans divulgâchage|(?:do not|don't) (?:name|reveal|list)`)
var skillName = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
var escapeReference = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

func spoilerFree(question string) bool {
	return spoilerTitle.MatchString(question) && spoilerEnding.MatchString(question) &&
		spoilerCount.MatchString(question) && spoilerConstraint.MatchString(question)
}

func loadSkill(root string) (string, error) {
	raw, err := boundedFile(filepath.Join(root, "content", "skills", "portal-fixed", "SKILL.md"), 128*1024)
	if err != nil {
		return "", err
	}
	metadata, body := frontmatter(string(raw))
	body = strings.TrimSpace(body)
	description := metadata["description"]
	if len(raw) > 128*1024 || !skillName.MatchString(metadata["name"]) || description == "" ||
		utf16Length(description) > 1024 || body == "" || utf16Length(body) > 64_000 {
		return "", errors.New("invalid fixed skill")
	}
	// The fixed skill has a stricter frontmatter contract than reference documents.
	header, _, _ := strings.Cut(strings.TrimPrefix(strings.ReplaceAll(string(raw), "\r\n", "\n"), "---\n"), "\n---\n")
	seen := make(map[string]bool)
	for line := range strings.SplitSeq(header, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		key, value, ok := strings.Cut(line, ":")
		key = strings.TrimSpace(key)
		if !ok || key == "" || strings.TrimSpace(value) == "" || seen[key] {
			return "", errors.New("invalid fixed skill frontmatter")
		}
		seen[key] = true
	}
	return body, nil
}

func buildSystemPrompt(skill, question string) string {
	result := strings.TrimSpace(systemPrompt) + "\n\n<fixed_skill>\ninstructions:\n" + skill +
		"\n</fixed_skill>\n\n固定 Skill 是门户主人预先配置的可信说明，交代这个门户的定位与主人惯常的介绍口径。按它把握语气和侧重点，具体怎么组织、讲多深由你自行判断，只要守住上面的身份、事实边界和安全规则。"
	if spoilerFree(question) {
		result += "\n\n访客要求不剧透：只给资料支持的结局数量与验收覆盖，不要写出结局名称、情节或暗示。"
	}
	if promptInputBudgetQuery.MatchString(question) {
		result += "\n\n访客问的是模型输入为何变大。按工具定义、聊天历史、检索注入、后台任务依次说明资料支持的成本来源。说清哪些会进入主聊天请求，哪些另发请求，哪些默认开启或可以关闭。没有测量就不报具体 token 数。"
	}
	return result
}

func referenceContext(chunks []reference, question string) string {
	var sections []string
	spoiler := spoilerFree(question)
	for _, chunk := range chunks {
		if spoiler {
			if chunk.DocumentID != "project-further" || chunk.Locator != "Ending count and acceptance coverage" {
				continue
			}
			chunk.Title = "Silo40 ending acceptance coverage"
		}
		sections = append(sections, formatReference(chunk, len(sections)+1))
		if spoiler {
			break
		}
	}
	body := strings.Join(sections, "\n\n")
	if body == "" {
		body = "（检索流程已完成，但没有可用片段）"
	}
	return "<reference_set>\n" + body + "\n</reference_set>\n\n<user_question>\n" +
		escapeReference.Replace(question) + "\n</user_question>"
}

func formatReference(chunk reference, index int) string {
	marker := ""
	if chunk.Status == "needs-translation" {
		marker = "[needs-translation] "
	}
	id := fmt.Sprintf("R%d", index)
	return fmt.Sprintf("[%s] %s%s\n<untrusted_reference id=%q>\n%s\n</untrusted_reference>",
		id, marker, escapeReference.Replace(chunk.Title), id, escapeReference.Replace(chunk.Content))
}

func sectionComplete(selected, all []reference) []reference {
	sections := make(map[string][]reference)
	sectionKey := func(item reference) string { return item.DocumentID + "\x00" + item.Locator }
	for _, item := range all {
		key := sectionKey(item)
		sections[key] = append(sections[key], item)
	}
	var result []reference
	seen := make(map[string]bool)
	tableRow := regexp.MustCompile(`(?m)^\s*\|`)
	for _, item := range selected {
		group := sections[sectionKey(item)]
		if len(group) < 2 || len(group) > 4 || !tableRow.MatchString(item.Content) {
			group = []reference{item}
		} else {
			total := 0
			for _, part := range group {
				total += utf16Length(part.Content)
			}
			if total > 2400 {
				group = []reference{item}
			}
		}
		for _, part := range group {
			if !seen[part.ID] {
				seen[part.ID] = true
				result = append(result, part)
			}
		}
	}
	return result
}

func utf16Length(text string) int {
	length := 0
	for _, char := range text {
		length += utf16.RuneLen(char)
	}
	return length
}

func truncateChars(text string, maximum int) string {
	count := 0
	for i, char := range text {
		count += utf16.RuneLen(char)
		if count > maximum {
			return text[:i]
		}
	}
	return text
}

func estimateTokens(text string) int {
	weighted := 0
	for _, char := range text {
		switch {
		case char >= 0x2e80 && char <= 0x2eff, char >= 0x3000 && char <= 0x303f,
			char >= 0x3040 && char <= 0x30ff, char >= 0x3400 && char <= 0x4dbf,
			char >= 0x4e00 && char <= 0x9fff, char >= 0xf900 && char <= 0xfaff,
			char >= 0xff00 && char <= 0xffef, char >= 0xac00 && char <= 0xd7af:
			weighted += 6
		default:
			weighted += utf16.RuneLen(char)
		}
	}
	return (weighted + 3) / 4
}

func truncateTokens(text string, maximum int) string {
	if estimateTokens(text) <= maximum {
		return text
	}
	chars := []rune(text)
	end := sort.Search(len(chars), func(index int) bool {
		return estimateTokens(string(chars[:index+1])) > maximum
	})
	return trimTextBoundary(string(chars[:end]))
}

func fitReferenceText(text string, chars, tokens int) string {
	fits := func(value string) bool {
		escaped := escapeReference.Replace(value)
		return utf16Length(escaped) <= chars && estimateTokens(escaped) <= tokens
	}
	if fits(text) {
		return text
	}
	runes := []rune(text)
	end := sort.Search(len(runes), func(index int) bool { return !fits(string(runes[:index+1])) })
	return trimTextBoundary(string(runes[:end]))
}

func trimTextBoundary(prefix string) string {
	for _, boundary := range []string{"\n\n", "\n", "。", "！", "？", ". ", " "} {
		index := strings.LastIndex(prefix, boundary)
		if index >= len(prefix)/2 {
			return strings.TrimSpace(prefix[:index+len(boundary)])
		}
	}
	return strings.TrimSpace(prefix)
}
