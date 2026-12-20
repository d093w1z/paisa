<script lang="ts">
  // A payment no bank reports: cash paid, cash received, or a bill someone else paid.
  import { ajax, formatCurrency } from "$lib/utils";
  import { createEventDispatcher } from "svelte";
  import dayjs from "dayjs";
  import CategorySelect from "$lib/components/CategorySelect.svelte";
  import SplitShares, { type Share, type SplitBy } from "$lib/components/SplitShares.svelte";
  import { RECV, shortName } from "$lib/components/TxnEditor.svelte";

  export let categories: string[] = [];
  export let people: string[] = [];
  // asks before creating a category: true = create, false = exists, null = don't save
  export let confirmNew: (account: string) => boolean | null;

  const dispatch = createEventDispatcher<{ saved: string; close: void }>();
  type Mode = "paid" | "received" | "other";
  const MODES: [Mode, string][] = [
    ["paid", "I paid cash"],
    ["received", "I got cash"],
    ["other", "Someone else paid"]
  ];
  let mode: Mode = "paid";

  let amount = "";
  let payee = "";
  let date = dayjs().format("YYYY-MM-DD");
  let category = "";
  let person = ""; // who gave the cash, or who paid the bill
  let split = false;
  let by: SplitBy = "equal";
  let shares: Share[] = [{ name: "me", value: "1" }];
  let ok = true;
  let busy = false;
  let error = "";
  let editor: SplitShares;

  $: total = Math.round((Number(amount) || 0) * 100);
  $: sharing = mode === "other" || (mode === "paid" && split);
  $: from = mode === "received" && person; // money from a person settles what they owe
  $: options = categories.filter((a) =>
    mode === "other" ? a.startsWith("Expenses:") : !a.startsWith("Assets:Cash")
  );
  $: name = payee.trim() || (from ? `Cash from ${person}` : "");
  $: valid =
    total > 0 &&
    !!date &&
    !!name &&
    (from || !!category) &&
    (mode !== "other" || !!person) &&
    (!sharing || ok);

  function setMode(m: Mode) {
    mode = m;
    person = category = error = "";
    split = false;
    by = "equal";
    shares = [{ name: "me", value: "1" }];
  }

  function setPerson(p: string) {
    person = person === p ? "" : p.trim();
    if (mode === "other" && person) editor.addPerson(person); // they usually had a share too
  }

  // the same thing as last time: its category, unless one is picked already
  async function recall() {
    const q = payee.trim();
    if (category || q.length < 3) return;
    const res = await ajax(
      "/api/writer/txns?q=:q&account=:account&date_from=:from&date_to=:to",
      { background: true },
      { q: encodeURIComponent(q), account: "", from: "", to: "" }
    );
    if ("error" in res || category) return;
    const same = res.find(
      (t) =>
        t.payee.toLowerCase() === q.toLowerCase() &&
        options.includes(t.category) &&
        !t.category.endsWith(":Uncategorized")
    );
    if (same) category = same.category;
  }

  async function save() {
    const isNew = from ? false : confirmNew(category);
    if (isNew === null) return;
    const parts = Object.fromEntries(
      shares.map((s) => [s.name, by === "equal" ? "1" : s.value.trim() || "0"])
    );
    const base = { date, payee: name, amount: amount.trim() };
    busy = true;
    error = "";
    let message = "";
    if (mode === "other") {
      const res = await ajax("/api/writer/txns/paid-by", {
        method: "POST",
        body: JSON.stringify({ ...base, payer: person, account: category, by, shares: parts })
      });
      if ("error" in res) error = res.error;
      else message = `${res.payee}: your share ₹${res.mine}, owed to ${res.payer}`;
    } else {
      const res = await ajax("/api/writer/txns/cash", {
        method: "POST",
        body: JSON.stringify({
          ...base,
          received: mode === "received",
          account: from ? RECV + person : category,
          new_account: isNew,
          split: sharing && shares.some((s) => s.name !== "me") ? { by, shares: parts } : undefined
        })
      });
      if ("error" in res) error = res.error;
      else
        message =
          `${res.payee} ₹${res.amount} → ${shortName(res.account)}` +
          (res.budget ? `. ${res.budget.text}` : "");
    }
    busy = false;
    if (message) dispatch("saved", message);
  }
