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
    type SplitResult,
    type WriterError,
    type WriterTxn
  } from "$lib/utils";
  import { toast } from "bulma-toast";
  import _ from "lodash";
  import { onMount, tick } from "svelte";
  import CategorySelect from "$lib/components/CategorySelect.svelte";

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
  let statsOpen = false; // phones show out / in / net until asked for more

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
    const byPayee = _.groupBy(items, (i) => (i.payee_raw || "").toLowerCase());
    rows = groups.items.map((g) => {
      const its = byPayee[(g.payee_raw || "").toLowerCase()] || [];
      const date = _.max(its.map((i) => i.date)) || "";
      return {
        ...g,
        name: its[0]?.payee || g.payee_raw,
        category: "",
        learn: true,
        open: false,
        date
      };
    });
    txnRows = items.map((i) => ({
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
      open: false,
      single: true,
      date: i.date,
      suggestions: i.suggestions
    }));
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

  // A group's entries: rows given their own category (expanded view) first, then the group category
  // (if any) for the rest. The writer applies them in order, in one commit.
  function entriesFor(row: Row, account: string, learn: boolean): Entry[] {
    const payee = row.name.trim() || undefined;
    if (row.single)
      return account.trim()
        ? [{ id: row.id, account: account.trim(), payee, make_rule: learn }]
        : [];
    const own: Entry[] = itemsOf(row)
      .filter((i) => i.reason === "uncategorized" && (itemCategory[i.id] || "").trim())
      .map((i) => ({ id: i.id, account: itemCategory[i.id].trim(), payee }));
    account = account.trim();
    return account ? [...own, { payee_raw: row.payee_raw, account, payee, make_rule: learn }] : own;
  }

  async function runBatch(entries: Entry[], busy: string[]) {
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
      entries.forEach((e) => e.id !== undefined && delete itemCategory[e.id]);
      selected = {};
    } finally {
      busy.forEach((k) => (saving[k] = false));
      await load();
    }
  }

  const saveGroup = (row: Row) => runBatch(entriesFor(row, row.category, row.learn), [keyOf(row)]);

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
      picked.map(keyOf)
    );
  }

  async function saveItem(item: ReviewItem, account: string, row: Row) {
    account = (account || "").trim();
    if (!account) return notify("Pick a category first", false);
    const isNew = confirmNew(account);
    if (isNew === null) return;
    const res = await post(
      "/api/writer/review/:id",
      { account, payee: row.name.trim() || undefined, new_account: isNew },
      item.id
    );
    if (failed(res)) return notify(res.error, false);
    notify(`${item.date} ${item.amount} → ${account}`);
    await load();
  }

  async function unknownAccount(item: ReviewItem, action: "retry" | "void") {
    const res = await post("/api/writer/review/:id", { [action]: true }, item.id);
    if (failed(res)) return notify(res.error, false);
    notify(action === "retry" ? "Imported" : "Dismissed");
    await load();
  }

  const itemsOf = (row: Row) =>
    row.single
      ? items.filter((i) => i.id === row.id)
      : items.filter(
          (i) => (i.payee_raw || "").toLowerCase() === (row.payee_raw || "").toLowerCase()
        );

  let itemCategory: Record<number, string> = {};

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

  // Find & re-categorize: any transaction, categorized or not (a split keeps its shares; only yours moves).
  let find = { q: "", account: "", from: "", to: "" };
  let found: WriterTxn[] = [];
  let searched = false;
  let pick: Record<number, boolean> = {};
  let newCategory: Record<number, string> = {};
  let findCategory = "";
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
    newCategory = {};
  }

  async function recategorize() {
    const all = findCategory.trim();
    const entries = found
      .map((t) => ({ t, account: (newCategory[t.id] || "").trim() || (pick[t.id] ? all : "") }))
      .filter((x) => x.account && x.account !== x.t.category);
    if (entries.length === 0)
      return notify("Tick rows and give a category (or type one per row)", false);
    const isNew: Record<string, boolean> = {};
    for (const a of _.uniq(entries.map((e) => e.account))) {
      const n = confirmNew(a);
      if (n === null) return;
      isNew[a] = n;
    }
    const res = await ajax("/api/writer/review/batch", {
      method: "POST",
      body: JSON.stringify({
        items: entries.map((e) => ({
          txn_id: e.t.id,
          account: e.account,
          payee: findPayee.trim() || undefined,
          new_account: isNew[e.account]
        }))
      })
    });
    if (failed(res)) return notify(`Nothing saved: ${res.error}`, false);
    notify(`${res.recategorized?.length ?? 0} transactions re-categorized`);
    await Promise.all([search(), load()]);
  }

  // Split one transaction with people, like Splitwise. "me" is your share (it stays in the category);
  // each person's share goes to Assets:Receivables:<Name>, which the writer declares when new.
  // ledger-review#split=<txn id> (the phone notification's link) opens one transaction's split.
  const SPLIT_BY = { equal: "Equal", exact: "₹", percent: "%", units: "Shares" } as const;
  type SplitBy = keyof typeof SPLIT_BY;
  const SPLIT_KEYS = Object.keys(SPLIT_BY) as SplitBy[];
  const RECV = "Assets:Receivables:";
  let splitting: WriterTxn | null = null;
  let splitBy: SplitBy = "equal";
  let splitShares: { name: string; value: string }[] = [];
  let newPerson = "";
  let splitBusy = false;
  $: people = accounts.filter((a) => a.startsWith(RECV)).map((a) => a.slice(RECV.length));
  $: splitTotal = splitting ? Math.round(Math.abs(Number(splitting.amount)) * 100) : 0;
  $: hasMe = splitShares.some((s) => s.name === "me");
  $: splitSum = _.sumBy(splitShares, (s) => Number(s.value) || 0);
  $: preview = allocate(splitTotal, splitBy, splitShares);
  $: exactRest = splitTotal - Math.round(splitSum * 100);
  $: splitStatus =
    splitBy === "equal"
      ? `${splitShares.length} way${splitShares.length === 1 ? "" : "s"}`
      : splitBy === "percent"
        ? Math.abs(splitSum - 100) < 1e-9
          ? "100% ✓"
          : `${_.round(splitSum, 2)}% of 100%`
        : splitBy === "units"
          ? `${_.round(splitSum, 2)} shares`
          : exactRest < 0
            ? `${formatCurrency(-exactRest / 100, 2)} too much`
            : hasMe
              ? exactRest === 0
                ? "Adds up ✓"
                : `${formatCurrency(exactRest / 100, 2)} not given to anyone`
              : "The rest is yours";

  // The writer's rule, for the preview: paise per share; leftover paise go one at a time from the top.
  function allocate(total: number, by: SplitBy, shares: typeof splitShares): number[] | null {
    if (shares.length === 0) return null;
    if (by === "exact") {
      const p = shares.map((s) => Math.round((Number(s.value) || 0) * 100));
      const rest = total - _.sum(p);
      return p.some((x) => x < 0) || rest < 0 || (rest > 0 && shares.some((s) => s.name === "me"))
        ? null
        : p;
    }
    const w = shares.map((s) => (by === "equal" ? 1 : Number(s.value) || 0));
    const sum = _.sum(w);
    if (sum <= 0 || w.some((x) => x < 0) || (by === "percent" && Math.abs(sum - 100) > 1e-9))
      return null;
    const p = w.map((x) => Math.floor((total * x) / sum + 1e-9));
    for (let i = 0, left = total - _.sum(p); left > 0; i++, left--) p[i] += 1;
    return p;
  }

  // Switching method fills in an even split, so the numbers start valid.
  function setBy(by: SplitBy) {
    splitBy = by;
    const n = splitShares.length;
    if (n === 0) return;
    const even = allocate(by === "percent" ? 10000 : splitTotal, "equal", splitShares);
    splitShares = splitShares.map((s, i) => ({
      ...s,
      value: by === "units" || by === "equal" ? "1" : String(even[i] / 100)
    }));
  }

  function openSplit(t: WriterTxn): void {
    if (splitting?.id === t.id) {
      splitting = null;
      return;
    }
    splitting = t;
    newPerson = "";
    const have = Object.entries(t.shares || {});
    if (have.length === 0) {
      splitBy = "equal";
      splitShares = [{ name: "me", value: "1" }];
      return;
    }
    const mine = mineOf(t);
    splitBy = "exact";
    splitShares = [
      ...(mine > 0 ? [{ name: "me", value: String(mine) }] : []),
      ...have.map(([acct, a]) => ({
        name: acct.startsWith(RECV) ? acct.slice(RECV.length) : acct,
        value: String(Math.abs(Number(a)))
      }))
    ];
  }

  function addPerson(name: string) {
    name = name.trim();
    newPerson = "";
    if (!name || splitShares.some((s) => s.name.toLowerCase() === name.toLowerCase())) return;
    splitShares = [...splitShares, { name, value: "1" }];
    setBy(splitBy);
  }

  function removeShare(i: number) {
    splitShares = splitShares.filter((_s, j) => j !== i);
    setBy(splitBy);
  }

  // your part of a transaction: its amount less other people's shares
  function mineOf(t: WriterTxn) {
    return _.round(
      Math.abs(Number(t.amount)) -
        _.sumBy(Object.values(t.shares || {}), (a) => Math.abs(Number(a))),
      2
    );
  }

  function shareLabel(name: string) {
    return name === "me" ? "You" : name;
  }

  async function openById(id: string) {
    const res = await ajax("/api/writer/txns?id=:id", {}, { id });
    if (failed(res)) return notify(res.error, false);
    found = res;
    searched = true;
    if (!res[0]) return notify(`No transaction ${id}`, false);
    openSplit(res[0]);
    await tick();
    document.querySelector(".split-editor")?.scrollIntoView({ block: "center" });
  }

  async function saveSplit() {
    const shares = Object.fromEntries(
      splitShares.map((s) => [s.name, splitBy === "equal" ? "1" : s.value.trim() || "0"])
    );
    splitBusy = true;
    const res: SplitResult | WriterError = await ajax(
      "/api/writer/txns/:id/split",
      { method: "POST", body: JSON.stringify({ by: splitBy, shares }) },
      { id: String(splitting.id) }
    );
    splitBusy = false;
    if (failed(res)) return notify(`Not split: ${res.error}`, false);
    notify(
      `${res.payee} ₹${res.amount}: ` +
        Object.entries(res.shares)
          .map(([n, a]) => `${shareLabel(n)} ₹${a}`)
          .join(", ")
    );
    const id = splitting.id;
    splitting = null;
    const hash = location.hash.match(/^#split=(\d+)$/);
    await Promise.all([
      hash ? openById(String(id)).then(() => (splitting = null)) : search(),
      load()
    ]);
  }

  $: pickedTxns = found.filter((t) => pick[t.id]).length;
  $: allTxnsPicked = found.length > 0 && found.every((t) => pick[t.id]);

  // a notification's link, also when the page (or the installed app) is already open
  async function fromHash() {
    const m = location.hash.match(/^#split=(\d+)$/);
    if (!m) return;
    if (tab !== "find") await show("find");
    await openById(m[1]);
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
            <a href="#recategorize" on:click|preventDefault={() => show("find")}
              >Find &amp; re-categorize</a
            >
          </li>
        </ul>
      </div>
    {/if}

    {#if !error && tab === "queue"}
      <div class="level">
        <div class="level-left">
          <div class="level-item">
            <p>
              <strong>{openCount}</strong> transactions in <strong>{rows.length}</strong> groups need
              a category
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

      {#if stats && stats.count}
        <div class="box py-3 px-3 mb-3 stats" class:open={statsOpen}>
          <div class="columns is-mobile is-multiline is-variable is-2 mb-0">
            {#each [["Money out", stats.money_out], ["Money in", stats.money_in], ["Net", stats.net], ["Average", stats.average], ["Median", stats.median], ["Largest out", stats.largest_out], ["Largest in", stats.largest_in]] as [label, value], i}
              <div
                class="column is-one-quarter-tablet is-narrow-desktop {i < 3
                  ? 'is-one-third-mobile'
                  : 'is-half-mobile extra'}"
              >
                <p class="heading mb-0">{label}</p>
                <p class="has-text-weight-semibold">{formatCurrency(Number(value), 2)}</p>
              </div>
            {/each}
            <div class="column is-half-mobile is-one-quarter-tablet is-narrow-desktop extra">
              <p class="heading mb-0">Dates</p>
              <p class="has-text-weight-semibold">{stats.oldest} – {stats.newest}</p>
            </div>
          </div>
          <button
            class="button is-small is-text is-hidden-tablet px-0 more-stats"
            on:click={() => (statsOpen = !statsOpen)}>{statsOpen ? "Fewer" : "More"} stats</button
          >
          <details class="extra">
            <summary class="is-size-7">By account ({Object.keys(stats.by_account).length})</summary>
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
        </div>
      {/if}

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
          {#each shown as row (row.reason + keyOf(row))}
            <tr>
              <td class="is-vcentered">
                <!-- flex on the td itself would stop it being a table cell (its border ends above the row's) -->
                <div class="is-flex is-align-items-center">
                  {#if row.reason === "uncategorized"}
                    <input type="checkbox" bind:checked={selected[keyOf(row)]} />
                  {/if}
                  {#if !row.single || row.reason !== "uncategorized"}
                    <button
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
                    >{row.reason}</span
                  >{/if}
                <br /><span class="is-size-7 has-text-grey"
                  >{#if row.single}{row.date} ·
                  {/if}{row.accounts.join(", ")}{#if row.single}<br />{itemsOf(row)[0]?.raw ||
                      ""}{/if}</span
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
                  {#if row.count === 1 && itemsOf(row)[0]?.txn_id}
                    <a class="button is-small" href="#split={itemsOf(row)[0].txn_id}">Split</a>
                  {/if}
                </td>
              {:else}
                <td colspan="4" class="is-size-7 full">Expand to retry or dismiss</td>
              {/if}
            </tr>
            {#if row.open}
              {#each itemsOf(row) as item (item.id)}
                <tr class="has-background-white-ter is-size-7">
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
                    <td colspan="3" class="full"
                      >Add this card/account to <code>accounts.yaml</code>, then retry.</td
                    >
                    <td>
                      <button class="button is-small" on:click={() => unknownAccount(item, "retry")}
                        >Retry</button
                      >
                      <button
                        class="button is-small is-danger is-light"
                        on:click={() => unknownAccount(item, "void")}>Dismiss</button
                      >
                    </td>
                  {:else if item.reason === "parse_failed"}
                    <td colspan="3" class="full"
                      >Message not understood. Dismiss it if it isn't a transaction.</td
                    >
                    <td>
                      <button
                        class="button is-small is-danger is-light"
                        on:click={() => unknownAccount(item, "void")}>Dismiss</button
                      >
                    </td>
                  {:else}
                    <td colspan="2" class="full">
                      <CategorySelect
                        options={categories}
                        suggestions={item.suggestions || []}
                        placeholder="Own category (empty: group's)"
                        bind:value={itemCategory[item.id]}
                      />
                    </td>
                    <td class="is-hidden-mobile" />
                    <td
                      ><button
                        class="button is-small"
                        on:click={() => saveItem(item, itemCategory[item.id], row)}>Save one</button
                      ></td
                    >
                  {/if}
                </tr>
              {/each}
            {/if}
          {/each}
        </tbody>
      </table>
    {/if}

    {#if !error && tab === "find"}
      <p class="is-size-7 has-text-grey mb-3">
        Change the category of any transaction, including ones already categorized. Search by payee,
        then tick rows and give one category, or type a category on individual rows.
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
              <p class="control">
                <button class="button is-small is-link" on:click={recategorize}
                  >Re-categorize</button
                >
              </p>
            </div>
          </div>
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
                <th>New category (this row)</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each found as t (t.id)}
                <tr>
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
                              `${a.replace(RECV, "")} ${formatCurrency(Math.abs(Number(v)), 2)}`
                          )
                          .join(", ")}</span
                      >{/if}</td
                  >
                  <td class="fill">
                    <CategorySelect
                      options={categories}
                      placeholder={pick[t.id] && findCategory ? findCategory : "New category"}
                      bind:value={newCategory[t.id]}
                    />
                  </td>
                  <td>
                    <button
                      class="button is-small"
                      class:is-link={splitting?.id === t.id}
                      on:click={() => openSplit(t)}>Split</button
                    >
                  </td>
                </tr>
                {#if splitting?.id === t.id}
                  <tr class="split-row">
                    <td colspan="8" class="full">
                      <div class="box py-3 px-3 mb-2 split-editor">
                        <div class="split-head">
                          <strong>Split {formatCurrency(splitTotal / 100, 2)}</strong>
                          <span class="has-text-grey">{t.payee}</span>
                          <div class="buttons has-addons mb-0 split-by">
                            {#each SPLIT_KEYS as k}
                              <button
                                class="button is-small mb-0"
                                class:is-link={splitBy === k}
                                class:is-selected={splitBy === k}
                                aria-pressed={splitBy === k}
                                on:click={() => setBy(k)}>{SPLIT_BY[k]}</button
                              >
                            {/each}
                          </div>
                        </div>
                        {#each splitShares as s, i (s.name)}
                          <div class="share-line">
                            <span class="share-name">{shareLabel(s.name)}</span>
                            {#if splitBy !== "equal"}
                              <input
                                class="input is-small share-input"
                                inputmode="decimal"
                                aria-label="{shareLabel(s.name)} ({SPLIT_BY[splitBy]})"
                                bind:value={s.value}
                              />
                            {/if}
                            <span class="share-amount is-family-monospace"
                              >{preview ? formatCurrency(preview[i] / 100, 2) : "–"}</span
                            >
                            <button
                              class="delete"
                              aria-label="Remove {shareLabel(s.name)}"
                              on:click={() => removeShare(i)}
                            />
                          </div>
                        {/each}
                        {#if splitBy === "exact" && !hasMe && exactRest > 0}
                          <div class="share-line has-text-grey">
                            <span class="share-name">You (the rest)</span>
                            <span class="share-amount is-family-monospace"
                              >{formatCurrency(exactRest / 100, 2)}</span
                            >
                          </div>
                        {/if}
                        <div class="split-add">
                          {#if !hasMe}
                            <button
                              class="button is-small is-rounded"
                              on:click={() => addPerson("me")}>+ You</button
                            >
                          {/if}
                          {#each people.filter((p) => !splitShares.some((s) => s.name.toLowerCase() === p.toLowerCase())) as p}
                            <button class="button is-small is-rounded" on:click={() => addPerson(p)}
                              >+ {p}</button
                            >
                          {/each}
                          <input
                            class="input is-small new-person"
                            placeholder="New person"
                            autocapitalize="words"
                            bind:value={newPerson}
                            on:keydown={(e) => e.key === "Enter" && addPerson(newPerson)}
                          />
                          {#if newPerson.trim()}
                            <button class="button is-small" on:click={() => addPerson(newPerson)}
                              >Add</button
                            >
                          {/if}
                        </div>
                        <div class="split-foot">
                          <span class:has-text-danger={!preview} class:has-text-grey={!!preview}
                            >{splitStatus}</span
                          >
                          <button class="button is-small" on:click={() => (splitting = null)}
                            >Cancel</button
                          >
                          <button
                            class="button is-small is-link"
                            class:is-loading={splitBusy}
                            disabled={!preview || splitBusy}
                            on:click={saveSplit}>Save split</button
                          >
                        </div>
                        <p class="help">
                          Your share stays in the category; each person's goes to their account
                          under Assets:Receivables (positive: they owe you). Only "You" undoes a
                          split.
                        </p>
                      </div>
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
  .split-head,
  .split-add,
  .split-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .split-head {
    margin-bottom: 0.5rem;
  }
  .split-by {
    margin-left: auto;
  }
  .split-add {
    margin-top: 0.75rem;
  }
  .split-add .new-person {
    width: 9rem;
  }
  .split-foot {
    margin-top: 0.75rem;
    justify-content: flex-end;
  }
  .split-foot > span {
    margin-right: auto;
  }
  .share-line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.35rem 0;
    border-bottom: 1px solid var(--border-color, rgba(128, 128, 128, 0.2));
  }
  .share-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .share-input {
    width: 6.5rem;
    text-align: right;
  }
  .share-amount {
    width: 7rem;
    text-align: right;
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
    .stack td.fill {
      flex: 1 1 0;
      min-width: 0;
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
    .stats:not(.open) .extra {
      display: none;
    }
  }
</style>
