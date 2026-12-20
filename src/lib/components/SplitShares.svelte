<script context="module" lang="ts">
  export const SPLIT_BY = { equal: "Equal", exact: "₹", percent: "%", units: "Shares" } as const;
  export type SplitBy = keyof typeof SPLIT_BY;
  export type Share = { name: string; value: string };
</script>

<script lang="ts">
  // Who shares a bill and how, like Splitwise: the method, one line per person with a live ₹
  // preview, and people to add. "me" is you. The default slot gets `ok` (the shares add up) for
  // its buttons; the "head" slot is the title.
  import { formatCurrency } from "$lib/utils";
  import _ from "lodash";

  export let total: number; // paise
  export let people: string[] = [];
  export let by: SplitBy = "equal";
  export let shares: Share[] = [];
  export let ok = false; // the shares add up (also given to the default slot)

  const SPLIT_KEYS = Object.keys(SPLIT_BY) as SplitBy[];
  let newPerson = "";

  $: hasMe = shares.some((s) => s.name === "me");
  $: sum = _.sumBy(shares, (s) => Number(s.value) || 0);
  $: preview = allocate(total, by, shares);
  $: ok = !!preview;
  $: exactRest = total - Math.round(sum * 100);
  $: status =
    by === "equal"
      ? `${shares.length} way${shares.length === 1 ? "" : "s"}`
      : by === "percent"
        ? Math.abs(sum - 100) < 1e-9
          ? "100% ✓"
          : `${_.round(sum, 2)}% of 100%`
        : by === "units"
          ? `${_.round(sum, 2)} shares`
          : exactRest < 0
            ? `${formatCurrency(-exactRest / 100, 2)} too much`
            : hasMe
              ? exactRest === 0
                ? "Adds up ✓"
                : `${formatCurrency(exactRest / 100, 2)} not given to anyone`
              : "The rest is yours";

  // The writer's rule, for the preview: paise per share; leftover paise go one at a time from the top.
  function allocate(total: number, by: SplitBy, shares: Share[]): number[] | null {
    if (shares.length === 0 || total <= 0) return null;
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
  function setBy(next: SplitBy) {
    by = next;
    if (shares.length === 0) return;
    const even = allocate(by === "percent" ? 10000 : Math.max(total, 1), "equal", shares);
    shares = shares.map((s, i) => ({
      ...s,
      value: by === "units" || by === "equal" ? "1" : String(even[i] / 100)
    }));
  }

  export function addPerson(name: string) {
    name = name.trim();
    newPerson = "";
    if (!name || shares.some((s) => s.name.toLowerCase() === name.toLowerCase())) return;
    shares = [...shares, { name, value: "1" }];
    setBy(by);
  }

  function removeShare(i: number) {
    shares = shares.filter((_s, j) => j !== i);
    setBy(by);
  }

  const label = (name: string) => (name === "me" ? "You" : name);
</script>

<div class="split-head">
  <slot name="head" />
  <div class="buttons has-addons mb-0 split-by">
    {#each SPLIT_KEYS as k}
      <button
        class="button is-small mb-0"
        class:is-link={by === k}
        class:is-selected={by === k}
        aria-pressed={by === k}
        on:click={() => setBy(k)}>{SPLIT_BY[k]}</button
      >
    {/each}
  </div>
</div>
{#each shares as s, i (s.name)}
  <div class="share-line">
    <span class="share-name">{label(s.name)}</span>
    {#if by !== "equal"}
      <input
        class="input is-small share-input"
        inputmode="decimal"
        aria-label="{label(s.name)} ({SPLIT_BY[by]})"
        bind:value={s.value}
      />
    {/if}
    <span class="share-amount is-family-monospace"
      >{preview ? formatCurrency(preview[i] / 100, 2) : "–"}</span
    >
    <button class="delete" aria-label="Remove {label(s.name)}" on:click={() => removeShare(i)} />
  </div>
{/each}
{#if by === "exact" && !hasMe && exactRest > 0}
  <div class="share-line has-text-grey">
    <span class="share-name">You (the rest)</span>
    <span class="share-amount is-family-monospace">{formatCurrency(exactRest / 100, 2)}</span>
  </div>
{/if}
<div class="split-add">
  {#if !hasMe}
    <button class="button is-small is-rounded" on:click={() => addPerson("me")}>+ You</button>
  {/if}
  {#each people.filter((p) => !shares.some((s) => s.name.toLowerCase() === p.toLowerCase())) as p}
    <button class="button is-small is-rounded" on:click={() => addPerson(p)}>+ {p}</button>
  {/each}
  <input
    class="input is-small new-person"
    placeholder="New person"
    autocapitalize="words"
    bind:value={newPerson}
    on:keydown={(e) => e.key === "Enter" && addPerson(newPerson)}
  />
  {#if newPerson.trim()}
    <button class="button is-small" on:click={() => addPerson(newPerson)}>Add</button>
  {/if}
</div>
<div class="split-foot">
  <span class:has-text-danger={!preview} class:has-text-grey={!!preview}>{status}</span>
  <slot {ok} />
</div>

<style>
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
</style>
