<script lang="ts">
  // ledger-writer's settings, edited here instead of in YAML: categorization rules (in order, the first
  // match wins) and which bank/card account an alert's "BANK-last4" belongs to. Saved through
  // /api/writer to the ledger folder's settings/, so they're versioned and backed up with the ledger.
  import { onMount } from "svelte";
  import _ from "lodash";
  import * as toast from "bulma-toast";
  import CategorySelect from "$lib/components/CategorySelect.svelte";
  import { ajax, type WriterRule } from "$lib/utils";

  const CHANNELS = ["upi", "card", "netbanking", "atm", "imps", "neft", "fastag"];

  let tab: "rules" | "accounts" = "rules";
  let error = "";
  let rules: WriterRule[] = [];
  let learned: WriterRule[] = [];
  let banks: { key: string; account: string }[] = [];
  // SMS sender IDs (comma-separated on screen): banks are read, ignored ones are never asked about
  let senders = { banks: "", ignore: "" };
  let accounts: string[] = [];
  let editing: number | null = null;
  // unsaved changes: what's on screen differs from what was loaded or last saved
  let saved = "";
  let savedBanks = "";
  // `shown` too: editing a field of a shown rule invalidates `shown`, not `rules`
  const differs = (now: unknown, _shown: unknown, was: string) =>
    !!was && JSON.stringify(now) !== was;
  $: dirty = differs(rules, shown, saved);
  $: banksDirty = !!savedBanks && JSON.stringify([banks, senders]) !== savedBanks;
  const ids = (s: string) => s.split(/[\s,]+/).filter(Boolean);
  const showSenders = (x: { banks: string[]; ignore: string[] }) => ({
    banks: (x.banks || []).join(", "),
    ignore: (x.ignore || []).join(", ")
  });
  let saving = false;
  let filter = "";

  // try a message: which rule would categorize it
  let tryText = "";
  let tryAmount = "";
  let tryResult: { kind: string | null; index?: number; account: string; payee: string } = null;

  const fail = (r: any) => (r && "error" in r ? String(r.error) : "");
  const say = (message: string, ok = true) =>
    toast.toast({ message, type: ok ? "is-success" : "is-danger", duration: ok ? 3000 : 10000 });

  onMount(async () => {
    const [r, b, a, sd] = await Promise.all([
      ajax("/api/writer/settings/rules"),
      ajax("/api/writer/settings/accounts"),
      ajax("/api/writer/accounts"),
      ajax("/api/writer/settings/senders")
    ]);
    error = fail(r) || fail(b) || fail(a) || fail(sd);
    if (error) return;
    rules = (r as any).rules || [];
    learned = (r as any).learned || [];
    banks = _.map((b as any).accounts || {}, (account, key) => ({ key, account }));
    accounts = a as string[];
    senders = showSenders((sd as any).senders);
    saved = JSON.stringify(rules);
    savedBanks = JSON.stringify([banks, senders]);
  });

  $: shown = rules
    .map((r, i) => ({ r, i }))
    .filter(
      ({ r }) =>
        !filter ||
        [r.match, r.raw, r.account, r.payee, r.note].some((v) =>
          (v || "").toLowerCase().includes(filter.toLowerCase())
        )
    );

  function changed() {
    rules = rules;
    tryResult = null;
  }

  function add() {
    rules = [{ match: "", account: "", payee: "" }, ...rules];
    editing = 0;
    filter = "";
  }

  function move(i: number, by: number) {
    const j = i + by;
    if (j < 0 || j >= rules.length) return;
    [rules[i], rules[j]] = [rules[j], rules[i]];
    if (editing === i) editing = j;
    changed();
  }

  function remove(i: number) {
    if (!confirm(`Delete rule ${i + 1}?`)) return;
    rules = rules.filter((_r, j) => j !== i);
    editing = null;
    changed();
  }

  async function save() {
    saving = true;
    const r = await ajax("/api/writer/settings/rules", {
      method: "PUT",
      body: JSON.stringify({ rules })
    });
    saving = false;
    if (fail(r)) return say(`Not saved: ${fail(r)}`, false);
    rules = (r as any).rules;
    saved = JSON.stringify(rules);
    editing = null;
    say("Rules saved. New messages use them from now on.");
  }

  async function saveBanks() {
    saving = true;
    const r = await ajax("/api/writer/settings/accounts", {
      method: "PUT",
      body: JSON.stringify({
        accounts: Object.fromEntries(banks.filter((b) => b.key).map((b) => [b.key, b.account]))
      })
    });
    if (fail(r)) {
      saving = false;
      return say(`Not saved: ${fail(r)}`, false);
    }
    banks = _.map((r as any).accounts, (account, key) => ({ key, account }));
    const sd = await ajax("/api/writer/settings/senders", {
      method: "PUT",
      body: JSON.stringify({ senders: { banks: ids(senders.banks), ignore: ids(senders.ignore) } })
    });
    saving = false;
    if (fail(sd)) return say(`Accounts saved; senders not saved: ${fail(sd)}`, false);
    senders = showSenders((sd as any).senders);
    savedBanks = JSON.stringify([banks, senders]);
    say("Accounts saved.");
  }

  async function tryIt() {
    if (dirty) return say("Save your changes first, then try a message", false);
    const r = await ajax("/api/writer/settings/rules/test", {
      method: "POST",
      body: JSON.stringify({ text: tryText, amount: -Math.abs(parseFloat(tryAmount) || 1) })
    });
    if (fail(r)) return say(fail(r), false);
    tryResult = r as any;
  }

  function describe(r: WriterRule): string[] {
    const when = [];
    if (r.match) when.push(`payee matches “${r.match}”`);
    if (r.raw) when.push(`message text matches “${r.raw}”`);
    if (r.direction) when.push(r.direction === "out" ? "money out" : "money in");
    if (r.channel) when.push(`by ${r.channel}`);
    if (r.amount_min != null) when.push(`₹${r.amount_min} or more`);
    if (r.amount_max != null) when.push(`up to ₹${r.amount_max}`);
    if (r.date_from) when.push(`from ${r.date_from}`);
    if (r.date_to) when.push(`until ${r.date_to}`);
    return when;
  }

  const num = (v: string) => (v === "" || v == null ? undefined : Number(v));
