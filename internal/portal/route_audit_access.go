package portal

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"errors"
	"html/template"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	routeAuditPath       = "/admin/routing"
	auditSessionCookie   = "portal-routing-session"
	auditChallengeCookie = "portal-routing-challenge"
	auditPairingLimit    = 3
	auditSessionLifetime = 400 * 24 * time.Hour
)

type routeAuditAccessState struct {
	Failures    int
	SessionHash string
}

type routeAuditAccess struct {
	mu          sync.Mutex
	path        string
	codeHash    [sha256.Size]byte
	hasCode     bool
	unavailable bool
	state       routeAuditAccessState
}

func openRouteAuditAccess(root, code string) *routeAuditAccess {
	path := filepath.Join(root, "route-audit-access.json")
	_, err := os.Stat(path)
	missing := errors.Is(err, os.ErrNotExist)
	code = strings.TrimSpace(code)
	if missing && code == "" {
		return nil
	}
	access := &routeAuditAccess{path: path, codeHash: sha256.Sum256([]byte(code)), hasCode: code != ""}
	if !missing && (!readJSONFile(path, 4096, &access.state) || !access.state.valid()) {
		access.unavailable = true
		log.Print("routing audit: unable to load pairing state")
	}
	return access
}

func (state routeAuditAccessState) valid() bool {
	if state.SessionHash == "" {
		return state.Failures >= 0 && state.Failures <= auditPairingLimit
	}
	hash, err := hex.DecodeString(state.SessionHash)
	return state.Failures == 0 && err == nil && len(hash) == sha256.Size
}

func (access *routeAuditAccess) protect(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Robots-Tag", "noindex")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		session, _ := r.Cookie(auditSessionCookie)
		access.mu.Lock()
		state := access.state
		unavailable := access.unavailable
		access.mu.Unlock()
		if !unavailable && session != nil && state.SessionHash != "" &&
			subtle.ConstantTimeCompare([]byte(contentHash(session.Value)), []byte(state.SessionHash)) == 1 {
			setAuditCookie(w, r, auditSessionCookie, session.Value, auditSessionLifetime)
			if r.Method == http.MethodPost {
				http.Redirect(w, r, routeAuditPath, http.StatusSeeOther)
				return
			}
			next(w, r)
			return
		}
		access.pair(w, r)
	}
}

func (access *routeAuditAccess) pair(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
			http.Error(w, "Invalid pairing request.", http.StatusForbidden)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		if err := r.ParseForm(); err != nil {
			http.Error(w, "Invalid pairing request.", http.StatusBadRequest)
			return
		}
		challenge, _ := r.Cookie(auditChallengeCookie)
		if challenge == nil || challenge.Value == "" ||
			subtle.ConstantTimeCompare([]byte(challenge.Value), []byte(r.PostForm.Get("challenge"))) != 1 {
			http.Error(w, "Invalid pairing request.", http.StatusForbidden)
			return
		}
	}

	access.mu.Lock()
	status, message := access.pairingStatus()
	if r.Method == http.MethodPost && status == http.StatusOK {
		code := sha256.Sum256([]byte(strings.TrimSpace(r.PostForm.Get("code"))))
		if subtle.ConstantTimeCompare(code[:], access.codeHash[:]) == 1 {
			token := rand.Text()
			if access.save(routeAuditAccessState{SessionHash: contentHash(token)}) {
				access.mu.Unlock()
				setAuditCookie(w, r, auditSessionCookie, token, auditSessionLifetime)
				setAuditCookie(w, r, auditChallengeCookie, "", -time.Second)
				http.Redirect(w, r, routeAuditPath, http.StatusSeeOther)
				return
			}
		} else if access.save(routeAuditAccessState{Failures: access.state.Failures + 1}) {
			status, message = access.pairingStatus()
			if status == http.StatusOK {
				message = "配对码不正确。"
			}
		}
		if access.unavailable {
			status, message = access.pairingStatus()
		}
	}
	remaining := auditPairingLimit - access.state.Failures
	access.mu.Unlock()

	data := struct {
		Challenge string
		Message   string
		Remaining int
	}{Message: message, Remaining: remaining}
	if status == http.StatusOK {
		data.Challenge = rand.Text()
		setAuditCookie(w, r, auditChallengeCookie, data.Challenge, 15*time.Minute)
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	if err := routeAuditPairPage.Execute(w, data); err != nil {
		log.Printf("routing audit: render pairing page: %v", err)
	}
}

func (access *routeAuditAccess) pairingStatus() (int, string) {
	switch {
	case access.unavailable:
		return http.StatusServiceUnavailable, "暂时无法读取或保存配对状态。"
	case access.state.Failures >= auditPairingLimit:
		return http.StatusLocked, "连续三次输入错误，配对功能已锁定。"
	case access.state.SessionHash != "":
		return http.StatusForbidden, "配对码已使用。请打开已配对的浏览器。"
	case !access.hasCode:
		return http.StatusForbidden, "尚未配置配对码。"
	default:
		return http.StatusOK, ""
	}
}

func (access *routeAuditAccess) save(state routeAuditAccessState) bool {
	if err := writeJSONFile(access.path, state); err != nil {
		log.Printf("routing audit: unable to save pairing state: %v", err)
		access.unavailable = true
		return false
	}
	access.state = state
	return true
}

func setAuditCookie(w http.ResponseWriter, r *http.Request, name, value string, lifetime time.Duration) {
	host := r.Host
	if hostname, _, err := net.SplitHostPort(host); err == nil {
		host = hostname
	}
	host = strings.Trim(host, "[]")
	loopback := strings.EqualFold(host, "localhost") || net.ParseIP(host).IsLoopback()
	peer, _, _ := net.SplitHostPort(r.RemoteAddr)
	directLoopback := loopback && net.ParseIP(peer).IsLoopback() && r.Header.Get("X-Forwarded-Host") == ""
	sameSite := http.SameSiteStrictMode
	if name == auditSessionCookie {
		sameSite = http.SameSiteLaxMode
	}
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: value, Path: routeAuditPath, HttpOnly: true, Secure: r.TLS != nil || !directLoopback,
		SameSite: sameSite, MaxAge: int(lifetime / time.Second), Expires: time.Now().Add(lifetime).UTC(),
	})
}

//go:embed route_audit_pair.html
var routeAuditPairHTML string

var routeAuditPairPage = template.Must(template.New("routing-pair").Parse(routeAuditPairHTML))
