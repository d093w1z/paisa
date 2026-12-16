package accounting

import (
	"github.com/ananthakumaran/paisa/internal/model/posting"
	"github.com/ananthakumaran/paisa/internal/utils"
	"golang.org/x/exp/slices"
	"gorm.io/gorm"
)

var acache utils.Lazy[[]string]

func loadAccountCache(db *gorm.DB) []string {
	var accounts []string
	db.Model(&posting.Posting{}).Distinct().Pluck("Account", &accounts)
	return accounts
}

func AllAccounts(db *gorm.DB) []string {
	return acache.Get(func() []string { return loadAccountCache(db) })
}

func IsLeafAccount(db *gorm.DB, account string) bool {
	return slices.Contains(AllAccounts(db), account)
}

func ClearCache() {
	acache.Clear()
}
