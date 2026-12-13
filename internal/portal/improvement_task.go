package portal

import (
	"bytes"
	"cmp"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	maxImprovementTaskSamples  = 128
	maxImprovementTaskDuration = 6 * time.Hour
	maxImprovementArtifactSize = 256 << 20
)

type improvementTaskInput struct {
	Purpose string   `json:"purpose"`
	Samples []string `json:"samples"`
}

type improvementTaskSample struct {
	ID        string            `json:"id"`
	ExpiresAt time.Time         `json:"expiresAt"`
	Rating    string            `json:"rating,omitempty"`
	Reason    string            `json:"reason,omitempty"`
	Turns     []improvementTurn `json:"turns"`
}

type improvementTaskReport struct {
	Examples int `json:"examples"`
	Compared int `json:"compared"`
}

type improvementTaskResult struct {
	ID        string                `json:"id"`
	Purpose   string                `json:"purpose"`
	CreatedAt time.Time             `json:"createdAt"`
	EndAt     time.Time             `json:"endAt"`
	Samples   []string              `json:"samples"`
	Report    improvementTaskReport `json:"report"`
	Artifact  bool                  `json:"artifact"`
}

type improvementWorkerInput struct {
	Purpose string                  `json:"purpose"`
	Samples []improvementTaskSample `json:"samples"`
}

type improvementTask struct {
	id       string
	ctx      context.Context
	cancel   context.CancelFunc
	work     string
	done     chan struct{}
	eraseErr error
	input    improvementWorkerInput
}

func (store *improvementStore) registerTask(ctx context.Context, request improvementTaskInput) (*improvementTask, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if len(store.tasks) > 0 {
		return nil, errImprovementFull
	}
	maxEnd := store.now().Add(maxImprovementTaskDuration)
	input := improvementWorkerInput{Purpose: request.Purpose}
	for _, id := range request.Samples {
		record, err := store.currentSample(id)
		if err != nil {
			return nil, err
		}
		if record.Review != "both" && record.Review != request.Purpose {
			return nil, errImprovementConflict
		}
		turns := record.Turns
		if request.Purpose == "training" {
			turns = record.Targets
		}
		if len(turns) == 0 {
			return nil, errImprovementConflict
		}
		input.Samples = append(input.Samples, improvementTaskSample{
			ID: record.ID, ExpiresAt: record.ExpiresAt, Rating: record.Rating,
			Reason: record.Reason, Turns: turns,
		})
		if record.ExpiresAt.Before(maxEnd) {
			maxEnd = record.ExpiresAt
		}
	}
	// The sandbox receives approved text on stdin. Its only persistent writable
	// mount is this per-task workspace, which is always scrubbed at the end.
	base := filepath.Join(store.root, "task-work")
	if err := os.MkdirAll(base, 0700); err != nil {
		return nil, err
	}
	work, err := os.MkdirTemp(base, "task-")
	if err != nil {
		return nil, err
	}
	taskCtx, cancel := context.WithTimeout(ctx, maxEnd.Sub(store.now()))
	task := &improvementTask{
		id: filepath.Base(work), work: work, ctx: taskCtx, cancel: cancel,
		done: make(chan struct{}), input: input,
	}
	if store.tasks == nil {
		store.tasks = make(map[string]*improvementTask)
	}
	store.tasks[task.id] = task
	return task, nil
}

func (store *improvementStore) cancelSampleTasks(id string) func() error {
	var tasks []*improvementTask
	for _, task := range store.tasks {
		if !slices.ContainsFunc(task.input.Samples, func(sample improvementTaskSample) bool { return id == sample.ID }) {
			continue
		}
		task.cancel()
		tasks = append(tasks, task)
	}
	return func() error {
		var outcome error
		for _, task := range tasks {
			<-task.done
			outcome = errors.Join(outcome, task.eraseErr)
		}
		return outcome
	}
}

func (store *improvementStore) finishTask(task *improvementTask) {
	task.cancel()
	task.eraseErr = os.RemoveAll(task.work)
	close(task.done)
	if task.eraseErr == nil {
		store.mu.Lock()
		delete(store.tasks, task.id)
		store.mu.Unlock()
	}
}

func (store *improvementStore) cleanupTaskWork() error {
	store.mu.Lock()
	defer store.mu.Unlock()
	base := filepath.Join(store.root, "task-work")
	entries, err := os.ReadDir(base)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var result error
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() || !strings.HasPrefix(name, "task-") {
			continue
		}
		if task := store.tasks[name]; task != nil {
			select {
			case <-task.done:
			default:
				continue
			}
		}
		err := os.RemoveAll(filepath.Join(base, name))
		if err == nil {
			delete(store.tasks, name)
		}
		result = errors.Join(result, err)
	}
	return result
}

