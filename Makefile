BUILD_ID ?= $(shell git rev-parse --short=12 HEAD 2>/dev/null || echo development)
ARTIFACT ?= $(CURDIR)/out/go-release/$(BUILD_ID)

.PHONY: test-go release-go

test-go:
	go test -race ./cmd/... ./internal/...

release-go:
	npm run build:web
	mkdir -p "$(ARTIFACT)/web" "$(ARTIFACT)/content"
	go build -trimpath -ldflags "-X main.buildID=$(BUILD_ID)" -o "$(ARTIFACT)/portal" ./cmd/portal
	go build -trimpath -o "$(ARTIFACT)/portal-release" ./cmd/portal-release
	cp -a web/dist "$(ARTIFACT)/web/"
	cp -a messages "$(ARTIFACT)/"
	cp -a content/skills "$(ARTIFACT)/content/"
	printf '%s\n' "$(BUILD_ID)" > "$(ARTIFACT)/BUILD_ID"
