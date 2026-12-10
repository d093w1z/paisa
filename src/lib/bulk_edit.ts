import _ from "lodash";
import { format } from "./journal";
import type { LedgerFile, Transaction } from "./utils";

interface OperationResult {
  updated: boolean;
  content: string;
}

export const RECEIVABLES = "Assets:Receivables:";

export function applyChanges(
  files: LedgerFile[],
  transactions: Transaction[],
  operation: string,
  args: any
) {
  let updatedTransactionsCount = 0;
  const transactionsGrouped = _.groupBy(transactions, (t) => t.fileName);
  const newFiles = _.map(files, (file) => {
    const transactions = transactionsGrouped[file.name] || [];

    const lines = file.content.split("\n");
    const sortedTransactions = _.sortBy(transactions, (t) => t.beginLine);
    let lastLine = 0;
    const newLines: string[] = [];
    for (const transaction of sortedTransactions) {
      newLines.push(...lines.slice(lastLine, transaction.beginLine - 1));
      const oldLines = lines.slice(transaction.beginLine - 1, transaction.endLine);
      const text = oldLines.join("\n");

      let result: OperationResult;
      switch (operation) {
        case "rename_account":
          result = renameAccount(text, transaction, args);
          break;
        case "set_category":
          result = setCategory(text, args);
          break;
        case "set_payee":
          result = setPayee(text, args);
          break;
        case "add_tag":
          result = addTag(text, args);
          break;
        case "remove_tag":
          result = removeTag(text, args);
          break;
        case "split":
          result = split(text, transaction, args);
          break;
        case "delete":
          result = deletePending(text, transaction);
          break;
        default:
          result = { updated: false, content: text };
      }
      if (result.updated) {
        updatedTransactionsCount++;
      }
      lastLine = transaction.endLine;
      if (result.updated && result.content === "") {
        // a deleted transaction takes one blank separator line with it
        if (lastLine < lines.length && _.isEmpty(_.trim(lines[lastLine]))) lastLine++;
        continue;
      }
      newLines.push(result.content);
    }

    newLines.push(...lines.slice(lastLine));

    return _.merge({}, file, { content: newLines.join("\n") });
  });

  return {
    newFiles,
    updatedTransactionsCount
  };
}

interface RenameAccountArgs {
  oldAccountName: string;
  newAccountName: string;
}

function renameAccount(
  text: string,
  transaction: Transaction,
  args: RenameAccountArgs
): OperationResult {
  const found = _.some(transaction.postings, (p) => p.account === args.oldAccountName);
  if (!found) {
    return { updated: false, content: text };
  }

  const regex = new RegExp(
    `^((?:\t|\\s{2})\\s*)(${escapeRegExp(args.oldAccountName)})((?:\t|\\s{2}).*|\\s*)$`
  );
  const lines = text.split("\n");
  const content = format(
    _.map(lines, (line) => {
      return line.replace(regex, `$1${args.newAccountName}$3`);
    }).join("\n")
  );

  return { updated: true, content };
}

// --- posting lines

interface PostingLine {
  index: number; // line index within the transaction text
  indent: string;
  account: string;
  amount: string; // "" when implicit
  comment: string;
}

const POSTING_LINE = /^(\s+)([^\s;](?:[^\t;]*?[^\s;])?)(?:(?:\t|\s{2,})([^;]*?))?\s*(;.*)?$/;

function postingLines(lines: string[]): PostingLine[] {
  const out: PostingLine[] = [];
  lines.forEach((line, index) => {
    if (index === 0 || !/^\s/.test(line) || /^\s*;/.test(line) || _.isEmpty(_.trim(line))) return;
    const m = line.match(POSTING_LINE);
    if (m) {
      out.push({
        index,
        indent: m[1],
        account: m[2],
        amount: (m[3] || "").trim(),
        comment: m[4] || ""
      });
    }
  });
  return out;
}

/**
 * The posting that says what a transaction was for: the first Expenses or Income posting, else the first one
 * that is neither a person's share (Assets:Receivables:...) nor the last posting (the money account, which
 * importers write last). Undefined when there is no such posting.
 */
function categoryPosting(postings: PostingLine[]): PostingLine | undefined {
  return (
    _.find(postings, (p) => /^(Expenses|Income)(:|$)/.test(p.account)) ||
    _.find(
      postings.slice(0, -1),
      (p) => !p.account.startsWith(RECEIVABLES) && p.account !== _.last(postings)?.account
    )
  );
}

/** The category of a transaction as Bulk Edit sees it (see categoryPosting). */
export function categoryOf(text: string): string | undefined {
  return categoryPosting(postingLines(text.split("\n")))?.account;
}

function setCategory(text: string, args: { account: string }): OperationResult {
  const account = _.trim(args.account);
  const lines = text.split("\n");
  const category = categoryPosting(postingLines(lines));
  if (!account || !category || category.account === account) {
    return { updated: false, content: text };
  }
  lines[category.index] = lines[category.index].replace(
    new RegExp(`^(\\s+)${escapeRegExp(category.account)}`),
    `$1${account}`
  );
  return { updated: true, content: format(lines.join("\n")) };
}

// --- header: date, status, payee, comment

const HEADER = /^(\S+(?:\s+[*!])?(?:\s+\([^)]*\))?\s+)(.*?)(\s*;.*)?$/;

function setPayee(text: string, args: { payee: string }): OperationResult {
  const payee = _.trim(args.payee).replace(/[;\n]/g, " ");
  const lines = text.split("\n");
  const m = lines[0].match(HEADER);
  if (!payee || !m || m[2] === payee) return { updated: false, content: text };
  lines[0] = m[1] + payee + (m[3] ? "  " + _.trimStart(m[3]) : "");
  return { updated: true, content: lines.join("\n") };
}

