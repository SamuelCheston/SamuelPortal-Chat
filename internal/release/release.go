package release

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

type Pair struct {
	BuildID          string `json:"buildId"`
	ReferenceVersion string `json:"referenceVersion"`
}

type releaseSource struct {
	App        string `json:"app"`
	References string `json:"references"`
}

type Config struct {
	Root      string
	HealthURL string
	Unit      string
	MinCount  int
	Timeout   time.Duration
	Restart   func(context.Context, string) error
	Stop      func(context.Context, string) error
}

type referenceManifest struct {
	Version int    `json:"formatVersion"`
	Content string `json:"contentVersion"`
	Files   []struct {
		Path   string `json:"path"`
		SHA256 string `json:"sha256"`
	} `json:"files"`
}

var buildPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$`)
var digestPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

func pairID(pair Pair) string { return pair.BuildID + "-" + pair.ReferenceVersion[:16] }

func Stage(config Config, app, references string) (Pair, error) {
	lock, err := acquire(config.Root)
	if err != nil {
		return Pair{}, err
	}
	defer lock.Close()
	return stage(config, app, references)
}

func stage(config Config, app, references string) (Pair, error) {
	raw, err := os.ReadFile(filepath.Join(app, "BUILD_ID"))
	if err != nil {
		return Pair{}, err
	}
	pair := Pair{BuildID: strings.TrimSpace(string(raw))}
	if !buildPattern.MatchString(pair.BuildID) {
		return Pair{}, errors.New("invalid application BUILD_ID")
	}
	releases := filepath.Join(config.Root, "releases")
	if err := os.MkdirAll(releases, 0755); err != nil {
		return Pair{}, err
	}
	stage, err := os.MkdirTemp(releases, ".staging-")
	if err != nil {
		return Pair{}, err
	}
	defer os.RemoveAll(stage)
	for _, directory := range []string{"messages", "content/skills", "web/dist"} {
		if err := copyTree(filepath.Join(app, filepath.FromSlash(directory)), filepath.Join(stage, filepath.FromSlash(directory))); err != nil {
			return Pair{}, fmt.Errorf("stage %s: %w", directory, err)
		}
	}
	for _, file := range []string{"portal", "BUILD_ID"} {
		if err := copyFile(filepath.Join(app, file), filepath.Join(stage, file)); err != nil {
			return Pair{}, err
		}
	}
	for _, file := range []string{"portal", "messages/en.json", "messages/zh-CN.json", "content/skills/portal-fixed/SKILL.md", "web/dist/index.html"} {
		entry, err := os.Stat(filepath.Join(stage, filepath.FromSlash(file)))
		if err != nil || !entry.Mode().IsRegular() || entry.Size() == 0 {
			return Pair{}, fmt.Errorf("missing application artifact %s", file)
		}
		if file == "portal" && entry.Mode()&0111 == 0 {
			return Pair{}, errors.New("portal artifact is not executable")
		}
	}
	pinnedReferences, err := filepath.EvalSymlinks(references)
	if err != nil {
		return Pair{}, fmt.Errorf("resolve reference pack: %w", err)
	}
	if err := copyTree(pinnedReferences, filepath.Join(stage, "references")); err != nil {
		return Pair{}, err
	}
	pair.ReferenceVersion, err = VerifyReferences(filepath.Join(stage, "references"))
	if err != nil {
		return Pair{}, err
	}
	destination := filepath.Join(releases, pairID(pair))
	if _, err := os.Stat(destination); err == nil {
		if existing, err := readPair(destination); err == nil && existing == pair {
			return pair, nil
		}
		return Pair{}, errors.New("release directory contains a different manifest")
	} else if !errors.Is(err, os.ErrNotExist) {
		return Pair{}, err
	}
	data, err := json.Marshal(pair)
	if err != nil {
		return Pair{}, err
	}
	if err := os.WriteFile(filepath.Join(stage, "release.json"), append(data, '\n'), 0644); err != nil {
		return Pair{}, err
	}
	if err := os.Chmod(stage, 0755); err != nil {
		return Pair{}, err
	}
	return pair, os.Rename(stage, destination)
}

func VerifyReferences(directory string) (string, error) {
	var manifest referenceManifest
	if err := readJSON(filepath.Join(directory, "references-manifest.json"), &manifest); err != nil {
		return "", err
	}
	if manifest.Version != 1 || !digestPattern.MatchString(manifest.Content) || len(manifest.Files) == 0 {
		return "", errors.New("invalid reference pack manifest")
	}
	hash := sha256.New()
	expected := make(map[string]bool)
	previous := ""
	for _, file := range manifest.Files {
		if !fs.ValidPath(file.Path) || strings.Contains(file.Path, "\\") || file.Path <= previous || !digestPattern.MatchString(file.SHA256) ||
			(file.Path != "content/config/projects.json" && !strings.HasPrefix(file.Path, "content/references/")) {
			return "", fmt.Errorf("invalid reference path %q", file.Path)
		}
		previous = file.Path
		expected[file.Path] = true
		digest, err := hashFile(filepath.Join(directory, filepath.FromSlash(file.Path)))
		if err != nil || digest != file.SHA256 {
			return "", fmt.Errorf("reference digest mismatch for %s", file.Path)
		}
		fmt.Fprintf(hash, "%s\x00%s\n", file.Path, digest)
	}
	if !expected["content/config/projects.json"] || manifest.Content != hex.EncodeToString(hash.Sum(nil)) {
		return "", errors.New("reference pack version mismatch")
	}
	err := fs.WalkDir(os.DirFS(directory), ".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || path == "references-manifest.json" || expected[path] {
			return nil
		}
		return fmt.Errorf("unexpected file in reference pack: %s", path)
	})
	if err != nil {
		return "", err
	}
	return manifest.Content, nil
}

func copyTree(source, destination string) error {
	return fs.WalkDir(os.DirFS(source), ".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		output := filepath.Join(destination, filepath.FromSlash(path))
		if entry.IsDir() {
			return os.MkdirAll(output, 0755)
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("non-regular release file: %s", path)
		}
		return copyFile(filepath.Join(source, filepath.FromSlash(path)), output)
	})
}

func copyFile(source, destination string) error {
	entry, err := os.Lstat(source)
	if err != nil {
		return err
	}
	if !entry.Mode().IsRegular() {
		return fmt.Errorf("non-regular release file: %s", source)
	}
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	file, err := os.OpenFile(destination, os.O_CREATE|os.O_EXCL|os.O_WRONLY, entry.Mode().Perm()&0755)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(file, input)
	closeErr := file.Close()
	return errors.Join(copyErr, closeErr)
}

func hashFile(path string) (string, error) {
	entry, err := os.Lstat(path)
	if err != nil {
		return "", err
	}
	if !entry.Mode().IsRegular() {
		return "", errors.New("not a regular file")
	}
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func acquire(root string) (*os.File, error) {
	if err := os.MkdirAll(root, 0755); err != nil {
		return nil, err
	}
	lock, err := os.OpenFile(filepath.Join(root, "release.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		lock.Close()
		return nil, fmt.Errorf("another release operation holds the lock: %w", err)
	}
	return lock, nil
}

func readJSON(path string, target any) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	return json.NewDecoder(io.LimitReader(file, 2<<20)).Decode(target)
}

func readPair(directory string) (Pair, error) {
	var pair Pair
	err := readJSON(filepath.Join(directory, "release.json"), &pair)
	if err == nil && (!buildPattern.MatchString(pair.BuildID) || !digestPattern.MatchString(pair.ReferenceVersion)) {
		err = errors.New("invalid release manifest")
	}
	return pair, err
}

func setLink(root, name, dest string) error {
	temp, err := os.MkdirTemp(root, ".release-link-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temp)
	link := filepath.Join(temp, "link")
	if err := os.Symlink(dest, link); err != nil {
		return err
	}
	path := filepath.Join(root, name)
	if info, err := os.Lstat(path); err == nil && info.Mode()&os.ModeSymlink == 0 {
		return fmt.Errorf("release path %s is not a symlink", name)
	}
	return os.Rename(link, path)
}

func currentLink(root, name string) (string, error) {
	value, err := os.Readlink(filepath.Join(root, name))
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	parts := strings.Split(value, string(filepath.Separator))
	if len(parts) != 2 || parts[0] != "releases" || !validReleaseID(parts[1]) {
		return "", fmt.Errorf("invalid release link %s", name)
	}
	return value, nil
}

func validReleaseID(value string) bool {
	if len(value) < 18 {
		return false
	}
	build := value[:len(value)-17]
	suffix := value[len(value)-16:]
	return buildPattern.MatchString(build) && value[len(value)-17] == '-' &&
		strings.IndexFunc(suffix, func(char rune) bool { return !strings.ContainsRune("0123456789abcdef", char) }) < 0
}

func Activate(ctx context.Context, config Config, id string) error {
	lock, err := acquire(config.Root)
	if err != nil {
		return err
	}
	defer lock.Close()
	if !validReleaseID(id) {
		return errors.New("invalid release ID")
	}
	return switchRelease(ctx, config, filepath.Join("releases", id))
}

func Rollback(ctx context.Context, config Config) error {
	lock, err := acquire(config.Root)
	if err != nil {
		return err
	}
	defer lock.Close()
	previous, err := currentLink(config.Root, "previous")
	if err != nil || previous == "" {
		return errors.Join(err, errors.New("no previous release recorded"))
	}
	return switchRelease(ctx, config, previous)
}

func Update(ctx context.Context, config Config, desired string) error {
	lock, err := acquire(config.Root)
	if err != nil {
		return err
	}
	defer lock.Close()
	var input releaseSource
	err = readJSON(desired, &input)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if input.App == "" || input.References == "" {
		return errors.New("desired release requires app and references directories")
	}
	pair, err := stage(config, input.App, input.References)
	if err != nil {
		return err
	}
	return switchRelease(ctx, config, filepath.Join("releases", pairID(pair)))
}

func switchRelease(ctx context.Context, config Config, next string) error {
	current, err := currentLink(config.Root, "current")
	if err != nil || current == next {
		return err
	}
	// Validate both link names before touching the live release.
	if _, err := currentLink(config.Root, "previous"); err != nil {
		return err
	}
	pair, err := readPair(filepath.Join(config.Root, next))
	if err != nil {
		return err
	}
	if filepath.Base(next) != pairID(pair) {
		return errors.New("release directory does not match its manifest")
	}
	if err := setLink(config.Root, "current", next); err != nil {
		return err
	}
	err = restartAndCheck(ctx, config, pair)
	if err == nil && current != "" {
		err = setLink(config.Root, "previous", current)
	}
	if err == nil {
		return nil
	}
	if current == "" {
		stop := config.Stop
		if stop == nil {
			stop = func(ctx context.Context, unit string) error {
				return exec.CommandContext(ctx, "systemctl", "--user", "stop", unit).Run()
			}
		}
		stopCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
		defer cancel()
		stopErr := stop(stopCtx, config.Unit)
		removeErr := os.Remove(filepath.Join(config.Root, "current"))
		return errors.Join(err, stopErr, removeErr)
	}
	if restoreErr := setLink(config.Root, "current", current); restoreErr != nil {
		return errors.Join(err, restoreErr)
	}
	original, oldErr := readPair(filepath.Join(config.Root, current))
	if oldErr != nil {
		return errors.Join(err, oldErr)
	}
	if rollbackErr := restartAndCheck(context.WithoutCancel(ctx), config, original); rollbackErr != nil {
		return errors.Join(err, fmt.Errorf("rollback health: %w", rollbackErr))
	}
	return fmt.Errorf("activation failed and previous release was restored: %w", err)
}

func restartAndCheck(ctx context.Context, config Config, expected Pair) error {
	if config.Timeout <= 0 {
		config.Timeout = 45 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, config.Timeout)
	defer cancel()
	restart := config.Restart
	if restart == nil {
		restart = func(ctx context.Context, unit string) error {
			return exec.CommandContext(ctx, "systemctl", "--user", "restart", unit).Run()
		}
	}
	if err := restart(ctx, config.Unit); err != nil {
		return fmt.Errorf("restart %s: %w", config.Unit, err)
	}
	client := &http.Client{Timeout: 3 * time.Second}
	probe := func() bool {
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, config.HealthURL, nil)
		if err != nil {
			return false
		}
		response, err := client.Do(request)
		if err != nil {
			return false
		}
		defer response.Body.Close()
		var health struct {
			OK               bool
			BuildID          string
			ReferenceVersion string
			ReferenceCount   int
			ModelMode        string
		}
		return response.StatusCode == 200 && json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&health) == nil &&
			health.OK && health.BuildID == expected.BuildID && health.ReferenceVersion == expected.ReferenceVersion &&
			health.ReferenceCount >= config.MinCount && slices.Contains([]string{"live", "mock"}, health.ModelMode)
	}
	ticker := time.NewTicker(200 * time.Millisecond)
	defer ticker.Stop()
	for {
		if probe() {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("health did not confirm %s: %w", pairID(expected), ctx.Err())
		case <-ticker.C:
		}
	}
}

func ID(pair Pair) string { return pairID(pair) }
