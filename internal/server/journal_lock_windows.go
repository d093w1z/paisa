//go:build windows

package server

func lockJournalDir(dir string) func() { return func() {} }
