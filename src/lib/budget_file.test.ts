import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { activeRule, parseBudget, setBudget } from "./budget_file";

describe("budget file", () => {
  const food = (amount: number) => [{ account: "Expenses:Food", amount }];

  test("first budget, then a change in the same month replaces it", () => {
    let text = setBudget("", "2026-12", food(9000), "Assets:Bank", "INR");
    assert.match(text, /~ monthly from 2026-12\n {4}Expenses:Food +INR 9000\.00\n {4}Assets:Bank/);
    text = setBudget(
      text,
      "2026-12",
      [...food(7000), { account: "Expenses:Fun", amount: 4000 }],
      "Assets:Bank",
      "INR"
    );
    const rules = parseBudget(text);
    assert.equal(rules.length, 1);
    assert.deepEqual(rules[0].lines, [...food(7000), { account: "Expenses:Fun", amount: 4000 }]);
  });

  test("a change in a later month keeps the earlier months' budget", () => {
    let text = setBudget("", "2026-12", food(9000), "Assets:Bank", "INR");
    text = setBudget(text, "2027-03", food(10000), "Assets:Bank", "INR");
    const rules = parseBudget(text);
    assert.deepEqual(
      rules.map((r) => [r.from, r.to, r.lines[0].amount, r.funding]),
      [
        ["2026-12", "2027-03", 9000, "Assets:Bank"],
        ["2027-03", undefined, 10000, "Assets:Bank"]
      ]
    );
    assert.equal(activeRule(rules, "2027-02").lines[0].amount, 9000);
    assert.equal(activeRule(rules, "2027-05").lines[0].amount, 10000);
    // clearing every line ends the budget from that month
    const none = parseBudget(setBudget(text, "2027-06", [], "Assets:Bank", "INR"));
    assert.equal(activeRule(none, "2027-06"), undefined);
    assert.equal(activeRule(none, "2027-04").lines[0].amount, 10000);
  });

  test("reads hand-written rules", () => {
    const rules = parseBudget(
      "~ Monthly from 2026-11-01\n    Expenses:Food   ₹9,000 ; groceries\n    Expenses:Rent  INR 15000.50\n    Assets:Checking\n"
    );
    assert.deepEqual(rules, [
      {
        from: "2026-11",
        to: undefined,
        funding: "Assets:Checking",
        lines: [
          { account: "Expenses:Food", amount: 9000 },
          { account: "Expenses:Rent", amount: 15000.5 }
        ]
      }
    ]);
  });
});
