package server

import (
	"crypto/sha256"
	"encoding/hex"
)

// JournalLockFile is the lock another journal writer (e.g. ledger-writer)
// holds while it changes files. When it exists in the journal directory,
// saves from Paisa take it too, so the two never interleave.
const JournalLockFile = ".writer.lock"

func contentSha256(content []byte) string {
	sum := sha256.Sum256(content)
	return hex.EncodeToString(sum[:])
}
