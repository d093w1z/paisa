<script lang="ts">
  // Review queue UI. All logic (rewriting entries, learning rules, declaring accounts) lives in
  // ledger-writer; this page only collects the choice and posts it through /api/writer.
  import {
    ajax,
    formatCurrency,
    type ReviewGroup,
    type ReviewItem,
    type ReviewList,
    type ReviewStats,
    type ReviewResult,
    type EditResult,
    type WriterError,
    type WriterTxn
  } from "$lib/utils";
  import { toast } from "bulma-toast";
  import _ from "lodash";
  import { onMount, tick } from "svelte";
  import CategorySelect from "$lib/components/CategorySelect.svelte";
  import SplitShares, { type Share, type SplitBy } from "$lib/components/SplitShares.svelte";
  import TxnEditor, { RECV, mineOf, shortName } from "$lib/components/TxnEditor.svelte";
  import dayjs from "dayjs";

  const CATEGORY_ROOTS = [
    "Expenses:",
    "Income:",
    "Assets:Transfers:",
    "Assets:Investments:",
    "Assets:Receivables:",
    "Liabilities:EMI:"
  ];

  // single: one transaction (the "Each transaction" view); date: the group's newest transaction
  type Row = ReviewGroup & {
    name: string;
    category: string;
    learn: boolean;
    open: boolean;
    single?: boolean;
    date: string;
  };

  let rows: Row[] = [];
  let txnRows: Row[] = [];
  let items: ReviewItem[] = [];
  let stats: ReviewStats | null = null;
  let accounts: string[] = [];
  let categories: string[] = [];
  let error = "";
  let saving: Record<string, boolean> = {};
  let filter = "";

  const REASONS: Record<string, string> = {
    unknown_account: "New card or account",
    unknown_sender: "New sender",
    parse_failed: "Message not understood",
    payslip: "Payslip waiting",
    statement: "Statement not imported"
  };

  function failed<T>(res: T | WriterError): res is WriterError {
    return !!res && typeof res === "object" && "error" in res;
  }

  function notify(message: string, ok = true) {
    toast({ message, type: ok ? "is-success" : "is-danger", duration: ok ? 3000 : 10000 });
  }

  async function load() {
    const [groups, all, accts] = await Promise.all([
      ajax("/api/writer/review?group=payee"),
      ajax("/api/writer/review"),
      ajax("/api/writer/accounts")
    ]);
    if (failed(groups) || failed(all) || failed(accts)) {
      error = [groups, all, accts].filter(failed).map((e) => e.error)[0];
      return;
    }
    error = "";
    ({ items, stats } = all as ReviewList<ReviewItem>);
    accounts = accts;
    categories = accounts.filter((a) => CATEGORY_ROOTS.some((r) => a.startsWith(r)));
    // a reload keeps what was typed or ticked on the rows that are still here
    const typed = _.keyBy([...rows, ...txnRows], rowId);
    const keep = (r: Row): Row => ({
      ...r,
      ..._.pick(typed[rowId(r)], ["name", "category", "learn", "open"])
    });
    const byPayee = _.groupBy(items, (i) => (i.payee_raw || "").toLowerCase());
    rows = groups.items.map((g) => {
      const its = byPayee[(g.payee_raw || "").toLowerCase()] || [];
      const date = _.max(its.map((i) => i.date)) || "";
      return keep({
        ...g,
        name: its[0]?.payee || g.payee_raw,
        category: "",
        learn: true,
        open: g.reason !== "uncategorized", // its question and buttons are inside
        date
      });
    });
    txnRows = items.map((i) =>
      keep({
        payee_raw: i.payee_raw,
        id: i.id,
        count: 1,
        total: i.amount || "0",
        reason: i.reason,
        ids: [i.id],
        accounts: [i.account],
        name: i.payee || i.payee_raw,
        category: "",
        learn: false,
        open: i.reason !== "uncategorized",
        single: true,
        date: i.date,
        suggestions: i.suggestions
      })
    );
  }

  // View and sort live in the browser only (per viewer); the queue itself comes from the writer.
  const SORTS: Record<string, [string, (r: Row) => unknown, "asc" | "desc"]> = {
    count: ["Most transactions", () => 0, "asc"], // the writer's order: count, then amount
    amount: ["Largest amount", (r) => Math.abs(Number(r.total)), "desc"],
    newest: ["Newest", (r) => r.date, "desc"],
    oldest: ["Oldest", (r) => r.date, "asc"],
    payee: ["Payee A–Z", (r) => (r.payee_raw || "").toLowerCase(), "asc"]
  };
  const saved = (k: string, d: string) => {
    try {
      return localStorage.getItem("review." + k) || d;
    } catch {
      return d;
    }
  };
  let view = saved("view", "payee");
  let sort = saved("sort", "count");
  let direction = "all";
  $: try {
    localStorage.setItem("review.view", view);
    localStorage.setItem("review.sort", sort);
  } catch {
    /* private window: not remembered */
  }

  // Queue and Find are tabs, each keeping its own scroll position.
  let tab =
    typeof location !== "undefined" && /^#(recategorize|split=\d+)$/.test(location.hash)
      ? "find"
      : "queue";
  const scrollOf: Record<string, number> = {};
  async function show(t: string) {
    scrollOf[tab] = window.scrollY;
    tab = t;
    await tick();
    window.scrollTo(0, scrollOf[t] ?? 0);
  }

  const keyOf = (r: Row) => (r.single ? `#${r.id}` : r.payee_raw);
  const rowId = (r: Row) => r.reason + keyOf(r);

  function confirmNew(account: string): boolean | null {
    if (accounts.includes(account)) return false;
    if (!CATEGORY_ROOTS.some((r) => account.startsWith(r))) {
      notify(
        `${account} doesn't exist. New categories must start with ${CATEGORY_ROOTS.join(", ")}`,
        false
      );
      return null;
    }
    return confirm(`Create new category ${account}?`) ? true : null;
  }

  async function post(
    route: "/api/writer/review" | "/api/writer/review/:id",
    body: object,
    id?: number
  ) {
    const options = { method: "POST", body: JSON.stringify(body) };
    return id === undefined
      ? ((await ajax("/api/writer/review", options)) as ReviewResult | WriterError)
      : await ajax("/api/writer/review/:id", options, { id: String(id) });
  }

  type Entry = {
    id?: number;
    payee_raw?: string;
    account: string;
    payee?: string;
    make_rule?: boolean;
    new_account?: boolean;
  };

  function entriesFor(row: Row, account: string, learn: boolean): Entry[] {
    const payee = row.name.trim() || undefined;
    account = account.trim();
    if (!account) return [];
    const which = row.single ? { id: row.id } : { payee_raw: row.payee_raw };
    return [{ ...which, account, payee, make_rule: learn }];
  }

  async function runBatch(entries: Entry[], from: Row[]) {
    const busy = from.map(keyOf);
    if (entries.length === 0) return notify("Pick a category first", false);
    const isNew: Record<string, boolean> = {};
    for (const a of _.uniq(entries.map((e) => e.account))) {
      const n = confirmNew(a);
      if (n === null) return;
      isNew[a] = n;
    }
    busy.forEach((k) => (saving[k] = true));
    try {
      const res = await ajax("/api/writer/review/batch", {
        method: "POST",
        body: JSON.stringify({
          items: entries.map((e) => ({ ...e, new_account: isNew[e.account] }))
        })
      });
      if (failed(res)) return notify(`Nothing saved: ${res.error}`, false);
      const rules = res.rules?.length ? `, ${res.rules.length} rule(s) learned` : "";
      notify(`${res.resolved.length} transactions categorized${rules}`);
      const ids = from.flatMap(itemsOf).map((i) => i.txn_id);
      last =
        from.length === 1
          ? {
              label: `${from[0].name} → ${shortName(entries[0].account)}`,
              payee: from[0].payee_raw,
              ids,
              learn: entries[0].make_rule
            }
          : null;
      selected = {};
    } finally {
      busy.forEach((k) => (saving[k] = false));
      await load();
    }
  }

  const saveGroup = (row: Row, account = row.category) =>
    runBatch(entriesFor(row, account, row.learn), [row]);

  // What was just saved, so a wrong tap is one tap away from its fix.
  let last: { label: string; payee: string; ids: number[]; learn: boolean } | null = null;
  async function changeLast() {
    const l = last;
    last = null;
    if (l.ids.length === 1) return openEditor(l.ids[0], { learn: l.learn });
    find = { q: l.payee, account: "", from: "", to: "" };
    findLearn = l.learn;
    await show("find");
    await search();
    l.ids.forEach((id) => (pick[id] = true));
  }

  // Bulk: ticked groups get the bulk category, or their own category when the bulk one is empty.
  let selected: Record<string, boolean> = {};
  let bulkCategory = "";
  let bulkLearn = false;

  function applyBulk() {
    const missing = picked.filter((r) => !bulkCategory.trim() && !r.category.trim());
    if (missing.length)
      return notify(`No category for ${missing.map((r) => r.payee_raw).join(", ")}`, false);
    runBatch(
      picked.flatMap((r) =>
        entriesFor(r, bulkCategory.trim() || r.category, bulkCategory.trim() ? bulkLearn : r.learn)
      ),
      picked
    );
  }

  // An alert from a card or account the writer doesn't know (a new or reissued card): say which ledger
  // account it is; that's saved in the writer's settings, and every waiting alert from it is retried.
  let cardAccount: Record<number, string> = {};
  async function addAccount(item: ReviewItem) {
    const key = item.account_key;
    const account = (cardAccount[item.id] || "").trim();
    if (!key || !account) return notify("Pick the account first", false);
    const cur = await ajax("/api/writer/settings/accounts");
    if (failed(cur)) return notify(cur.error, false);
    const saved = await ajax("/api/writer/settings/accounts", {
      method: "PUT",
      body: JSON.stringify({ accounts: { ...cur.accounts, [key]: account } })
    });
    if (failed(saved)) return notify(saved.error, false);
    let n = 0;
    for (const it of items.filter((i) => i.account_key === key)) {
      const res = await post("/api/writer/review/:id", { retry: true }, it.id);
      if (failed(res)) return notify(res.error, false);
      n++;
    }
    notify(`${key} is ${account} now; ${n} alert${n === 1 ? "" : "s"} imported`);
    await load();
  }

  // A message the writer can't read: book it by hand. Amount and direction are guessed from the text.
  type ManualForm = { date: string; amount: string; out: boolean; account: string; payee: string };
  let manual: Record<number, ManualForm> = {};
  let bankAccounts: string[] = [];
  async function startManual(item: ReviewItem) {
    if (!bankAccounts.length) {
      const r = await ajax("/api/writer/settings/accounts");
      if (failed(r)) return notify(r.error, false);
      bankAccounts = _.uniq(Object.values(r.accounts)).sort();
    }
    const text = item.raw || "";
    const amt = text.match(/(?:Rs\.?|INR|₹)\s?([\d,]+(?:\.\d+)?)/i);
    const d = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/); // Indian day-month-year
    const date = d
      ? `${d[3].length === 2 ? "20" + d[3] : d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(
          2,
          "0"
        )}`
      : "";
    manual[item.id] = {
      date: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)
        ? date
        : new Date().toISOString().slice(0, 10),
      amount: amt ? amt[1].replace(/,/g, "") : "",
      out: !/credited|received|deposited|refund/i.test(text),
      account: "",
      payee: ""
    };
  }
  async function saveManual(item: ReviewItem) {
    const m = manual[item.id];
    const amount = Math.abs(parseFloat(m.amount));
    if (!amount || !m.account || !m.payee.trim())
      return notify("Fill in amount, account and payee", false);
    const res = await post(
      "/api/writer/review/:id",
      {
        manual: {
          date: m.date,
          amount: m.out ? -amount : amount,
          account: m.account,
          payee: m.payee
        }
      },
      item.id
    );
    if (failed(res)) return notify(res.error, false);
    notify(`Booked (${res.retried?.status ?? "done"})`);
    await load();
  }

  // The monthly payslip PDF: PF, professional tax and TDS go onto that month's salary credit.
  let payslipInput: HTMLInputElement;
  async function uploadPayslip(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    const res = await ajax("/api/writer/payslip", { method: "POST", body });
    if (failed(res)) return notify(res.error, false);
    notify(
      res.status === "waiting"
        ? "Payslip saved; it's booked when the salary credit arrives (Retry in the queue)"
        : res.status === "applied"
          ? `Payslip booked: gross ₹${res.gross}, net ₹${res.net}`
          : "This payslip is already booked"
    );
    await load();
  }

  // A statement PDF downloaded by hand: the writer finds out whose it is.
  let statementInput: HTMLInputElement;
  async function uploadStatement(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    const res = await ajax("/api/writer/statement", { method: "POST", body });
    if (failed(res)) {
      notify(`Not imported: ${res.error}`, false);
    } else if (res.status === "imported") {
      notify(
        `${res.bank} statement imported: ${res.created ?? 0} new, ${res.matched ?? 0} confirmed, ` +
          `${res.queued_for_review ?? 0} to review`
      );
    } else {
      notify(`This ${res.bank} statement is already imported`);
    }
    await load(); // one that doesn't fit the ledger now waits in the queue
  }

  // An SMS about money from a sender that isn't a listed bank: list it as a bank (and read its
  // messages again) or as not a bank (and drop them). Every waiting message from it is handled.
  async function sender(item: ReviewItem, bank: boolean) {
    const id = item.sender_id;
    const cur = await ajax("/api/writer/settings/senders");
    if (failed(cur)) return notify(cur.error, false);
    const list = bank ? "banks" : "ignore";
    const saved = await ajax("/api/writer/settings/senders", {
      method: "PUT",
      body: JSON.stringify({ senders: { ...cur.senders, [list]: [...cur.senders[list], id] } })
    });
    if (failed(saved)) return notify(saved.error, false);
    let unread = 0;
    for (const it of items.filter((i) => i.reason === "unknown_sender" && i.sender_id === id)) {
      const res = await post(
        "/api/writer/review/:id",
        bank ? { retry: true } : { void: true },
        it.id
      );
      if (failed(res)) unread++; // no template for this bank yet: it stays, to be entered by hand
    }
    notify(
      bank
        ? `${id} is a bank now` + (unread ? `; ${unread} message(s) need entering by hand` : "")
        : `${id} won't be asked about again`
    );
    await load();
  }

  // A statement PDF no saved password opens: its password, typed here, is checked against the PDF and saved
  // for next month (in the writer's config, never in the ledger folder).
  let statementPassword: Record<number, string> = {};
  async function openStatement(item: ReviewItem) {
    const password = statementPassword[item.id];
    if (!password) return notify("Type the PDF's password first", false);
    const res = await post("/api/writer/review/:id", { password }, item.id);
    if (failed(res)) return notify(res.error, false);
    delete statementPassword[item.id];
    const r = res.retried;
    notify(
      r?.status === "imported"
        ? `${r.bank ?? "Statement"} imported: ${r.created ?? 0} new, ${r.matched ?? 0} confirmed`
        : "Password saved; this statement was already imported"
    );
    await load();
  }

  async function unknownAccount(item: ReviewItem, action: "retry" | "void") {
    const res = await post("/api/writer/review/:id", { [action]: true }, item.id);
    if (failed(res)) return notify(res.error, false);
    notify(action === "retry" ? `Imported (${res.retried?.status ?? "done"})` : "Dismissed");
    await load();
  }

  const itemsOf = (row: Row) =>
    row.single
      ? items.filter((i) => i.id === row.id)
      : items.filter(
          (i) => (i.payee_raw || "").toLowerCase() === (row.payee_raw || "").toLowerCase()
        );

  $: source = view === "txn" ? txnRows : rows;
  $: shown = _.orderBy(
    source.filter(
      (r) =>
        (!filter ||
          [r.payee_raw, r.name].some((x) =>
            (x || "").toLowerCase().includes(filter.toLowerCase())
          )) &&
        (direction === "all" || Number(r.total) < 0 === (direction === "out"))
    ),
    [SORTS[sort][1]],
    [SORTS[sort][2]]
  );
  $: openCount = _.sumBy(rows, (r) => r.count);
  $: selectable = shown.filter((r) => r.reason === "uncategorized");
  $: picked = source.filter((r) => selected[keyOf(r)]);
  $: allPicked = selectable.length > 0 && selectable.every((r) => selected[keyOf(r)]);
  function toggleAll() {
    const on = !allPicked;
    selectable.forEach((r) => (selected[keyOf(r)] = on));
  }
  $: view, (selected = {}); // ticks don't carry between views

  // Find & edit: any transaction, categorized or not (a split keeps its shares; only yours moves).
  let find = { q: "", account: "", from: "", to: "" };
  let found: WriterTxn[] = [];
  let searched = false;
  let pick: Record<number, boolean> = {};
  let findCategory = "";
  let findLearn = false;
  let findPayee = "";

  async function search() {
    const enc = (v: string) => encodeURIComponent(v.trim());
    const res = await ajax(
      "/api/writer/txns?q=:q&account=:account&date_from=:from&date_to=:to",
      {},
      { q: enc(find.q), account: enc(find.account), from: enc(find.from), to: enc(find.to) }
    );
    if (failed(res)) return notify(res.error, false);
    found = res;
    searched = true;
    pick = {};
  }

  async function recategorize() {
    const all = findCategory.trim();
    if (!all) return notify("Pick the new category first", false);
    const isNew = confirmNew(all);
    if (isNew === null) return;
    const res = await ajax("/api/writer/review/batch", {
      method: "POST",
      body: JSON.stringify({
        items: found
          .filter((t) => pick[t.id])
          .map((t) => ({
            txn_id: t.id,
            account: all,
            payee: findPayee.trim() || undefined,
            make_rule: findLearn,
            new_account: isNew
          }))
      })
    });
    if (failed(res)) return notify(`Nothing saved: ${res.error}`, false);
    notify(`${res.recategorized?.length ?? 0} transactions re-categorized`);
    findCategory = findPayee = "";
    findLearn = false;
    await Promise.all([search(), load()]);
  }

  // Edit one transaction in place (queue or Find): category, name, amount, date and split, one Save.
  // ledger/review#split=<txn id> (the phone notification's link) opens one with the split showing.
  let editing: { txn: WriterTxn; learn: boolean; split?: boolean } | null = null;
  $: people = accounts.filter((a) => a.startsWith(RECV)).map((a) => a.slice(RECV.length));

  async function openEditor(id: number, options: { learn?: boolean; split?: boolean } = {}) {
    if (editing?.txn.id === id) return (editing = null);
    const res = await ajax("/api/writer/txns?id=:id", {}, { id: String(id) });
    if (failed(res)) return notify(res.error, false);
    if (!res[0]) return notify(`No transaction ${id}`, false);
    editing = { txn: res[0], learn: options.learn ?? false, split: options.split };
    if (!document.querySelector(`[data-txn="${id}"]`)) {
      found = res; // not on screen: show it alone in Find
      searched = true;
      tab = "find";
    }
    await tick();
    document.querySelector(".txn-editor")?.scrollIntoView({ block: "nearest" });
  }

  async function edited(e: CustomEvent<EditResult>) {
    const r = e.detail;
    const shares = Object.entries(r.shares).filter(([n]) => n !== "me");
    notify(
      `${r.payee} ₹${r.amount} → ${shortName(r.account)}` +
        shares.map(([n, a]) => `, ${shortName(n) || n} ₹${a}`).join("") +
        (r.others ? `; ${r.others} more like it filed too` : "")
    );
    editing = null;
    last = null;
    const [fresh] = await Promise.all([
      ajax("/api/writer/txns?id=:id", {}, { id: String(r.txn_id) }),
      load()
    ]);
    // only this row changes: the list and the scroll position stay
    if (!failed(fresh)) found = found.map((t) => (t.id === r.txn_id ? fresh[0] : t));
  }

  const editingLabel = (t: WriterTxn) =>
    `${t.payee} ₹${formatCurrency(Math.abs(Number(t.amount)), 2)}`;

  // Someone else paid the whole bill: the writer books only your share, as an expense you owe them.
  type Paid = { date: string; payee: string; amount: string; payer: string; account: string };
  let paid: Paid | null = null;
  let paidBy: SplitBy = "equal";
  let paidShares: Share[] = [];
  let paidBusy = false;
  let paidEditor: SplitShares;
  $: paidTotal = paid ? Math.round((Number(paid.amount) || 0) * 100) : 0;
  $: expenseAccounts = accounts.filter((a) => a.startsWith("Expenses:"));

  async function togglePaid() {
    paid = paid
      ? null
      : { date: dayjs().format("YYYY-MM-DD"), payee: "", amount: "", payer: "", account: "" };
    paidBy = "equal";
    paidShares = [{ name: "me", value: "1" }];
    await tick();
    document.querySelector(".paid-box")?.scrollIntoView({ block: "nearest" });
  }

  function setPayer(name: string) {
    paid.payer = name.trim();
    if (paid.payer) paidEditor.addPerson(paid.payer); // they usually had a share too; remove it if not
  }

  async function savePaid() {
    const shares = Object.fromEntries(
      paidShares.map((s) => [s.name, paidBy === "equal" ? "1" : s.value.trim() || "0"])
    );
    paidBusy = true;
    const res = await ajax("/api/writer/txns/paid-by", {
      method: "POST",
      body: JSON.stringify({
        date: paid.date,
        payee: paid.payee.trim(),
        amount: paid.amount.trim(),
        payer: paid.payer,
        account: paid.account,
        by: paidBy,
        shares
      })
    });
    paidBusy = false;
    if (failed(res)) return notify(`Not saved: ${res.error}`, false);
    notify(`${res.payee}: your share ₹${res.mine}, owed to ${res.payer}`);
    paid = null;
    await load();
  }

  // Drop a pending alert entry (a cancelled ride, a failed payment, a test SMS). Statement
  // (cleared) entries belong to their statement. Use this instead of deleting it in the editor.
  async function voidTxn(id: number, label: string) {
    if (!confirm(`Remove ${label} from the ledger?`)) return;
    const res = await ajax("/api/writer/txns/:id/void", { method: "POST" }, { id: String(id) });
    if (failed(res)) return notify(`Not removed: ${res.error}`, false);
    notify(`Removed ${label}`);
    if (editing?.txn.id === id) editing = null;
    found = found.filter((t) => t.id !== id);
    await load();
  }

  $: pickedTxns = found.filter((t) => pick[t.id]).length;
  $: allTxnsPicked = found.length > 0 && found.every((t) => pick[t.id]);

  // a notification's link, also when the page (or the installed app) is already open
  async function fromHash() {
    const m = location.hash.match(/^#split=(\d+)$/);
    if (m && editing?.txn.id !== Number(m[1])) return openEditor(Number(m[1]), { split: true });
    if (!m && tab === "find" && !searched) await search();
  }

  async function showFind() {
    await show("find");
    if (!searched) await search(); // the latest transactions, before anything is typed
  }

  onMount(() => {
    load().then(fromHash);
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  });
</script>

<section class="section">
  <div class="container is-fluid">
    {#if error}
      <div class="notification is-warning">
        <p><strong>Review queue unavailable:</strong> {error}</p>
      </div>
    {:else}
      <div class="tabs is-small mb-3 review-tabs">
        <ul>
          <li class:is-active={tab === "queue"}>
            <a href="#queue" on:click|preventDefault={() => show("queue")}
              >Review queue ({openCount})</a
            >
          </li>
          <li class:is-active={tab === "find"}>
            <a href="#recategorize" on:click|preventDefault={showFind}>Find &amp; edit</a>
          </li>
          <li class:is-active={paid}>
            <a href="#paid" on:click|preventDefault={togglePaid}>Someone else paid</a>
          </li>
          <li>
            <!-- every unconfirmed entry in Bulk Edit: tick some, then re-categorize, split, rename or delete -->
            <a href="/ledger/transaction?q={encodeURIComponent('status = pending')}"
              >All pending in Bulk Edit</a
            >
          </li>
          <li>
            <input
              type="file"
              accept="application/pdf,.pdf"
              hidden
              bind:this={payslipInput}
              on:change={uploadPayslip}
            />
            <a href="#payslip" on:click|preventDefault={() => payslipInput.click()}
              >Upload payslip</a
            >
          </li>
          <li>
            <input
              type="file"
              accept="application/pdf,.pdf"
              hidden
              bind:this={statementInput}
              on:change={uploadStatement}
            />
            <a href="#statement" on:click|preventDefault={() => statementInput.click()}
              >Upload statement</a
            >
          </li>
        </ul>
      </div>
    {/if}

    {#if paid && !error}
      <div class="box py-3 px-3 mb-4 split-editor paid-box">
        <div class="field is-grouped is-grouped-multiline paid-bar">
          <p class="control is-expanded">
            <input
              class="input is-small"
              placeholder="What (e.g. Dinner at Highspirits)"
              bind:value={paid.payee}
            />
          </p>
          <p class="control">
            <input
              class="input is-small paid-amount"
              inputmode="decimal"
              placeholder="Whole bill ₹"
              bind:value={paid.amount}
            />
          </p>
          <p class="control">
            <input class="input is-small" type="date" title="Date" bind:value={paid.date} />
          </p>
          <p class="control account-filter">
            <CategorySelect
              options={expenseAccounts}
              placeholder="Your category"
              bind:value={paid.account}
            />
          </p>
        </div>
        <div class="paid-payer mb-3">
          <span>Paid by</span>
          {#each people as p}
            <button
              class="button is-small is-rounded"
              class:is-link={paid.payer === p}
              on:click={() => setPayer(p)}>{p}</button
            >
          {/each}
          <input
            class="input is-small new-payer"
            placeholder="Someone new"
            autocapitalize="words"
            value={people.includes(paid.payer) ? "" : paid.payer}
            on:change={(e) => setPayer(e.currentTarget.value)}
          />
        </div>
        <SplitShares
          bind:this={paidEditor}
          total={paidTotal}
          {people}
          bind:by={paidBy}
          bind:shares={paidShares}
          let:ok
        >
          <strong slot="head">Shared {formatCurrency(paidTotal / 100, 2)}</strong>
          <button class="button is-small" on:click={togglePaid}>Cancel</button>
          <button
            class="button is-small is-link"
            class:is-loading={paidBusy}
            disabled={!ok || paidBusy || !paid.payee.trim() || !paid.payer || !paid.account}
            on:click={savePaid}>Save</button
          >
        </SplitShares>
        <p class="help">
          Only your share is recorded: an expense in your category that you owe {paid.payer ||
            "them"} (their Assets:Receivables account goes negative). Paying them back settles it.
        </p>
      </div>
    {/if}

    {#if !error && tab === "queue"}
      <div class="level">
        <div class="level-left">
          <div class="level-item">
            <p>
              <strong>{openCount}</strong> to review, in <strong>{rows.length}</strong> groups
            </p>
          </div>
        </div>
        <div class="level-right review-controls">
          <div class="level-item">
            <div class="select is-small">
              <select bind:value={view} title="Show">
                <option value="payee">By payee</option>
                <option value="txn">Each transaction</option>
              </select>
            </div>
          </div>
          <div class="level-item">
            <div class="select is-small">
              <select bind:value={sort} title="Sort">
                {#each Object.entries(SORTS) as [k, [label]]}
                  <option value={k}>{label}</option>
                {/each}
              </select>
            </div>
          </div>
          <div class="level-item">
            <div class="select is-small">
              <select bind:value={direction} title="Money in or out">
                <option value="all">In and out</option>
                <option value="out">Money out</option>
                <option value="in">Money in</option>
              </select>
            </div>
          </div>
          <div class="level-item">
            <input
              class="input is-small"
              type="search"
              placeholder="Filter payee"
              bind:value={filter}
            />
          </div>
          <div class="level-item">
            <button class="button is-small" on:click={load}>
              <span class="icon is-small"><i class="fas fa-rotate" /></span><span>Refresh</span>
            </button>
          </div>
        </div>
      </div>

      {#if picked.length}
        <div class="box py-2 px-3 mb-3">
          <div class="field is-grouped is-grouped-multiline is-align-items-center bulk-bar">
            <p class="control">
              <strong>{picked.length}</strong>
              {view === "txn" ? "rows" : "groups"}, {_.sumBy(picked, (r) => r.count)} transactions
            </p>
            <p class="control is-expanded">
              <CategorySelect
                options={categories}
                placeholder="Category for all (empty: each row's own)"
                bind:value={bulkCategory}
              />
            </p>
            <label class="control checkbox is-size-7" title="Learn a rule for each ticked payee">
              <input type="checkbox" bind:checked={bulkLearn} disabled={!bulkCategory.trim()} /> Learn
            </label>
            <p class="control">
              <button class="button is-small is-link" on:click={applyBulk}>Apply</button>
            </p>
            <p class="control">
              <button class="button is-small" on:click={() => (selected = {})}>Clear</button>
            </p>
          </div>
        </div>
      {/if}

      {#if last}
        <div class="notification is-success is-light py-2 px-3 mb-3 is-size-7">
          Saved: <b>{last.label}</b>
          <button class="button is-small ml-2" on:click={changeLast}>Change</button>
        </div>
      {/if}

      {#if rows.length === 0}
        <div class="notification is-success is-light">Nothing to review. 🎉</div>
      {/if}

      <table class="table is-fullwidth is-narrow is-hoverable stack">
        <thead>
          <tr>
            <th
              ><input
                type="checkbox"
                title="Select all shown"
                checked={allPicked}
                on:change={toggleAll}
              /></th
            >
            <th>Payee (as on statement)</th>
            <th class="has-text-right">Count</th>
            <th class="has-text-right">Total</th>
            <th>Name to show</th>
            <th>Category</th>
            <th
              title="Save a rule so future transactions from this payee are categorized automatically"
              >Learn</th
            >
            <th />
          </tr>
        </thead>
        <tbody>
          {#each shown as row (rowId(row))}
            {@const only = row.count === 1 ? itemsOf(row)[0] : null}
            <tr data-txn={only?.txn_id}>
              <td class="is-vcentered">
                <!-- flex on the td itself would stop it being a table cell (its border ends above the row's) -->
                <div class="is-flex is-align-items-center">
                  {#if row.reason === "uncategorized"}
                    <input type="checkbox" bind:checked={selected[keyOf(row)]} />
                  {/if}
                  {#if !only || row.reason !== "uncategorized"}
                    <button
                      title={row.open ? "Hide" : "Show"}
                      class="button is-small is-ghost"
                      on:click={() => (row.open = !row.open)}
                    >
                      <span class="icon is-small"
                        ><i class="fas {row.open ? 'fa-chevron-down' : 'fa-chevron-right'}" /></span
                      >
                    </button>
                  {/if}
                </div>
              </td>
              <td class="grow">
                <strong>{row.payee_raw || "—"}</strong>
                {#if row.reason !== "uncategorized"}<span class="tag is-warning is-light ml-1"
                    >{REASONS[row.reason] || row.reason}</span
                  >{/if}
                <br /><span class="is-size-7 has-text-grey"
                  >{#if only?.date}{only.date} ·
                  {/if}{row.accounts.join(", ")}{#if only && row.reason === "uncategorized"}<br
                    />{only.raw || ""}{/if}</span
                >
              </td>
              <td class="has-text-right"
                >{row.count}<span class="is-hidden-tablet has-text-grey"
                  >&nbsp;{row.count === 1 ? "txn" : "txns"}</span
                ></td
              >
              <td class="has-text-right is-family-monospace"
                >{formatCurrency(Number(row.total), 2)}</td
              >
              {#if row.reason === "uncategorized"}
                <td class="full"
                  ><input
                    class="input is-small"
                    placeholder="Name to show"
                    bind:value={row.name}
                  /></td
                >
                <td class="full pick">
                  {#if row.suggestions?.length}
                    <div class="chips">
                      {#each row.suggestions.slice(0, 3) as s}
                        <button
                          class="button is-small is-rounded"
                          title="Save as {s}"
                          disabled={saving[keyOf(row)]}
                          on:click={() => saveGroup(row, s)}>{shortName(s)}</button
                        >
                      {/each}
                    </div>
                  {/if}
                  <CategorySelect
                    options={categories}
                    suggestions={row.suggestions || []}
                    placeholder="Pick a category"
                    bind:value={row.category}
                  />
                </td>
                <td class="has-text-centered">
                  <label class="checkbox is-size-7"
                    ><input type="checkbox" bind:checked={row.learn} />
                    <span class="is-hidden-tablet">Learn</span></label
                  >
                </td>
                <td>
                  <button
                    class="button is-small is-link"
                    class:is-loading={saving[keyOf(row)]}
                    on:click={() => saveGroup(row)}
                    >Save {row.count > 1 ? `all ${row.count}` : ""}</button
                  >
                  {#if only?.txn_id}
                    <button class="button is-small" on:click={() => openEditor(only.txn_id)}
                      >Edit</button
                    >
                  {/if}
                </td>
              {:else}
                <td colspan="4" class="is-size-7 full" />
              {/if}
            </tr>
            {#if editing && only && editing.txn.id === only.txn_id}
              <tr class="edit-row">
                <td colspan="8" class="full">
                  <TxnEditor
                    txn={editing.txn}
                    split={editing.split}
                    learn={editing.learn}
                    {categories}
                    {people}
                    {confirmNew}
                    on:saved={edited}
                    on:close={() => (editing = null)}
                    on:remove={() => voidTxn(editing.txn.id, editingLabel(editing.txn))}
                  />
                </td>
              </tr>
            {/if}
            {#if row.open && !(only && row.reason === "uncategorized")}
              {#each itemsOf(row) as item (item.id)}
                <tr class="has-background-white-ter is-size-7" data-txn={only ? null : item.txn_id}>
                  <td class="is-hidden-mobile" />
                  <td colspan="2" class="grow"
                    >{item.date || ""} · {item.account || ""}<br /><span class="has-text-grey"
                      >{item.raw || ""}</span
                    ></td
                  >
                  <td class="has-text-right is-family-monospace"
                    >{item.amount ? formatCurrency(Number(item.amount), 2) : ""}</td
                  >
                  {#if item.reason === "unknown_account"}
                    <td colspan="3" class="full">
                      Which account is <b>{item.account_key}</b>? (a new card: e.g.
                      Liabilities:CC:HDFC-Black)
                      <CategorySelect
                        options={accounts.filter((a) => /^(Assets|Liabilities):/.test(a))}
                        placeholder="Account"
                        roots={["Assets", "Liabilities"]}
                        bind:value={cardAccount[item.id]}
                      />
                    </td>
                    <td>
                      <button class="button is-small is-link" on:click={() => addAccount(item)}
                        >Save &amp; import</button
                      >
                      <button
                        class="button is-small is-danger is-light"
                        on:click={() => unknownAccount(item, "void")}>Dismiss</button
                      >
                    </td>
                  {:else if item.reason === "payslip"}
                    <td colspan="3" class="full">
                      Payslip waiting for its salary credit of ₹{item.amount}. Retry once the credit
                      is in the ledger (from the SMS or the statement).
                    </td>
                    <td>
                      <button class="button is-small" on:click={() => unknownAccount(item, "retry")}
                        >Retry</button
                      >
                      <button
                        class="button is-small is-danger is-light"
                        on:click={() => unknownAccount(item, "void")}>Dismiss</button
                      >
                    </td>
                  {:else if item.reason === "statement" && item.need === "password"}
                    <td colspan="3" class="full">
                      <b>{item.payee}</b> is locked, and none of the saved passwords opens it. Type
                      its password (the bank's email or website says how it's made); it is kept for
                      next month.
                      <input
                        class="input is-small mt-1"
                        type="password"
                        autocomplete="off"
                        placeholder="PDF password"
                        bind:value={statementPassword[item.id]}
                        on:keydown={(e) => e.key === "Enter" && openStatement(item)}
                      />
                    </td>
                    <td>
                      <button class="button is-small is-link" on:click={() => openStatement(item)}
                        >Open &amp; import</button
                      >
                      <button
                        class="button is-small is-danger is-light"
                        on:click={() => unknownAccount(item, "void")}>Dismiss</button
                      >
                    </td>
                  {:else if item.reason === "statement"}
                    <td colspan="3" class="full">
                      <b>{item.payee}</b> doesn't fit the ledger, so nothing from it was imported. Fix
                      the cause (often a missing or changed entry), then Retry.
                    </td>
                    <td>
                      <button class="button is-small" on:click={() => unknownAccount(item, "retry")}
                        >Retry</button
                      >
                      <button
                        class="button is-small is-danger is-light"
                        on:click={() => unknownAccount(item, "void")}>Dismiss</button
                      >
                    </td>
                  {:else if item.reason === "parse_failed" || item.reason === "unknown_sender"}
                    <td colspan="3" class="full">
                      {#if item.reason === "unknown_sender"}
                        <b>{item.sender_id}</b> isn't one of your bank SMS senders. Is it your bank?
                        <div class="buttons mt-1 mb-0">
                          <button
                            class="button is-small is-link"
                            on:click={() => sender(item, true)}>Yes, my bank</button
                          >
                          <button class="button is-small" on:click={() => sender(item, false)}
                            >No, don't ask again</button
                          >
                        </div>
                      {:else}
                        Message not understood. Enter it yourself, retry once the writer can read
                        it, or dismiss it if it isn't a transaction.
                      {/if}
                      {#if manual[item.id]}
                        <div class="manual mt-2">
                          <input
                            class="input is-small"
                            type="date"
                            bind:value={manual[item.id].date}
                          />
                          <input
                            class="input is-small"
                            inputmode="decimal"
                            placeholder="₹"
                            bind:value={manual[item.id].amount}
                          />
                          <div class="select is-small">
                            <select bind:value={manual[item.id].out}>
                              <option value={true}>spent</option>
                              <option value={false}>received</option>
                            </select>
                          </div>
                          <div class="select is-small">
                            <select bind:value={manual[item.id].account}>
                              <option value="">from/to account…</option>
                              {#each bankAccounts as a}<option value={a}>{a}</option>{/each}
                            </select>
                          </div>
                          <input
                            class="input is-small"
                            placeholder="Payee"
                            bind:value={manual[item.id].payee}
                          />
                          <button class="button is-small is-link" on:click={() => saveManual(item)}
                            >Book it</button
                          >
                        </div>
                      {/if}
                    </td>
                    <td>
                      {#if !manual[item.id]}
                        <button class="button is-small is-link" on:click={() => startManual(item)}
                          >Enter it</button
                        >
                      {/if}
                      <button class="button is-small" on:click={() => unknownAccount(item, "retry")}
                        >Retry</button
                      >
                      <button
                        class="button is-small is-danger is-light"
                        on:click={() => unknownAccount(item, "void")}>Dismiss</button
                      >
                    </td>
                  {:else}
                    <td colspan="3" class="is-hidden-mobile" />
                    <td
                      ><button class="button is-small" on:click={() => openEditor(item.txn_id)}
                        >Edit</button
                      ></td
                    >
                  {/if}
                </tr>
                {#if editing && !only && editing.txn.id === item.txn_id}
                  <tr class="edit-row">
                    <td colspan="8" class="full">
                      <TxnEditor
                        txn={editing.txn}
                        split={editing.split}
                        learn={editing.learn}
                        {categories}
                        {people}
                        {confirmNew}
                        on:saved={edited}
                        on:close={() => (editing = null)}
                        on:remove={() => voidTxn(editing.txn.id, editingLabel(editing.txn))}
                      />
                    </td>
                  </tr>
                {/if}
              {/each}
            {/if}
          {/each}
        </tbody>
      </table>
      {#if stats && stats.count}
        <details class="mt-4 stats">
          <summary class="is-size-7 has-text-grey">Totals for what's waiting</summary>
          <div class="columns is-mobile is-multiline is-variable is-2 mt-1 mb-0">
            {#each [["Money out", stats.money_out], ["Money in", stats.money_in], ["Net", stats.net], ["Average", stats.average], ["Median", stats.median], ["Largest out", stats.largest_out], ["Largest in", stats.largest_in]] as [label, value]}
              <div class="column is-half-mobile is-one-quarter-tablet is-narrow-desktop">
                <p class="heading mb-0">{label}</p>
                <p class="has-text-weight-semibold">{formatCurrency(Number(value), 2)}</p>
              </div>
            {/each}
            <div class="column is-half-mobile is-one-quarter-tablet is-narrow-desktop">
              <p class="heading mb-0">Dates</p>
              <p class="has-text-weight-semibold">{stats.oldest} – {stats.newest}</p>
            </div>
          </div>
          <table class="table is-narrow is-fullwidth is-size-7 mt-2">
            <tbody>
              {#each Object.entries(stats.by_account) as [account, a]}
                <tr>
                  <td class="is-family-monospace">{account}</td>
                  <td class="has-text-right">{a.count}</td>
                  <td class="has-text-right">−{formatCurrency(Number(a.out), 2)}</td>
                  <td class="has-text-right">+{formatCurrency(Number(a.in), 2)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </details>
      {/if}
    {/if}

    {#if !error && tab === "find"}
      <p class="is-size-7 has-text-grey mb-3">
        Press <b>Edit</b> to change one transaction: category, name, amount, date or split. Tick several
        to give them one category.
      </p>
      <div class="field is-grouped is-grouped-multiline find-bar">
        <p class="control is-expanded">
          <input
            class="input is-small"
            type="search"
            placeholder="Payee or statement text (e.g. sanika, amazon)"
            bind:value={find.q}
            on:keydown={(e) => e.key === "Enter" && search()}
          />
        </p>
        <p class="control account-filter">
          <CategorySelect
            options={accounts}
            placeholder="Account or category"
            bind:value={find.account}
          />
        </p>
        <p class="control">
          <input class="input is-small" type="date" title="From" bind:value={find.from} />
        </p>
        <p class="control">
          <input class="input is-small" type="date" title="To" bind:value={find.to} />
        </p>
        <p class="control">
          <button class="button is-small is-link" on:click={search}>Search</button>
        </p>
      </div>

      {#if searched}
        {#if found.length === 0}
          <div class="notification is-light">No transactions match.</div>
        {:else}
          {#if pickedTxns}
            <div class="box py-2 px-3 mb-3">
              <div class="field is-grouped is-grouped-multiline is-align-items-center bulk-bar">
                <p class="control">
                  <strong>{pickedTxns}</strong> of {found.length} ticked, total
                  {formatCurrency(
                    _.sumBy(
                      found.filter((t) => pick[t.id]),
                      (t) => Number(t.amount)
                    ),
                    2
                  )}
                </p>
                <p class="control is-expanded">
                  <CategorySelect
                    options={categories}
                    placeholder="New category for ticked rows"
                    bind:value={findCategory}
                  />
                </p>
                <p class="control">
                  <input
                    class="input is-small"
                    placeholder="Rename payee (optional)"
                    bind:value={findPayee}
                  />
                </p>
                <label
                  class="control checkbox is-size-7"
                  title="Use this category for these payees from now on"
                >
                  <input type="checkbox" bind:checked={findLearn} /> Learn
                </label>
                <p class="control">
                  <button class="button is-small is-link" on:click={recategorize}
                    >Re-categorize</button
                  >
                </p>
              </div>
            </div>
          {/if}
          <table class="table is-fullwidth is-narrow is-hoverable is-size-7 stack">
            <thead>
              <tr>
                <th
                  ><input
                    type="checkbox"
                    checked={allTxnsPicked}
                    on:change={() => {
                      const on = !allTxnsPicked;
                      found.forEach((t) => (pick[t.id] = on));
                    }}
                  /></th
                >
                <th>Date</th>
                <th>Payee</th>
                <th>Account</th>
                <th class="has-text-right">Amount</th>
                <th>Category</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each found as t (t.id)}
                <tr data-txn={t.id}>
                  <td><input type="checkbox" bind:checked={pick[t.id]} /></td>
                  <td>{t.date}</td>
                  <td class="grow" title={t.raw || ""}>{t.payee}</td>
                  <td class="is-hidden-mobile">{t.account}</td>
                  <td class="has-text-right is-family-monospace"
                    >{formatCurrency(Number(t.amount), 2)}</td
                  >
                  <td class="full has-text-grey"
                    >{mineOf(t) === 0
                      ? "None of it yours"
                      : t.category}{#if Object.keys(t.shares || {}).length}<br /><span
                        class="has-text-link"
                        >Split: {Object.entries(t.shares)
                          .map(
                            ([a, v]) =>
                              `${a.replace(RECV, "")} ₹${formatCurrency(Math.abs(Number(v)), 2)}`
                          )
                          .join(", ")}</span
                      >{/if}</td
                  >
                  <td>
                    <button
                      class="button is-small"
                      class:is-link={editing?.txn.id === t.id}
                      on:click={() => openEditor(t.id)}>Edit</button
                    >
                  </td>
                </tr>
                {#if editing?.txn.id === t.id}
                  <tr class="edit-row">
                    <td colspan="7" class="full">
                      <TxnEditor
                        txn={editing.txn}
                        split={editing.split}
                        learn={editing.learn}
                        {categories}
                        {people}
                        {confirmNew}
                        on:saved={edited}
                        on:close={() => (editing = null)}
                        on:remove={() => voidTxn(editing.txn.id, editingLabel(editing.txn))}
                      />
                    </td>
                  </tr>
                {/if}
              {/each}
            </tbody>
          </table>
        {/if}
      {/if}
    {/if}
  </div>
</section>

<style>
  /* the tabs stay on screen, so switching never needs a scroll to the top */
  .review-tabs {
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--background);
  }
  .split-editor {
    max-width: 44rem;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin-bottom: 0.35rem;
  }
  .paid-payer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .paid-payer .new-payer {
    width: 9rem;
  }
  .paid-amount {
    width: 8rem;
  }
  .account-filter,
  .pick {
    min-width: 14rem;
  }
  /* Phones: each table row becomes a stacked card instead of overflowing sideways. */
  @media screen and (max-width: 768px) {
    .stack thead {
      display: none;
    }
    .stack tr {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.25rem 0.5rem;
      padding: 0.5rem 0;
      border-bottom: var(--border, 1px solid #dbdbdb);
    }
    .stack td {
      display: block;
      border: none !important;
      padding: 0.1rem 0.25rem !important;
    }
    .stack td.grow {
      flex: 1 1 0;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .stack td.full {
      flex: 1 1 100%;
    }
    /* controls in rows, left-aligned, instead of one centred line each */
    .review-controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-top: 0.75rem;
    }
    .review-controls .level-item {
      margin: 0 !important;
      flex: 0 1 auto;
    }
    .review-controls .level-item:has(input) {
      flex: 1 1 100%;
    }
    .review-controls .level-item:has(input) input {
      width: 100%;
    }
    .review-controls {
      justify-content: flex-start;
    }
    .find-bar {
      margin-bottom: 0.75rem !important;
    }
    .find-bar,
    .bulk-bar {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
      align-items: center;
    }
    .find-bar > .control,
    .bulk-bar > .control {
      margin: 0 !important;
      min-width: 0;
    }
    .find-bar > .control:nth-child(-n + 2),
    .find-bar > .control:last-child,
    .bulk-bar > .control.is-expanded {
      grid-column: 1 / -1;
    }
    .find-bar > .control:last-child .button {
      width: 100%;
    }
    .account-filter,
    .pick {
      min-width: 0;
    }
  }
  .manual {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    align-items: center;
  }
  .manual input {
    width: auto;
    flex: 1 1 7rem;
  }
</style>
