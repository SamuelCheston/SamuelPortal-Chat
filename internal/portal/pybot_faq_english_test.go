package portal

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const faqFixture = `[
	{"questions":["官网在哪"],"answer":"门户主页：https://samuelcheston.com"},
	{"questions":["Where is the classic portal","经典版门户在哪"],"answer":"https://classic.samuelcheston.com"},
	{"questions":["Vicar 支持哪些平台"],"answer":"Vicar 目前支持 QQ 平台。"}
]`

func faqService(t *testing.T, handler func(translationWireItem) translationResult) (*server, *mockTranslationServer) {
	t.Helper()
	mock := newMockTranslationServer(t, handler)
	service := translationService(t, mock)
	file := filepath.Join(t.TempDir(), "faq.json")
	if err := os.WriteFile(file, []byte(faqFixture), 0o600); err != nil {
		t.Fatal(err)
	}
	entries, err := loadFAQSource(file)
	if err != nil {
		t.Fatal(err)
	}
	service.faqSource = entries
	service.faqEnglish = &faqEnglishState{}
	return service, mock
}

func TestFAQEnglishCopyReusesHumanPhrasings(t *testing.T) {
	service, mock := faqService(t, okTranslation)
	if service.englishFAQCopy() != nil {
		t.Fatal("copy was published before prewarm")
	}
	stats := service.prewarmFAQEnglish(t.Context())
	if stats["ready"] != 3 || stats["dropped"] != 0 {
		t.Fatalf("unexpected stats: %+v", stats)
	}
	prepared := service.englishFAQCopy()
	if len(prepared) != 3 {
		t.Fatalf("unexpected copy: %+v", prepared)
	}
	// 缺少英文问法的条目才补机器问法，答案同样按条目预热。
	if prepared[0].Index != 0 || len(prepared[0].Questions) != 1 || prepared[0].Questions[0] != "EN<官网在哪>" ||
		prepared[0].Answer != "EN<门户主页：https://samuelcheston.com>" {
		t.Fatalf("unexpected machine entry: %+v", prepared[0])
	}
	// 已有人工英文问法的条目原样复用，中文问法不再补译。
	if len(prepared[1].Questions) != 1 || prepared[1].Questions[0] != "Where is the classic portal" || prepared[1].Answer != "https://classic.samuelcheston.com" {
		t.Fatalf("human phrasing was not reused: %+v", prepared[1])
	}
	if prepared[2].Questions[0] != "EN<Vicar 支持哪些平台>" || prepared[2].Answer != "EN<Vicar 目前支持 QQ 平台。>" {
		t.Fatalf("unexpected entry: %+v", prepared[2])
	}
	requests := mock.translateRequests()
	if len(requests) != 1 || len(requests[0].Items) != 4 {
		t.Fatalf("unexpected engine calls: %+v", requests)
	}
	for _, item := range requests[0].Items {
		if item.Purpose != translationPurposeFAQ || item.Target != "en" {
			t.Fatalf("unexpected item: %+v", item)
		}
	}

	// 英文问题无需前译也能通过对象启用英文副本。
	_, translation, _ := service.englishFAQQuestion(t.Context(), "Where is the classic portal", "en")
	if translation == nil || len(translation.FAQ) != 3 || translation.SourceQuestion != "" {
		t.Fatalf("unexpected translation object: %+v", translation)
	}
}

func TestFAQEnglishCopyDropsBrokenEntries(t *testing.T) {
	service, _ := faqService(t, func(item translationWireItem) translationResult {
		switch {
		case strings.Contains(item.Text, "samuelcheston.com"):
			// 链接对应关系被破坏的答案不进入副本。
			return translationResult{ID: item.ID, Status: translationStatusOK, Text: "Portal home: https://example.com", Source: "zh", Target: "en", Version: "mock-engine-1", Cacheable: true}
		case strings.Contains(item.Text, "Vicar 支持哪些平台"):
			// 机器译出的问法与其他条目的人工问法同名，不得覆盖人工条目。
			return translationResult{ID: item.ID, Status: translationStatusOK, Text: "Where is the classic portal", Source: "zh", Target: "en", Version: "mock-engine-1", Cacheable: true}
		}
		return okTranslation(item)
	})
	stats := service.prewarmFAQEnglish(t.Context())
	if stats["ready"] != 1 || stats["dropped"] != 2 {
		t.Fatalf("unexpected stats: %+v", stats)
	}
	prepared := service.englishFAQCopy()
	if len(prepared) != 1 || prepared[0].Index != 1 || prepared[0].Questions[0] != "Where is the classic portal" {
		t.Fatalf("unexpected copy: %+v", prepared)
	}
}

func TestFAQEnglishCopySkipsWithoutEngine(t *testing.T) {
	service := fixtureServer(t, fixtureConfig(t))
	file := filepath.Join(t.TempDir(), "faq.json")
	if err := os.WriteFile(file, []byte(faqFixture), 0o600); err != nil {
		t.Fatal(err)
	}
	entries, err := loadFAQSource(file)
	if err != nil {
		t.Fatal(err)
	}
	service.faqSource = entries
	service.faqEnglish = &faqEnglishState{}
	stats := service.prewarmFAQEnglish(t.Context())
	if stats["skipped"] != "engine-disabled" || service.englishFAQCopy() != nil {
		t.Fatalf("copy was built without the shared engine: %+v", stats)
	}
}
