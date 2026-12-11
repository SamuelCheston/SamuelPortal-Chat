package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/SamuelCheston/SamuelPortal-Chat/internal/release"
)

func main() {
	root := flag.String("root", "", "release root with releases/, current and previous")
	app := flag.String("app", "", "Go application artifact directory to stage")
	references := flag.String("references", "", "verified reference pack directory to stage")
	activate := flag.String("activate", "", "activate a staged application and reference pair")
	rollback := flag.Bool("rollback", false, "activate the previously healthy release")
	update := flag.String("update", "", "apply the desired release JSON if present")
	health := flag.String("health", "http://127.0.0.1:3320/api/health", "health endpoint for the selected service")
	unit := flag.String("unit", "samuel-portal-go.service", "systemd user unit")
	count := flag.Int("min-references", 80, "minimum reference count required for activation")
	timeout := flag.Duration("health-timeout", 45*time.Second, "restart and health timeout")
	flag.Parse()
	if *root == "" {
		log.Fatal("-root is required")
	}
	absolute, err := filepath.Abs(*root)
	if err != nil {
		log.Fatal(err)
	}
	config := release.Config{Root: absolute, HealthURL: *health, Unit: *unit, MinCount: *count, Timeout: *timeout}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	switch {
	case *app != "" && *references != "" && *activate == "" && !*rollback && *update == "":
		var pair release.Pair
		if pair, err = release.Stage(config, *app, *references); err == nil {
			fmt.Println(release.ID(pair))
		}
	case *activate != "" && *app == "" && *references == "" && !*rollback && *update == "":
		err = release.Activate(ctx, config, *activate)
	case *rollback && *app == "" && *references == "" && *activate == "" && *update == "":
		err = release.Rollback(ctx, config)
	case *update != "" && *app == "" && *references == "" && *activate == "" && !*rollback:
		err = release.Update(ctx, config, *update)
	default:
		log.Fatal("select one release operation")
	}
	if err != nil {
		log.Fatal(err)
	}
}
