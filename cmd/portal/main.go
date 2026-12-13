package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/SamuelCheston/SamuelPortal-Chat/internal/portal"
)

var buildID = "development"
var releaseFAQ = "false"

func main() {
	addr := flag.String("listen", "127.0.0.1:2800", "HTTP listen address")
	root := flag.String("root", ".", "directory containing messages and content")
	web := flag.String("web", "web/dist", "directory containing the React build")
	prepare := flag.Bool("prepare", false, "prepare versioned requests from JSON Lines on stdin")
	local := flag.Bool("local", false, "prepare requests using local retrieval only")
	prewarm := flag.Bool("prewarm", false, "populate the shared Chinese translation cache")
	flag.Parse()

	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	config := portal.ConfigFromEnvironment(*root, *web, buildID)
	if _, configured := os.LookupEnv("ROUTER_PYBOT_FAQ"); !configured && releaseFAQ == "true" {
		config.AnswerRouting.PyBotFAQ = config.AnswerRouting.PyBot.BaseURL != ""
	}
	if *prepare {
		if err := portal.Snapshots(ctx, config, os.Stdin, os.Stdout, *local); err != nil {
			log.Fatal(err)
		}
		return
	}
	if *prewarm {
		limit, err := strconv.Atoi(os.Getenv("TRANSLATION_PREWARM_LIMIT"))
		if err != nil {
			limit = 50
		}
		if err := portal.Prewarm(ctx, config, limit, os.Stdout); err != nil {
			log.Fatal(err)
		}
		return
	}
	app, err := portal.NewWithContext(ctx, config)
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{
		Addr:              *addr,
		Handler:           app,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	go func() {
		<-ctx.Done()
		shutdown, stop := context.WithTimeout(context.Background(), 15*time.Second)
		defer stop()
		if err := server.Shutdown(shutdown); err != nil {
			log.Printf("shutdown: %v", err)
			_ = server.Close()
		}
	}()

	log.Printf("starting BUILD_ID=%s listen=%s", buildID, *addr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
