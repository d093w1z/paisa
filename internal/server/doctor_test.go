package server

import (
	"testing"

	"github.com/ananthakumaran/paisa/internal/config"
	"github.com/stretchr/testify/require"
)

func TestDoctorIgnore(t *testing.T) {
	require.NoError(t, config.LoadConfig([]byte(`
journal_path: main.ledger
db_path: paisa.db
doctor_ignore:
  - issue: Debit Entry
    account: Expenses:*
  - issue: Negative Balance
    account: Assets:Transfers:CardPayments
`), ""))
	t.Cleanup(func() {
		require.NoError(t, config.LoadConfig([]byte("journal_path: main.ledger\ndb_path: paisa.db\n"), ""))
	})

	require.True(t, ignored("Debit Entry", "Expenses:Food:Delivery"))
	require.False(t, ignored("Credit Entry", "Expenses:Food:Delivery"))
	require.True(t, ignored("Negative Balance", "Assets:Transfers:CardPayments"))
	require.False(t, ignored("Negative Balance", "Assets:Bank:Federal:Savings"))

	require.Error(t, config.LoadConfig([]byte("journal_path: main.ledger\ndb_path: paisa.db\ndoctor_ignore:\n  - issue: Typo\n    account: X\n"), ""))
}
