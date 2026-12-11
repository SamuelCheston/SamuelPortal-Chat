package portal

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

func contentHash(text string) string {
	hash := sha256.Sum256([]byte(text))
	return hex.EncodeToString(hash[:])
}

func readJSONFile(path string, maximum int64, destination any) bool {
	raw, err := boundedFile(path, maximum)
	return err == nil && int64(len(raw)) <= maximum && json.Unmarshal(raw, destination) == nil
}

func writeJSONFile(path string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	temporary, err := os.CreateTemp(filepath.Dir(path), ".portal-cache-*")
	if err != nil {
		return err
	}
	defer os.Remove(temporary.Name())
	_, writeErr := temporary.Write(data)
	closeErr := temporary.Close()
	if writeErr != nil {
		return writeErr
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(temporary.Name(), path)
}

type cacheRecord[T any] struct {
	Version   int   `json:"version"`
	StoredAt  int64 `json:"storedAt"`
	ExpiresAt int64 `json:"expiresAt"`
	Value     T     `json:"value"`
}

func cached[T any](path string, maxAge time.Duration) (T, bool) {
	var record cacheRecord[T]
	now := time.Now()
	ok := readJSONFile(path, 8<<20, &record) && record.Version == 1 &&
		record.ExpiresAt > now.UnixMilli() &&
		(maxAge <= 0 || now.Sub(time.UnixMilli(record.StoredAt)) < maxAge)
	return record.Value, ok
}

func cache[T any](path string, value T, ttl time.Duration) error {
	now := time.Now()
	return writeJSONFile(path, cacheRecord[T]{1, now.UnixMilli(), now.Add(ttl).UnixMilli(), value})
}