function parseTag(tag: string): [string, string] {
  const [name, ...rest] = _.trim(tag).split(":");
  return [_.trim(name), _.trim(rest.join(":"))];
}

function addTag(text: string, args: { tag: string }): OperationResult {
  const [name, value] = parseTag(args.tag);
  if (!/^[\w-]+$/.test(name)) return { updated: false, content: text };
  const lines = text.split("\n");
  const m = lines[0].match(HEADER);
  if (!m) return { updated: false, content: text };
  const comment = (m[3] || "").replace(/^\s*;\s*/, "");
  const tags = comment
    .split(",")
    .map((t) => _.trim(t))
    .filter((t) => t && parseTag(t)[0] !== name);
  const next = tags.concat(`${name}:${value}`).join(", ");
  if (next === comment) return { updated: false, content: text };
  lines[0] = `${_.trimEnd(m[1] + m[2])}  ; ${next}`;
  return { updated: true, content: lines.join("\n") };
}

function removeTag(text: string, args: { tag: string }): OperationResult {
  const [name] = parseTag(args.tag);
  const lines = text.split("\n");
  const m = lines[0].match(HEADER);
  if (!m || !m[3]) return { updated: false, content: text };
  const comment = m[3].replace(/^\s*;\s*/, "");
  const tags = comment
    .split(",")
    .map((t) => _.trim(t))
    .filter(Boolean);
  const kept = tags.filter((t) => parseTag(t)[0] !== name);
  if (kept.length === tags.length) return { updated: false, content: text };
  lines[0] = _.trimEnd(m[1] + m[2]) + (kept.length ? `  ; ${kept.join(", ")}` : "");
  return { updated: true, content: lines.join("\n") };
}

// --- splits: other people's shares are postings to Assets:Receivables:<name>; the category keeps the rest

interface SplitArgs {
  // equal shares between you and everyone named; or, with shares, exact amounts per person
  people?: string[];
  shares?: Record<string, number>;
}

function amountStyle(sample: string) {
  const m = sample.match(
    /^([A-Za-z₹$€£]+)\s?(-?[\d,]*\.?\d+)$|^(-?[\d,]*\.?\d+)\s?([A-Za-z₹$€£]+)$/
  );
  if (!m) return null;
  return { prefix: m[1], suffix: m[4], decimals: (m[2] || m[3]).includes(".") ? 2 : 0 };
}

function formatAmount(style: ReturnType<typeof amountStyle>, value: number, commodity: string) {
  const rounded = Math.round(value * 100) / 100;
  const number = rounded.toFixed(Number.isInteger(rounded) ? style?.decimals ?? 2 : 2);
  if (style?.suffix) return `${number} ${style.suffix}`;
  return `${style?.prefix || commodity} ${number}`;
}

export function personAccount(name: string) {
  const n = _.trim(name);
  return n.startsWith(RECEIVABLES) ? n : RECEIVABLES + n.replace(/[:;\s]+/g, " ").trim();
}

function split(text: string, transaction: Transaction, args: SplitArgs): OperationResult {
  const lines = text.split("\n");
  const postings = postingLines(lines);
  const category = categoryPosting(postings);
  if (!category) return { updated: false, content: text };
  const amountOf = (account: string) =>
    _.sumBy(
      transaction.postings.filter((p) => p.account === account),
      (p) => p.amount
    );
  const oldShares = postings.filter((p) => p.account.startsWith(RECEIVABLES));
  // the whole bill: your part (the category) and everyone's existing shares
  const total =
    amountOf(category.account) +
    _.sumBy(_.uniqBy(oldShares, "account"), (p) => amountOf(p.account));
  let shares: Record<string, number>;
  if (args.shares) {
    shares = _.mapKeys(args.shares, (_v, k) => personAccount(k));
  } else {
    const people = _.uniq((args.people || []).map(personAccount)).filter((a) => a !== RECEIVABLES);
    const each = Math.trunc((total * 100) / (people.length + 1)) / 100; // you keep the remainder
    shares = Object.fromEntries(people.map((p) => [p, each]));
  }
  shares = _.pickBy(shares, (v) => Math.abs(v) >= 0.005);
  const others = _.sum(Object.values(shares));
  if (Math.abs(others) > Math.abs(total) + 0.001) return { updated: false, content: text };

  const sample = _.find(postings, (p) => p.amount !== "");
  const style = sample ? amountStyle(sample.amount) : null;
  const commodity = transaction.postings[0]?.commodity || "INR";
  const width = (account: string) => _.padEnd(account, 40);
  const dropped = new Set(oldShares.map((p) => p.index));
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (dropped.has(i)) return;
    if (i !== category.index) {
      out.push(line);
      return;
    }
    const mine = total - others;
    if (category.amount === "") {
      out.push(line); // implicit: it keeps balancing the entry
    } else if (Math.abs(mine) >= 0.005) {
      // explicit amount: rewrite it; nothing left for you (others paid it all) drops the line
      out.push(
        `${category.indent}${width(category.account)}  ${formatAmount(style, mine, commodity)}${
          category.comment ? "  " + category.comment : ""
        }`
      );
    }
    for (const [account, value] of Object.entries(shares)) {
      out.push(`${category.indent}${width(account)}  ${formatAmount(style, value, commodity)}`);
    }
  });
  const content = format(out.join("\n"));
  return { updated: content !== text, content };
}

// --- delete: only entries not yet confirmed (pending, "!"); a cleared entry is the bank's record

function deletePending(text: string, transaction: Transaction): OperationResult {
  const pending = _.every(transaction.postings, (p) => p.status === "pending");
  if (!pending) return { updated: false, content: text };
  return { updated: true, content: "" };
}

function escapeRegExp(text: string) {
  return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}
