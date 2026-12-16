package utils

import (
	"sync"
	"sync/atomic"
)

// Lazy is a value loaded on first use and dropped by Clear, which is safe while others load or read it: they
// keep the value they started with, and the next Get loads a new one.
type Lazy[T any] struct {
	current atomic.Pointer[lazyValue[T]]
}

type lazyValue[T any] struct {
	once  sync.Once
	value T
}

func (l *Lazy[T]) Get(load func() T) T {
	v := l.current.Load()
	for v == nil {
		l.current.CompareAndSwap(nil, &lazyValue[T]{})
		v = l.current.Load()
	}
	v.once.Do(func() { v.value = load() })
	return v.value
}

func (l *Lazy[T]) Clear() {
	l.current.Store(nil)
}
