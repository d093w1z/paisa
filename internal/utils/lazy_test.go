package utils

import (
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestLazyLoadsOnceUntilCleared(t *testing.T) {
	var l Lazy[int]
	loads := 0
	load := func() int { loads++; return loads }
	assert.Equal(t, 1, l.Get(load))
	assert.Equal(t, 1, l.Get(load))
	l.Clear()
	assert.Equal(t, 2, l.Get(load))
}

// A sync clearing the caches while a page loaded them stopped Paisa ("unlock of unlocked mutex").
func TestLazyClearedWhileLoading(t *testing.T) {
	var l Lazy[map[int]int]
	got := l.Get(func() map[int]int {
		l.Clear()
		return map[int]int{1: 1}
	})
	assert.Equal(t, 1, got[1])

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 2000; j++ {
				if j%5 == 0 {
					l.Clear()
				}
				if l.Get(func() map[int]int { return map[int]int{1: 1} })[1] != 1 {
					t.Error("read a cache that isn't loaded")
				}
			}
		}()
	}
	wg.Wait()
}
