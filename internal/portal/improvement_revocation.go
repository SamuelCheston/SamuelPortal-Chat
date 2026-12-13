package portal

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type improvementRevocation struct {
	KeyHash     string    `json:"keyHash"`
	RevokedAt   time.Time `json:"revokedAt"`
	RetainUntil time.Time `json:"retainUntil"`
}

func (store *improvementStore) revocationPath(id string) string {
	return filepath.Join(store.revocations, id+".json")
}

func (store *improvementStore) readRevocation(id string) (improvementRevocation, error) {
	var entry improvementRevocation
	err := readImprovementFile(store.revocationPath(id), 2048, &entry)
	if err == nil && (!improvementKey.MatchString(entry.KeyHash) ||
		entry.RevokedAt.IsZero() || !entry.RevokedAt.Before(entry.RetainUntil)) {
		err = errors.New("invalid sample revocation")
	}
	return entry, err
}

func (store *improvementStore) revoke(path string, receipt improvementReceipt, keyHash string, now time.Time) error {
	entry := improvementRevocation{
		KeyHash: keyHash, RevokedAt: now, RetainUntil: now.Add(improvementReplayWindow),
	}
	if expiry := receipt.ExpiresAt.Add(improvementReplayWindow); expiry.After(entry.RetainUntil) {
		entry.RetainUntil = expiry
	}
	// Write the independent revocation before erasing the body. A restart or
	// an attempted restore after either step must honor the revocation first.
	if err := writeJSONFile(store.revocationPath(receipt.ID), entry); err != nil {
		return err
	}
	return store.tombstone(path, receipt, keyHash, now)
}

func (store *improvementStore) sweepRevocations(now time.Time) error {
	results, err := os.ReadDir(store.revocations)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var failures error
	for _, result := range results {
		id := strings.TrimSuffix(result.Name(), ".json")
		if !improvementID.MatchString(id) || result.Name() != id+".json" {
			continue
		}
		entry, err := store.readRevocation(id)
		if err == nil && !now.Before(entry.RetainUntil) {
			err = os.Remove(store.revocationPath(id))
		}
		failures = errors.Join(failures, err)
	}
	return failures
}