// Older processes could leave a result directory without a manifest on interruption.
func (store *improvementStore) cleanupIncompleteTaskResults() error {
	base := filepath.Join(store.root, "task-results")
	entries, err := os.ReadDir(base)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var result error
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "task-") {
			continue
		}
		directory := filepath.Join(base, entry.Name())
		if _, err := os.Lstat(filepath.Join(directory, "manifest.json")); errors.Is(err, fs.ErrNotExist) {
			result = errors.Join(result, os.RemoveAll(directory))
		} else if err != nil {
			result = errors.Join(result, err)
		}
	}
	return result
}

func (worker improvementWorkers) run(task *improvementTask) error {
	body, err := json.Marshal(task.input)
	if err != nil {
		return err
	}
	args := []string{
		"--die-with-parent", "--new-session", "--unshare-all", "--clearenv",
		"--ro-bind", "/usr", "/usr",
		"--symlink", "usr/bin", "/bin",
		"--symlink", "usr/lib", "/lib",
		"--symlink", "usr/lib64", "/lib64",
		"--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
		"--ro-bind", worker.source, "/lab", "--bind", task.work, "/work",
		"--setenv", "PATH", "/usr/bin", "--setenv", "HOME", "/tmp",
		"--setenv", "PYTHONNOUSERSITE", "1", "--setenv", "PYTHONDONTWRITEBYTECODE", "1",
		"--chdir", "/work",
	}
	if worker.models != "" {
		args = append(args, "--ro-bind", worker.models, "/models")
	}
	args = append(args, "--", "/usr/bin/python3", "/lab/"+worker.script)
	command := exec.CommandContext(task.ctx, "bwrap", args...)
	command.Stdin = bytes.NewReader(body)
	command.WaitDelay = 5 * time.Second
	return command.Run()
}

func (store *improvementStore) collectTask(task *improvementTask, request improvementTaskInput, started time.Time) (improvementTaskResult, error) {
	result := improvementTaskResult{
		ID: task.id, Purpose: request.Purpose, CreatedAt: started, EndAt: store.now().UTC(), Samples: request.Samples,
	}
	path := filepath.Join(task.work, "summary.json")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return result, errImprovementConflict
	}
	if err := readImprovementFile(path, 2048, &result.Report); err != nil ||
		result.Report.Examples < 1 || result.Report.Examples > totalTaskTurns(task) ||
		result.Report.Compared < 0 || result.Report.Compared > result.Report.Examples {
		return result, errImprovementConflict
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if task.ctx.Err() != nil {
		return result, errImprovementConflict
	}
	for _, id := range request.Samples {
		if _, err := store.currentSample(id); err != nil {
			return result, errImprovementConflict
		}
	}
	// The only retained training result may be the model weights. The input,
	// dataset shards and all intermediate state stay in the erased sandbox.
	if request.Purpose == "training" {
		artifact := filepath.Join(task.work, "result.safetensors")
		if err := validateImprovementArtifact(artifact); err != nil {
			return result, err
		}
		result.Artifact = true
	}
	staging, err := os.MkdirTemp(task.work, "result-")
	if err != nil {
		return result, err
	}
	if result.Artifact {
		artifact := filepath.Join(task.work, "result.safetensors")
		if err := os.Chmod(artifact, 0600); err != nil {
			return result, err
		}
		if err := os.Rename(artifact, filepath.Join(staging, "result.safetensors")); err != nil {
			return result, err
		}
	}
	if err := writeJSONFile(filepath.Join(staging, "manifest.json"), result); err != nil {
		return result, err
	}
	base := filepath.Join(store.root, "task-results")
	if err := os.MkdirAll(base, 0700); err != nil {
		return result, err
	}
	if err := os.Rename(staging, filepath.Join(base, task.id)); err != nil {
		return result, err
	}
	return result, nil
}

func totalTaskTurns(task *improvementTask) int {
	count := 0
	for _, sample := range task.input.Samples {
		count += len(sample.Turns)
	}
	return count
}

var tensorName = regexp.MustCompile(`^[a-zA-Z0-9_.-]{1,256}$`)

var tensorBytes = map[string]uint64{
	"BOOL": 1, "I8": 1, "U8": 1, "F8_E4M3": 1, "F8_E5M2": 1,
	"I16": 2, "U16": 2, "F16": 2, "BF16": 2,
	"I32": 4, "U32": 4, "F32": 4, "I64": 8, "U64": 8, "F64": 8,
}

