package portal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
)

func TestRouteAuditPanel(t *testing.T) {
	config := fixtureConfig(t)
	if response := getAuditPage(fixtureServer(t, config), "", nil); response.Code != http.StatusNotFound {
		t.Fatalf("disabled audit returned %d", response.Code)
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input modelRequest
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch input.Model {
		case "pybot":
			w.WriteHeader(http.StatusServiceUnavailable)
		case "low-audit-test":
			fmt.Fprint(w, "data: [DONE]\n\n")
		default:
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"private model answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
		}
	}))
	defer upstream.Close()
	config.Mock = false
	config.Chat = target{BaseURL: upstream.URL, Model: "standard-audit-test", APIKey: "private upstream key"}
	config.AnswerRouting = answerRoutingConfig{
		Mode: "rules", SigningKey: strings.Repeat("k", 32),
		Low:   target{BaseURL: upstream.URL, Model: "low-audit-test"},
		High:  target{BaseURL: upstream.URL, Model: "high-audit-test"},
		PyBot: target{BaseURL: upstream.URL, Model: "pybot"},
	}
	config.RouteAuditPairingCode = "private pairing code"
	service := fixtureServer(t, config)
	for _, question := range []string{healthQuestion, "hello"} {
		raw, err := json.Marshal(map[string]any{
			"conversationId": "private-conversation", "answerRouteReceipt": "private receipt",
			"improvementStatistics": improvementConsent{Version: improvementVersion, Enabled: true},
			"messages":              []message{{ID: "question", Role: "user", Parts: []part{{Type: "text", Text: question}}}},
		})
		if err != nil {
			t.Fatal(err)
		}
		response := post(t, service, raw, "en")
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "private model answer") {
			t.Fatalf("chat returned %d: %s", response.Code, response.Body)
		}
	}
	store, err := os.ReadFile(service.routeAudit.path)
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{healthQuestion, "private model answer", "private upstream key", "private receipt", "private-conversation", config.RouteAuditPairingCode} {
		if strings.Contains(string(store), value) {
			t.Errorf("audit file contains private field %q", value)
		}
	}

	paired := submitAuditCode(service, config.RouteAuditPairingCode)
	session := auditCookie(paired, auditSessionCookie)
	if paired.Code != http.StatusSeeOther || session == nil || !session.HttpOnly || session.MaxAge <= 0 {
		t.Fatalf("pairing returned %d: %s", paired.Code, paired.Body)
	}
	// Reopen the service without the consumed code, using the original browser cookie.
	config.RouteAuditPairingCode = ""
	service = fixtureServer(t, config)
	if response := getAuditPage(service, "", nil); response.Code != http.StatusForbidden ||
		strings.Contains(response.Body.String(), "high-audit-test") {
		t.Fatalf("unpaired browser returned %d: %s", response.Code, response.Body)
	}
	response := getAuditPage(service, "", session)
	if auditCookie(response, auditSessionCookie) == nil {
		t.Fatal("dashboard visit did not renew browser cookie")
	}
	if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("audit page returned %d: %s", response.Code, response.Body)
	}
	for _, want := range []string{"命中指定资料", "匹配闲聊规则", "low-audit-test", "high-audit-test", "standard-audit-test", "HTTP 503", "回退 2 轮", contentHash("private-conversation")[:16]} {
		if !strings.Contains(response.Body.String(), want) {
			t.Errorf("audit page missing %q", want)
		}
	}
	filtered := getAuditPage(service, "?tier=T0&conversation="+contentHash("private-conversation")[:16], session)
	if body := filtered.Body.String(); !strings.Contains(body, "high-audit-test") || strings.Contains(body, "standard-audit-test") {
		t.Fatal("tier filter must match any attempted tier in the turn")
	}
}

func TestRouteAuditPairingLock(t *testing.T) {
	config := fixtureConfig(t)
	config.RouteAuditPairingCode = "one-time-code"
	service := fixtureServer(t, config)
	if response := postAuditCode(service, nil, "", "wrong"); response.Code != http.StatusForbidden {
		t.Fatalf("missing challenge returned %d", response.Code)
	}
	for _, remaining := range []int{2, 1} {
		response := submitAuditCode(service, "wrong")
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), fmt.Sprintf("剩余 %d 次", remaining)) {
			t.Fatalf("wrong code returned %d: %s", response.Code, response.Body)
		}
		service = fixtureServer(t, config)
	}
	page := getAuditPage(service, "", nil)
	challenge := auditCookie(page, auditChallengeCookie)
	response := postAuditCode(service, challenge, challenge.Value, "wrong")
	if response.Code != http.StatusLocked || !strings.Contains(response.Body.String(), "配对功能已锁定") {
		t.Fatalf("third failure returned %d: %s", response.Code, response.Body)
	}
	config.RouteAuditPairingCode = "rotated-code"
	service = fixtureServer(t, config)
	if response := getAuditPage(service, "", nil); response.Code != http.StatusLocked || auditCookie(response, auditChallengeCookie) != nil {
		t.Fatalf("reopened service returned %d: %s", response.Code, response.Body)
	}
	if response := postAuditCode(service, challenge, challenge.Value, config.RouteAuditPairingCode); response.Code != http.StatusLocked {
		t.Fatalf("locked service accepted another submission: %d", response.Code)
	}
}

func TestRouteAuditCodeCanOnlyPairOnce(t *testing.T) {
	config := fixtureConfig(t)
	config.RouteAuditPairingCode = "one-time-code"
	service := fixtureServer(t, config)
	results := make(chan int, 2)
	for range cap(results) {
		go func() {
			results <- submitAuditCode(service, config.RouteAuditPairingCode).Code
		}()
	}
	first, second := <-results, <-results
	if first > second {
		first, second = second, first
	}
	if first != http.StatusSeeOther || second != http.StatusForbidden {
		t.Fatalf("concurrent submissions returned %d and %d", first, second)
	}
}

func submitAuditCode(service *server, code string) *httptest.ResponseRecorder {
	page := getAuditPage(service, "", nil)
	challenge := auditCookie(page, auditChallengeCookie)
	if challenge == nil {
		return page
	}
	return postAuditCode(service, challenge, challenge.Value, code)
}

func postAuditCode(service *server, cookie *http.Cookie, challenge, code string) *httptest.ResponseRecorder {
	form := url.Values{"challenge": {challenge}, "code": {code}}
	req := httptest.NewRequest(http.MethodPost, routeAuditPath, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if cookie != nil {
		req.AddCookie(cookie)
	}
	response := httptest.NewRecorder()
	service.ServeHTTP(response, req)
	return response
}

func getAuditPage(service *server, query string, cookie *http.Cookie) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, routeAuditPath+query, nil)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	response := httptest.NewRecorder()
	service.ServeHTTP(response, req)
	return response
}

func auditCookie(response *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, cookie := range response.Result().Cookies() {
		if cookie.Name == name {
			return cookie
		}
	}
	return nil
}