</script>

<div class="box py-3 px-3 mb-4 add-payment">
  <div class="buttons has-addons mb-0">
    {#each MODES as [k, label]}
      <button
        type="button"
        class="button is-small mb-0"
        class:is-link={mode === k}
        aria-pressed={mode === k}
        on:click={() => setMode(k)}>{label}</button
      >
    {/each}
  </div>

  <div class="fields">
    <label>
      <span class="label is-small mb-1">{mode === "other" ? "Whole bill ₹" : "Amount ₹"}</span>
      <input class="input is-small amount" inputmode="decimal" bind:value={amount} />
    </label>
    <label class="name">
      <span class="label is-small mb-1">{mode === "received" ? "What for" : "What"}</span>
      <input
        class="input is-small"
        maxlength="80"
        placeholder={from ? name : mode === "received" ? "Sold old phone" : "Tea, auto, dinner…"}
        bind:value={payee}
        on:change={recall}
      />
    </label>
    <label>
      <span class="label is-small mb-1">Date</span>
      <input class="input is-small" type="date" bind:value={date} />
    </label>
  </div>

  {#if mode !== "paid"}
    <div>
      <span class="label is-small mb-1">{mode === "other" ? "Paid by" : "From"}</span>
      <div class="chips">
        {#each people as p}
          <button
            type="button"
            class="button is-small is-rounded"
            class:is-link={person === p}
            on:click={() => setPerson(p)}>{p}</button
          >
        {/each}
        <input
          class="input is-small new-person"
          placeholder="Someone new"
          autocapitalize="words"
          value={people.includes(person) ? "" : person}
          on:change={(e) => setPerson(e.currentTarget.value)}
        />
      </div>
    </div>
  {/if}

  {#if from}
    <p class="help mt-0">
      Goes to {person}'s account: it pays back what they owe you, or is money you now owe them. If
      it was a gift or a sale, leave the person out and pick a category.
    </p>
  {:else}
    <div>
      <span class="label is-small mb-1"
        >{mode === "received"
          ? "Or a category"
          : mode === "other"
            ? "Your category"
            : "Category"}</span
      >
      <CategorySelect
        {options}
        near={mode === "received" ? "Income:Other" : ""}
        placeholder="Pick a category"
        bind:value={category}
      />
    </div>
  {/if}

  {#if mode === "paid"}
    <label class="checkbox is-size-7">
      <input type="checkbox" bind:checked={split} /> Split with people
    </label>
  {/if}
  {#if sharing}
    <div>
      <SplitShares bind:this={editor} {total} {people} bind:by bind:shares bind:ok>
        <strong slot="head">Shared {formatCurrency(total / 100, 2)}</strong>
      </SplitShares>
    </div>
  {/if}
  {#if mode === "other"}
    <p class="help mt-0">
      Only your share is recorded, as money you owe {person || "them"}. Paying them back settles it.
    </p>
  {/if}

  {#if error}<p class="has-text-danger is-size-7">Not saved: {error}</p>{/if}
  <div class="foot">
    <button type="button" class="button is-small" on:click={() => dispatch("close")}>Cancel</button>
    <button
      type="button"
      class="button is-small is-link"
      class:is-loading={busy}
      disabled={!valid || busy}
      on:click={save}>Save</button
    >
  </div>
</div>

<style>
  .add-payment {
    max-width: 44rem;
    display: grid;
    gap: 0.75rem;
  }
  .add-payment > * {
    min-width: 0;
  }
  .fields,
  .chips,
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .fields label {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .fields .name {
    flex: 3 1 14rem;
  }
  .new-person {
    width: 9rem;
  }
  .foot {
    justify-content: flex-end;
  }
</style>