// Safetensors objects require unique keys. encoding/json otherwise keeps the last value.
func tensorObject(raw []byte) (map[string]json.RawMessage, error) {
	d := json.NewDecoder(bytes.NewReader(raw))
	if token, err := d.Token(); err != nil || token != json.Delim('{') {
		return nil, errImprovementConflict
	}
	fields := make(map[string]json.RawMessage)
	for d.More() {
		token, err := d.Token()
		key, ok := token.(string)
		if err != nil || !ok || fields[key] != nil {
			return nil, errImprovementConflict
		}
		var value json.RawMessage
		if err := d.Decode(&value); err != nil {
			return nil, errImprovementConflict
		}
		fields[key] = value
	}
	if token, err := d.Token(); err != nil || token != json.Delim('}') {
		return nil, errImprovementConflict
	}
	if _, err := d.Token(); err != io.EOF {
		return nil, errImprovementConflict
	}
	return fields, nil
}

func validateImprovementArtifact(path string) error {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 10 || info.Size() > maxImprovementArtifactSize {
		return errImprovementConflict
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	var length uint64
	if err := binary.Read(file, binary.LittleEndian, &length); err != nil || length < 2 || length > 1<<20 || length >= uint64(info.Size()-8) {
		return errImprovementConflict
	}
	header := make([]byte, length)
	if _, err := io.ReadFull(file, header); err != nil || header[0] != '{' || !utf8.Valid(header) {
		return errImprovementConflict
	}
	tensors, err := tensorObject(header)
	if err != nil {
		return errImprovementConflict
	}
	dataLength := uint64(info.Size()-8) - length
	type tensorRange struct{ start, end uint64 }
	ranges := make([]tensorRange, 0, len(tensors))
	for name, raw := range tensors {
		fields, err := tensorObject(raw)
		if err != nil {
			return errImprovementConflict
		}
		if name == "__metadata__" {
			var format string
			if len(fields) != 1 || json.Unmarshal(fields["format"], &format) != nil || format != "pt" {
				return errImprovementConflict
			}
			continue
		}
		var tensor struct {
			Type    string   `json:"dtype"`
			Shape   []uint64 `json:"shape"`
			Offsets []uint64 `json:"data_offsets"`
		}
		if !tensorName.MatchString(name) || decodeImprovement(bytes.NewReader(raw), &tensor) != nil ||
			len(fields) != 3 || fields["dtype"] == nil || fields["shape"] == nil || fields["data_offsets"] == nil ||
			tensor.Shape == nil || len(tensor.Offsets) != 2 ||
			tensor.Offsets[0] > tensor.Offsets[1] || tensor.Offsets[1] > dataLength {
			return errImprovementConflict
		}
		size := tensorBytes[tensor.Type]
		if size == 0 {
			return errImprovementConflict
		}
		if slices.Contains(tensor.Shape, 0) {
			size = 0
		} else {
			for _, dimension := range tensor.Shape {
				if dimension > dataLength/size {
					return errImprovementConflict
				}
				size *= dimension
			}
		}
		start, end := tensor.Offsets[0], tensor.Offsets[1]
		if end-start != size {
			return errImprovementConflict
		}
		ranges = append(ranges, tensorRange{start, end})
	}
	slices.SortFunc(ranges, func(a, b tensorRange) int {
		if order := cmp.Compare(a.start, b.start); order != 0 {
			return order
		}
		return cmp.Compare(a.end, b.end)
	})
	var covered uint64
	for _, span := range ranges {
		if span.start != covered {
			return errImprovementConflict
		}
		covered = span.end
	}
	if covered != dataLength {
		return errImprovementConflict
	}
	return nil
}

func (store *improvementStore) taskHandler(worker improvementWorkers) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /tasks", func(w http.ResponseWriter, r *http.Request) {
		var request improvementTaskInput
		if decodeImprovement(http.MaxBytesReader(w, r.Body, 16<<10), &request) != nil ||
			(request.Purpose != "training" && request.Purpose != "evaluation") ||
			len(request.Samples) == 0 || len(request.Samples) > maxImprovementTaskSamples {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid task"})
			return
		}
		seen := make(map[string]bool, len(request.Samples))
		for _, id := range request.Samples {
			if !improvementID.MatchString(id) || seen[id] {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid sample IDs"})
				return
			}
			seen[id] = true
		}
		started := store.now().UTC()
		task, err := store.registerTask(r.Context(), request)
		if err != nil {
			improvementReviewFailure(w, err)
			return
		}
		defer store.finishTask(task)
		if err := worker.run(task); err != nil {
			if task.ctx.Err() != nil {
				improvementReviewFailure(w, errImprovementConflict)
			} else {
				improvementReviewFailure(w, err)
			}
			return
		}
		result, err := store.collectTask(task, request, started)
		if err != nil {
			improvementReviewFailure(w, err)
			return
		}
		writeJSON(w, http.StatusOK, result)
	})
	return mux
}
