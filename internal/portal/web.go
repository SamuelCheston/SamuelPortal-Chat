package portal

import (
	"bytes"
	"html/template"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

var pageMetadata = template.Must(template.New("metadata").Parse(`
    <title>{{.Title}}</title>
    <meta name="description" content="{{.Description}}">
    <meta name="application-name" content="{{.Title}}">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="{{.Canonical}}">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="{{.Title}}">
    <meta property="og:title" content="{{.Title}}">
    <meta property="og:description" content="{{.Description}}">
    <meta property="og:url" content="{{.Canonical}}">
    <meta property="og:locale" content="{{.Locale}}">
    <meta property="og:locale:alternate" content="{{.Alternate}}">
    <meta property="og:image" content="{{.Canonical}}opengraph-image">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="{{.Title}}">
    <meta name="twitter:description" content="{{.Description}}">
    <meta name="twitter:image" content="{{.Canonical}}twitter-image">
`))

var notFoundPage = template.Must(template.New("404").Parse(`<!doctype html>
<html lang="{{.Language}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{{.Title}}</title></head>
<body><main><h1>{{.Title}}</h1><p>{{.Description}}</p><a href="/">{{.Home}}</a></main></body></html>`))

func (s *server) registerWeb() {
	s.mux.HandleFunc("GET /{$}", s.home)
	s.mux.HandleFunc("GET /robots.txt", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("User-agent: *\nAllow: /\nDisallow: /api/\n"))
	})
	s.mux.HandleFunc("GET /manifest.webmanifest", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/manifest+json")
		_, _ = w.Write([]byte(`{"name":"Samuel's Personal Portal","short_name":"Samuel Portal","description":"Ask about Samuel's projects, ecosystems, and games.","start_url":"/","display":"standalone","background_color":"#f4f1ea","theme_color":"#1f6b4f","icons":[{"src":"/icon.svg","sizes":"any","type":"image/svg+xml","purpose":"any"}]}`))
	})
	for route, file := range map[string]string{
		"/icon.svg": "icon.svg", "/opengraph-image": "share-card.png", "/twitter-image": "share-card.png",
	} {
		s.mux.HandleFunc("GET "+route, func(w http.ResponseWriter, r *http.Request) {
			http.ServeFile(w, r, filepath.Join(s.config.Web, file))
		})
	}
	s.mux.HandleFunc("GET /assets/{file}", func(w http.ResponseWriter, r *http.Request) {
		file := r.PathValue("file")
		if file == "." || file == ".." || strings.ContainsAny(file, "/\\") {
			http.NotFound(w, r)
			return
		}
		if info, err := os.Stat(filepath.Join(s.config.Web, "assets", file)); err != nil || !info.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		http.ServeFile(w, r, filepath.Join(s.config.Web, "assets", file))
	})
	s.mux.HandleFunc("GET /", s.notFound)
}

func (s *server) home(w http.ResponseWriter, r *http.Request) {
	raw, err := os.ReadFile(filepath.Join(s.config.Web, "index.html"))
	if err != nil {
		http.Error(w, "Portal assets unavailable.", http.StatusServiceUnavailable)
		return
	}
	language := requestLocale(r)
	messages := s.catalogs[language].Metadata
	canonical := strings.TrimRight(s.config.SiteURL, "/") + "/"
	locale, alternate := "en_US", "zh_CN"
	if language == "zh-CN" {
		locale, alternate = alternate, locale
	}
	var meta bytes.Buffer
	data := map[string]string{
		"Title": messages["title"], "Description": messages["description"],
		"Canonical": canonical, "Locale": locale, "Alternate": alternate,
	}
	if err := pageMetadata.Execute(&meta, data); err != nil {
		http.Error(w, "Portal metadata unavailable.", http.StatusInternalServerError)
		return
	}
	page := strings.Replace(string(raw), `<html lang="en">`, `<html lang="`+language+`">`, 1)
	page = strings.Replace(page, "<!-- portal-metadata -->", meta.String(), 1)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Add("Vary", "Cookie")
	w.Header().Add("Vary", "Accept-Language")
	_, _ = w.Write([]byte(page))
}

func (s *server) notFound(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		http.NotFound(w, r)
		return
	}
	language := requestLocale(r)
	messages := s.catalogs[language].NotFound
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Add("Vary", "Cookie")
	w.Header().Add("Vary", "Accept-Language")
	w.WriteHeader(http.StatusNotFound)
	_ = notFoundPage.Execute(w, map[string]string{
		"Language": language, "Title": messages["title"], "Description": messages["description"], "Home": messages["home"],
	})
}
