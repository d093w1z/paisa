import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fs from "fs";

import { applyChanges } from "./bulk_edit";
import type { LedgerFile } from "./utils";
import _ from "lodash";

describe("bulk_editor", () => {
  const before = fs.readFileSync("fixture/main.ledger");
  const transactions = JSON.parse(fs.readFileSync("fixture/main.transactions.json").toString());
  fs.readdirSync("fixture/bulk_edit").forEach((dir) => {
    test(dir, () => {
      const files = fs.readdirSync(`fixture/bulk_edit/${dir}`);
      for (const file of files) {
        const [name, extension] = file.split(".");
        if (extension === "ledger") {
          const args = JSON.parse(
            fs.readFileSync(`fixture/bulk_edit/${dir}/${name}.json`).toString()
          );
          const after = fs.readFileSync(`fixture/bulk_edit/${dir}/${name}.ledger`).toString();
          const ledgerFile: LedgerFile = {
            type: "file",
            name: "main.ledger",
            content: before.toString(),
            versions: []
          };
          const {
            newFiles: [newLedgerFile]
          } = applyChanges([ledgerFile], transactions, dir, args);
          assert.strictEqual(_.trim(newLedgerFile.content), _.trim(after.toString()));
        }
      }
    });
  });
});

// Entries as ledger-writer writes them: category first, the money account last (implicit), tags in the header.
describe("bulk_editor operations", () => {
  const content = `2026-12-08 ! Big Tree Entertai  ; src:sms, ch:card, dk:aa
    Expenses:Entertainment:Movies             INR 200.00
    Liabilities:CC:HDFC-Swiggy

2026-12-08 ! Msw*Big Tree  ; src:email-alert, dk:bb
    Expenses:Food:Dining                      INR 1750.00
    Assets:Receivables:Sanika                 INR 1750.00
    Liabilities:CC:HDFC-Swiggy

2026-11-02 * Dad's card bill  ; src:statement, dk:cc
    Expenses:Family:DadCard                   INR 14067.33
    Assets:Bank:Federal:Savings
`;
  const posting = (account: string, amount: number, status: string) =>
    ({ account, amount, status, commodity: "INR" }) as any;
  const txns: any[] = [
    {
      fileName: "pending.ledger",
      beginLine: 1,
      endLine: 3,
      postings: [
        posting("Expenses:Entertainment:Movies", 200, "pending"),
        posting("Liabilities:CC:HDFC-Swiggy", -200, "pending")
      ]
    },
    {
      fileName: "pending.ledger",
      beginLine: 5,
      endLine: 8,
      postings: [
        posting("Expenses:Food:Dining", 1750, "pending"),
        posting("Assets:Receivables:Sanika", 1750, "pending"),
        posting("Liabilities:CC:HDFC-Swiggy", -3500, "pending")
      ]
    },
    {
      fileName: "pending.ledger",
      beginLine: 10,
      endLine: 12,
      postings: [
        posting("Expenses:Family:DadCard", 14067.33, "cleared"),
        posting("Assets:Bank:Federal:Savings", -14067.33, "cleared")
      ]
    }
  ];
  const file: LedgerFile = { type: "file", name: "pending.ledger", content, versions: [] };
  const run = (op: string, args: any, only = txns) => {
    const { newFiles, updatedTransactionsCount } = applyChanges([file], only, op, args);
    return { text: newFiles[0].content, count: updatedTransactionsCount };
  };

  test("set_category changes only the category, keeping shares and the money account", () => {
    const { text, count } = run(
      "set_category",
      { account: "Expenses:Food:Snacks" },
      txns.slice(0, 2)
    );
    assert.strictEqual(count, 2);
    assert.match(text, /Big Tree Entertai.*\n {4}Expenses:Food:Snacks +INR 200\.00\n/);
    assert.match(
      text,
      /Msw\*Big Tree.*\n {4}Expenses:Food:Snacks +INR 1750\.00\n {4}Assets:Receivables:Sanika/
    );
    assert.match(text, /Expenses:Family:DadCard/); // not selected: untouched
  });

  test("set_payee keeps status and tags", () => {
    const { text } = run("set_payee", { payee: "BookMyShow snacks" }, [txns[0]]);
    assert.match(text, /^2026-12-08 ! BookMyShow snacks {2}; src:sms, ch:card, dk:aa$/m);
  });

  test("add_tag and remove_tag edit the header comment", () => {
    const added = run("add_tag", { tag: "recurring:monthly" }, [txns[2]]).text;
    assert.match(
      added,
      /^2026-11-02 \* Dad's card bill {2}; src:statement, dk:cc, recurring:monthly$/m
    );
    const file2 = { ...file, content: added };
    const { newFiles } = applyChanges([file2], [txns[2]], "remove_tag", { tag: "recurring" });
    assert.match(newFiles[0].content, /^2026-11-02 \* Dad's card bill {2}; src:statement, dk:cc$/m);
  });

  test("split equally replaces the old shares, the category keeps the rest", () => {
    const { text } = run("split", { people: ["Sanika", "Trisha"] }, [txns[1]]);
    assert.match(
      text,
      / {4}Expenses:Food:Dining +INR 1166\.68\n {4}Assets:Receivables:Sanika +INR 1166\.66\n {4}Assets:Receivables:Trisha +INR 1166\.66\n {4}Liabilities:CC:HDFC-Swiggy/
    );
  });

  test("split with exact shares; no people undoes the split", () => {
    const exact = run("split", { shares: { Sanika: 50 } }, [txns[0]]).text;
    assert.match(
      exact,
      / {4}Expenses:Entertainment:Movies +INR 150\.00\n {4}Assets:Receivables:Sanika +INR 50\.00\n/
    );
    const undone = run("split", { people: [] }, [txns[1]]).text;
    assert.match(undone, / {4}Expenses:Food:Dining +INR 3500\.00\n {4}Liabilities:CC:HDFC-Swiggy/);
    assert.doesNotMatch(undone, /Sanika/);
  });

  test("delete removes pending entries only", () => {
    const { text, count } = run("delete", {}, [txns[0], txns[2]]);
    assert.strictEqual(count, 1);
    assert.doesNotMatch(text, /Big Tree Entertai/);
    assert.match(text, /^2026-12-08 ! Msw\*Big Tree/);
    assert.match(text, /Dad's card bill/);
  });
});
