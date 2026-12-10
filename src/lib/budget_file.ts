// budget.ledger, written by the Budget page's form: one `~ monthly` rule per period with a budget.
// Changing the budget in a later month ends the current rule there and starts a new one, so past
// months keep the budget they had.

export const BUDGET_FILE = "budget.ledger";

export interface BudgetLine {
  account: string;
  amount: number;
}

export interface BudgetRule {
  from: string; // YYYY-MM
  to?: string; // YYYY-MM, exclusive
  funding: string; // the account the money comes from (the balancing posting)
  lines: BudgetLine[];
}

const HEADER =
  /^~\s+monthly\s+from\s+(\d{4}-\d{2})(?:-\d{2})?(?:\s+to\s+(\d{4}-\d{2})(?:-\d{2})?)?\s*$/i;
const POSTING = /^\s+(\S(?:.*?\S)?)(?:\s{2,}\S*?\s*(-?[\d,]+(?:\.\d+)?)\s*\S*)?\s*(?:;.*)?$/;

export function parseBudget(text: string): BudgetRule[] {
  const rules: BudgetRule[] = [];
  let rule: BudgetRule | null = null;
  for (const line of text.split("\n")) {
    const h = line.match(HEADER);
    if (h) {
      rule = { from: h[1], to: h[2], funding: "", lines: [] };
      rules.push(rule);
      continue;
    }
    if (!rule || !/^\s+\S/.test(line) || /^\s+;/.test(line)) {
      if (!line.trim()) rule = null;
      continue;
    }
    const p = line.match(POSTING);
    if (!p) continue;
    if (p[2] === undefined) rule.funding = p[1];
    else rule.lines.push({ account: p[1], amount: parseFloat(p[2].replace(/,/g, "")) });
  }
  return rules;
}

/** The rule in force in `month` (YYYY-MM), if any. */
export function activeRule(rules: BudgetRule[], month: string): BudgetRule | undefined {
  return rules.find((r) => r.from <= month && (!r.to || month < r.to));
}

function format(rule: BudgetRule, currency: string): string {
  const width = Math.max(30, ...rule.lines.map((l) => l.account.length + 4));
  return [
    `~ monthly from ${rule.from}${rule.to ? ` to ${rule.to}` : ""}`,
    ...rule.lines.map((l) => `    ${l.account.padEnd(width)}${currency} ${l.amount.toFixed(2)}`),
    `    ${rule.funding}`
  ].join("\n");
}

/** The new file after setting this month's budget to `lines` (empty = no budget from now on). */
export function setBudget(
  text: string,
  month: string,
  lines: BudgetLine[],
  funding: string,
  currency: string
): string {
  // earlier months keep their rule (ended at `month` if it ran past it); later ones are replaced
  const rules = parseBudget(text)
    .filter((r) => r.from < month)
    .map((r) => (!r.to || r.to > month ? { ...r, to: month } : r));
  const kept = lines.filter((l) => l.account && l.amount > 0);
  if (kept.length) rules.push({ from: month, funding, lines: kept });
  return (
    [
      "; Monthly budgets, set on Paisa's Budget page (Set budgets). Each rule covers the months",
      "; from..to; a change made in a later month starts a new rule, so past months keep theirs.",
      "",
      rules.map((r) => format(r, currency)).join("\n\n")
    ].join("\n") + "\n"
  );
}