</script>

<section class="section">
  <div class="container is-fluid rules-page">
    {#if error}
      <div class="notification is-danger is-light">{error}</div>
    {:else}
      <div class="tabs is-small mb-3">
        <ul>
          <li class:is-active={tab === "rules"}>
            <a href="#rules" on:click|preventDefault={() => (tab = "rules")}
              >Categorization rules ({rules.length})</a
            >
          </li>
          <li class:is-active={tab === "accounts"}>
            <a href="#accounts" on:click|preventDefault={() => (tab = "accounts")}
              >Bank &amp; card accounts ({banks.length})</a
            >
          </li>
        </ul>
      </div>
    {/if}

    {#if !error && tab === "rules"}
      <p class="is-size-7 mb-3">
        Each new transaction gets the category of the <b>first</b> rule it matches, from the top.
        Rules learned from your review taps come after these, then the ones marked
        <i>catch-all</i>. No match: it goes to Review.
      </p>

      <div class="box p-3 mb-3">
        <p class="is-size-7 mb-2"><b>Try a message</b>: which rule would pick it up?</p>
        <div class="try">
          <input
            class="input is-small"
            placeholder="Payee as the bank writes it, e.g. SWIGGY BANGALORE"
            bind:value={tryText}
          />
          <input
            class="input is-small"
            inputmode="decimal"
            placeholder="₹ spent"
            bind:value={tryAmount}
          />
          <button class="button is-small is-link" disabled={!tryText} on:click={tryIt}>Try</button>
        </div>
        {#if tryResult}
          <p class="is-size-7 mt-2">
            {#if tryResult.kind === "rule"}
              Rule {tryResult.index + 1} → <b>{tryResult.account}</b> as “{tryResult.payee}”
              <a
                href="#rule-{tryResult.index}"
                on:click={() => {
                  filter = "";
                  editing = tryResult.index;
                }}>show</a
              >
            {:else if tryResult.kind === "learned"}
              A rule learned from review → <b>{tryResult.account}</b> as “{tryResult.payee}”
            {:else}
              No rule matches: it would go to Review.
            {/if}
          </p>
        {/if}
      </div>

      <div class="is-flex is-align-items-center mb-3 toolbar">
        <input class="input is-small" placeholder="Find a rule" bind:value={filter} />
        <button class="button is-small" on:click={add}>Add a rule</button>
      </div>

      {#each shown as { r, i } (r)}
        <div class="box p-3 mb-2 rule" id="rule-{i}" class:is-editing={editing === i}>
          <div class="is-flex is-justify-content-space-between is-align-items-start">
            <div
              class="is-clickable summary"
              role="button"
              tabindex="0"
              on:click={() => (editing = editing === i ? null : i)}
              on:keydown={(e) => e.key === "Enter" && (editing = editing === i ? null : i)}
            >
              <span class="tag is-light mr-1">{i + 1}</span>
              {#if r.fallback}<span class="tag is-warning is-light mr-1">catch-all</span>{/if}
              <span class="is-size-7">{describe(r).join(", ") || "(nothing to match yet)"}</span>
              <div>
                → <b>{r.account || "?"}</b>{#if r.payee}&nbsp;as “{r.payee}”{/if}
              </div>
              {#if r.note}<div class="is-size-7 has-text-grey">{r.note}</div>{/if}
            </div>
            <div class="buttons are-small has-addons ml-2 is-flex-shrink-0">
              <button class="button" aria-label="Move up" on:click={() => move(i, -1)}>↑</button>
              <button class="button" aria-label="Move down" on:click={() => move(i, 1)}>↓</button>
            </div>
          </div>
          {#if editing === i}
            <div class="columns is-multiline is-variable is-2 mt-2 is-size-7">
              <div class="column is-half">
                <label class="label is-small" for="m{i}">Payee contains</label>
                <input
                  id="m{i}"
                  class="input is-small"
                  placeholder="swiggy|zomato  (| = or, ^ = starts with)"
                  bind:value={r.match}
                  on:input={changed}
                />
              </div>
              <div class="column is-half">
                <label class="label is-small" for="c{i}">Category</label>
                <CategorySelect options={accounts} placeholder="Category" bind:value={r.account} />
              </div>
              <div class="column is-half">
                <label class="label is-small" for="p{i}">Show payee as</label>
                <input
                  id="p{i}"
                  class="input is-small"
                  placeholder="(as the bank writes it)"
                  bind:value={r.payee}
                  on:input={changed}
                />
              </div>
              <div class="column is-half">
                <label class="label is-small" for="r{i}">Or the full message contains</label>
                <input
                  id="r{i}"
                  class="input is-small"
                  placeholder="e.g. a UPI id: name@okaxis"
                  bind:value={r.raw}
                  on:input={changed}
                />
              </div>
              <div class="column is-one-quarter-tablet is-half-mobile">
                <label class="label is-small" for="d{i}">Money</label>
                <div class="select is-small is-fullwidth">
                  <select id="d{i}" bind:value={r.direction} on:change={changed}>
                    <option value={undefined}>in or out</option>
                    <option value="out">out (spent)</option>
                    <option value="in">in (received)</option>
                  </select>
                </div>
              </div>
              <div class="column is-one-quarter-tablet is-half-mobile">
                <label class="label is-small" for="ch{i}">Paid by</label>
                <div class="select is-small is-fullwidth">
                  <select id="ch{i}" bind:value={r.channel} on:change={changed}>
                    <option value={undefined}>any way</option>
                    {#each CHANNELS as c}<option value={c}>{c}</option>{/each}
                  </select>
                </div>
              </div>
              <div class="column is-one-quarter-tablet is-half-mobile">
                <label class="label is-small" for="amin{i}">From ₹</label>
                <input
                  id="amin{i}"
                  class="input is-small"
                  inputmode="decimal"
                  value={r.amount_min ?? ""}
                  on:input={(e) => {
                    r.amount_min = num(e.currentTarget.value);
                    changed();
                  }}
                />
              </div>
              <div class="column is-one-quarter-tablet is-half-mobile">
                <label class="label is-small" for="amax{i}">Up to ₹</label>
                <input
                  id="amax{i}"
                  class="input is-small"
                  inputmode="decimal"
                  value={r.amount_max ?? ""}
                  on:input={(e) => {
                    r.amount_max = num(e.currentTarget.value);
                    changed();
                  }}
                />
              </div>
              <div class="column is-one-quarter-tablet is-half-mobile">
                <label class="label is-small" for="df{i}">From date</label>
                <input
                  id="df{i}"
                  class="input is-small"
                  type="date"
                  bind:value={r.date_from}
                  on:input={changed}
                />
              </div>
              <div class="column is-one-quarter-tablet is-half-mobile">
                <label class="label is-small" for="dt{i}">Until date</label>
                <input
                  id="dt{i}"
                  class="input is-small"
                  type="date"
                  bind:value={r.date_to}
                  on:input={changed}
                />
              </div>
              <div class="column is-half">
                <label class="checkbox is-size-7">
                  <input type="checkbox" bind:checked={r.fallback} on:change={changed} />
                  Catch-all: only when no other rule or learned rule matches
                </label>
              </div>
              <div class="column is-full">
                <label class="label is-small" for="n{i}">Note (why this rule exists)</label>
                <textarea
                  id="n{i}"
                  class="textarea is-small"
                  rows="2"
                  bind:value={r.note}
                  on:input={changed}
                />
              </div>
              <div class="column is-full">
                <button class="button is-small is-danger is-light" on:click={() => remove(i)}
                  >Delete rule</button
                >
              </div>
            </div>
          {/if}
        </div>
      {/each}

      {#if learned.length}
        <details class="mt-4">
          <summary class="is-size-7">Learned from your review taps ({learned.length})</summary>
          <table class="table is-narrow is-fullwidth is-size-7 mt-2">
            <tbody>
              {#each learned as l}
                <tr><td>{l.match}</td><td>{l.account}</td><td>{l.payee || ""}</td></tr>
              {/each}
            </tbody>
          </table>
        </details>
      {/if}

      {#if dirty}
        <div class="save-bar box p-3">
          <span class="is-size-7">Unsaved changes</span>
          <button class="button is-link" class:is-loading={saving} disabled={saving} on:click={save}
            >Save rules</button
          >
        </div>
      {/if}
    {/if}

    {#if !error && tab === "accounts"}
      <p class="is-size-7 mb-3">
        Bank alerts and statements name an account by its bank and last 4 digits (e.g. HDFC-1234).
        This list says which ledger account that is. A new card: add it here, then use Retry on its
        review item.
      </p>
      {#each banks as b, i}
        <div class="bank-row mb-2">
          <input class="input is-small" placeholder="BANK-1234" bind:value={b.key} />
          <CategorySelect
            options={accounts.filter((a) => /^(Assets|Liabilities):/.test(a))}
            placeholder="Liabilities:CC:HDFC"
            roots={["Assets", "Liabilities"]}
            bind:value={b.account}
          />
          <button
            class="button is-small is-white"
            aria-label="Remove"
            on:click={() => {
              banks = banks.filter((_b, j) => j !== i);
            }}><span class="icon"><i class="fas fa-xmark" /></span></button
          >
        </div>
      {/each}
      <button
        class="button is-small"
        on:click={() => {
          banks = [...banks, { key: "", account: "" }];
        }}>Add an account</button
      >
      <div class="field mt-5">
        <label class="label is-small" for="sms-banks">Bank SMS senders</label>
        <p class="is-size-7 mb-1">
          The sender ID your SMS app shows, e.g. AX-HDFCBK-S → HDFCBK. Only these are read. An SMS
          about money from a sender not listed shows up in Review to ask.
        </p>
        <textarea id="sms-banks" class="textarea is-small" rows="2" bind:value={senders.banks} />
      </div>
      <div class="field">
        <label class="label is-small" for="sms-ignore">Not banks</label>
        <p class="is-size-7 mb-1">Shops and apps whose payment SMS shouldn't be asked about.</p>
        <textarea id="sms-ignore" class="textarea is-small" rows="2" bind:value={senders.ignore} />
      </div>
      {#if banksDirty}
        <div class="save-bar box p-3">
          <span class="is-size-7">Unsaved changes</span>
          <button
            class="button is-link"
            class:is-loading={saving}
            disabled={saving}
            on:click={saveBanks}>Save accounts</button
          >
        </div>
      {/if}
    {/if}
  </div>
</section>

<style lang="scss">
  .rules-page {
    max-width: 900px;
    padding-bottom: 5rem;
  }
  .try {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 6rem auto;
    gap: 0.5rem;
  }
  .toolbar {
    gap: 0.5rem;
  }
  .rule.is-editing {
    outline: 2px solid var(--bulma-link, #485fc7);
  }
  .summary {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .bank-row {
    display: grid;
    grid-template-columns: 9rem minmax(0, 1fr) auto;
    gap: 0.5rem;
    align-items: center;
  }
  .save-bar {
    position: sticky;
    bottom: 0.5rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    z-index: 20;
  }
</style>
