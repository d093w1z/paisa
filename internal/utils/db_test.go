package utils

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/ananthakumaran/paisa/internal/config"
	"github.com/stretchr/testify/require"
)

// A journal sync can write for longer than the driver's default 5s; the other writers have to wait for it.
func TestOpenDBWaitsForALongSync(t *testing.T) {
	path := filepath.Join(t.TempDir(), "paisa.db")
	content, err := json.Marshal(map[string]string{"journal_path": "main.ledger", "db_path": path})
	require.NoError(t, err)
	require.NoError(t, config.LoadConfig(content, ""))

	db, err := OpenDB()
	require.NoError(t, err)
	var timeout int
	require.NoError(t, db.Raw("PRAGMA busy_timeout").Scan(&timeout).Error)
	require.Equal(t, 60000, timeout)
	require.NoError(t, db.Exec("CREATE TABLE t (id INTEGER)").Error)
	require.FileExists(t, path)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	require.NoError(t, sqlDB.Close())
}
