//go:build !windows

package server

import (
	"os"
	"path/filepath"
	"syscall"

	log "github.com/sirupsen/logrus"
)

// lockJournalDir takes the exclusive flock on dir/.writer.lock if that file
// exists, and returns the release function. No lock file: nothing to do.
func lockJournalDir(dir string) func() {
	f, err := os.OpenFile(filepath.Join(dir, JournalLockFile), os.O_RDWR, 0)
	if err != nil {
		return func() {}
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX); err != nil {
		log.Warn("journal lock: ", err)
		f.Close()
		return func() {}
	}
	return func() { f.Close() } // closing releases the flock
}
