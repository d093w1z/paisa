package transaction

import (
	"time"

	"github.com/ananthakumaran/paisa/internal/model/posting"
	"github.com/ananthakumaran/paisa/internal/query"
	"github.com/ananthakumaran/paisa/internal/utils"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

type Transaction struct {
	ID           string            `json:"id"`
	Date         time.Time         `json:"date"`
	Payee        string            `json:"payee"`
	Postings     []posting.Posting `json:"postings"`
	TagRecurring string            `json:"tag_recurring"`
	TagPeriod    string            `json:"tag_period"`
	BeginLine    uint64            `json:"beginLine"`
	EndLine      uint64            `json:"endLine"`
	FileName     string            `json:"fileName"`
	Note         string            `json:"note"`
}

var tcache utils.Lazy[map[string]Transaction]

func loadTransactionCache(db *gorm.DB) map[string]Transaction {
	postings := query.Init(db).All()
	transactions := make(map[string]Transaction)

	for _, t := range Build(postings) {
		transactions[t.ID] = t
	}
	return transactions
}

func GetById(db *gorm.DB, id string) (Transaction, bool) {
	t, found := tcache.Get(func() map[string]Transaction { return loadTransactionCache(db) })[id]
	return t, found
}

func ClearCache() {
	tcache.Clear()
}

func Build(postings []posting.Posting) []Transaction {
	grouped := lo.GroupBy(postings, func(p posting.Posting) string { return p.TransactionID })
	return lo.Map(lo.Values(grouped), func(ps []posting.Posting, _ int) Transaction {
		sample := ps[0]
		var tagRecurring string
		var tagPeriod string
		for _, p := range ps {
			if p.TagRecurring != "" {
				tagRecurring = p.TagRecurring
			}

			if p.TagPeriod != "" {
				tagPeriod = p.TagPeriod
			}
		}
		return Transaction{
			ID:           sample.TransactionID,
			Date:         sample.Date,
			Payee:        sample.Payee,
			Postings:     ps,
			TagRecurring: tagRecurring,
			TagPeriod:    tagPeriod,
			BeginLine:    sample.TransactionBeginLine,
			EndLine:      sample.TransactionEndLine,
			Note:         sample.TransactionNote,
			FileName:     sample.FileName,
		}
	})

}
