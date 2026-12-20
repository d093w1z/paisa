<script context="module" lang="ts">
  import _ from "lodash";
  import type { WriterTxn } from "$lib/utils";

  export const RECV = "Assets:Receivables:";

  // your part of a transaction: its amount less other people's shares
  export function mineOf(t: WriterTxn) {
    return _.round(
      Math.abs(Number(t.amount)) -
        _.sumBy(Object.values(t.shares || {}), (a) => Math.abs(Number(a))),
      2
    );
  }

  // "Expenses:Food:Dining" → "Food › Dining", "Assets:Receivables:Sanika" → "Sanika"
  export function shortName(account: string) {
    return account.startsWith(RECV)
      ? account.slice(RECV.length)
      : account.split(":").slice(1).slice(-2).join(" › ");
  }
</script>

<script lang="ts">
  // One transaction, everything about it in one form with one Save: category, name, amount, date, split.
  // The writer saves all of it in one commit, or none of it.
  import { ajax, type EditResult, type WriterError } from "$lib/utils";
  import { createEventDispatcher } from "svelte";
  import CategorySelect from "$lib/components/CategorySelect.svelte";
  import SplitShares, { type Share, type SplitBy } from "$lib/components/SplitShares.svelte";

  export let txn: WriterTxn;
  export let categories: string[] = [];
  export let people: string[] = [];
  export let learn = false;
  export let split = Object.keys(txn.shares || {}).length > 0; // show who shares it
  // asks before creating a category: true = create, false = exists, null = don't save
  export let confirmNew: (account: string) => boolean | null;

  const dispatch = createEventDispatcher<{ saved: EditResult; remove: void; close: void }>();
  const had = Object.entries(txn.shares || {});
  const uncategorized = txn.category.endsWith(":Uncategorized");
  const original = String(Math.abs(Number(txn.amount)));

  let category = uncategorized ? "" : txn.category;
  let payee = txn.payee;
  let amount = original;
  let date = txn.date;
  let by: SplitBy = had.length ? "exact" : "equal";
  let shares: Share[] = had.length
    ? [
        ...(mineOf(txn) > 0 ? [{ name: "me", value: String(mineOf(txn)) }] : []),
        ...had.map(([acct, a]) => ({
          name: acct.startsWith(RECV) ? acct.slice(RECV.length) : acct,
          value: String(Math.abs(Number(a)))
        }))
      ]
    : [{ name: "me", value: "1" }];
  let ok = true;
  let busy = false;
  let error = "";

  $: total = Math.round((Number(amount) || 0) * 100);
  $: confirmed = txn.status !== "pending";
  $: valid = total > 0 && !!date && !!payee.trim() && (!split || ok);

  async function save() {
    const account = category.trim();
    const body: Record<string, unknown> = {};
    if (account && (account !== txn.category || learn)) {
      const isNew = confirmNew(account);
      if (isNew === null) return;
      Object.assign(body, { account, new_account: isNew });
      if (learn) Object.assign(body, { make_rule: true, payee: payee.trim() });
    }
    if (payee.trim() !== txn.payee) body.payee = payee.trim();
    if (Number(amount) !== Number(original)) body.amount = amount;
    if (date !== txn.date) body.date = date;
    if (split && (had.length || shares.some((s) => s.name !== "me")))
      body.split = {
        by,
        shares: Object.fromEntries(
          shares.map((s) => [s.name, by === "equal" ? "1" : s.value.trim() || "0"])
        )
      };
    else if (!split && had.length) body.split = { by: "equal", shares: { me: "1" } };
    if (_.isEmpty(body)) return dispatch("close");

    busy = true;
    error = "";
    const res: EditResult | WriterError = await ajax(
      "/api/writer/txns/:id/edit",
      { method: "POST", body: JSON.stringify(body) },
      { id: String(txn.id) }
    );
    busy = false;
    if ("error" in res) error = res.error;
    else dispatch("saved", res);
  }
</script>

<div class="box py-3 px-3 mb-2 txn-editor">
  <p class="is-size-7 has-text-grey raw">{txn.account} · {txn.raw || txn.payee_raw || ""}</p>

  <div class="wide">
    <span class="label is-small mb-1">Category</span>
    {#if txn.suggestions?.length}
      <div class="chips">
        {#each txn.suggestions as s}
          <button
            type="button"
            class="button is-small is-rounded"
            class:is-link={category === s}
            title={s}
            on:click={() => (category = s)}>{shortName(s)}</button
          >
        {/each}
      </div>
    {/if}
    <CategorySelect
      options={categories}
      near={txn.category}
      placeholder="Pick a category"
      bind:value={category}
    />
  </div>

  <div class="fields">
    <label class="name">
      <span class="label is-small mb-1">Name</span>
      <input class="input is-small" maxlength="80" bind:value={payee} />
    </label>
    <label>
      <span class="label is-small mb-1">Amount ₹</span>
      <input class="input is-small" inputmode="decimal" disabled={confirmed} bind:value={amount} />
    </label>
    <label>
      <span class="label is-small mb-1">Date</span>
      <input class="input is-small" type="date" disabled={confirmed} bind:value={date} />
    </label>
  </div>
  {#if confirmed}
    <p class="help mt-0">The bank statement confirmed the amount and date, so they stay.</p>
  {/if}

  <label class="checkbox is-size-7">
    <input type="checkbox" bind:checked={split} /> Split with people
  </label>
  {#if split}
    <div class="split">
      <SplitShares {total} {people} bind:by bind:shares bind:ok />
    </div>
  {/if}

  <label class="checkbox is-size-7">
    <input type="checkbox" disabled={!category} bind:checked={learn} /> Always use this category and
    name for
    {txn.payee_raw || txn.payee}
  </label>

  {#if error}<p class="has-text-danger is-size-7">Nothing saved: {error}</p>{/if}
  <div class="foot">
    {#if !confirmed}
      <button
        type="button"
        class="button is-small is-danger is-light remove"
        on:click={() => dispatch("remove")}>Remove</button
      >
    {/if}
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
  .txn-editor {
    max-width: 44rem;
    display: grid;
    gap: 0.75rem;
  }
  .raw {
    overflow-wrap: anywhere;
  }
  .wide {
    min-width: 0;
  }
  .chips,
  .fields,
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .chips {
    margin-bottom: 0.5rem;
  }
  .fields label {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .fields .name {
    flex: 3 1 14rem;
  }
  .foot {
    justify-content: flex-end;
  }
  .foot .remove {
    margin-right: auto;
  }
</style>
