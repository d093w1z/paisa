<script lang="ts">
  // Set this month's budgets without writing ledger syntax: saved as `~ monthly` rules in budget.ledger
  // (see $lib/budget_file). The file and its include line are created on the first save.
  import { createEventDispatcher, onMount } from "svelte";
  import * as toast from "bulma-toast";
  import _ from "lodash";
  import CategorySelect from "$lib/components/CategorySelect.svelte";
  import { BUDGET_FILE, activeRule, parseBudget, setBudget } from "$lib/budget_file";
  import { ajax, formatCurrency, now, type LedgerFile } from "$lib/utils";

  const dispatch = createEventDispatcher();
  const month = now().format("YYYY-MM");

  let files: LedgerFile[] = [];
  let categories: string[] = [];
  let fundingOptions: string[] = [];
  let rows: { account: string; amount: string }[] = [];
  let funding = "";
  let saving = false;

  $: budgetFile = files.find((f) => f.name === BUDGET_FILE);
  $: valid = rows.filter((r) => r.account && parseFloat(r.amount) > 0);
  $: total = _.sumBy(valid, (r) => parseFloat(r.amount));

  onMount(async () => {
    let accounts: string[];
    ({ files, accounts } = await ajax("/api/editor/files"));
    categories = accounts.filter((a) => a.startsWith("Expenses:"));
    // money for the budget comes from a group of accounts, e.g. Assets:Bank (all bank accounts)
    fundingOptions = _.uniq(
      accounts.filter((a) => a.startsWith("Assets:")).map((a) => a.split(":").slice(0, 2).join(":"))
    ).sort();
    const rule = activeRule(parseBudget(budgetFile?.content || ""), month);
    rows = (rule?.lines || []).map((l) => ({ account: l.account, amount: String(l.amount) }));
    if (!rows.length) rows = [{ account: "", amount: "" }];
    funding =
      rule?.funding ||
      ["Assets:Checking", "Assets:Bank"].find((a) => fundingOptions.includes(a)) ||
      fundingOptions[0] ||
      "Assets:Checking";
  });

  async function save(name: string, content: string, base?: string, create = false) {
    const r = await ajax("/api/editor/save", {
      method: "POST",
      body: JSON.stringify({
        name,
        content,
        base_sha256: base,
        operation: create ? "create" : undefined
      }),
      background: true
    });
    if (!r.saved) throw new Error(`${name}: ${r.message}`);
  }

  async function submit() {
    saving = true;
    try {
      const lines = valid.map((r) => ({ account: r.account, amount: parseFloat(r.amount) }));
      const content = setBudget(
        budgetFile?.content || "",
        month,
        lines,
        funding,
        USER_CONFIG.default_currency
      );
      await save(BUDGET_FILE, content, budgetFile?.sha256, !budgetFile);
      // the main journal is the file the others are included from
      const main = files.find((f) => f.name === USER_CONFIG.journal_path.split("/").pop());
      if (main && !main.content.split("\n").includes(`include ${BUDGET_FILE}`)) {
        const text = main.content.replace(/\n*$/, "\n") + `include ${BUDGET_FILE}\n`;
        await save(main.name, text, main.sha256);
      }
      toast.toast({ message: "Budget saved", type: "is-success" });
      dispatch("saved");
    } catch (e) {
      toast.toast({
        message: `Budget not saved: ${e.message}`,
        type: "is-danger",
        duration: 10000
      });
    } finally {
      saving = false;
    }
  }
</script>

<div class="box budget-form">
  <p class="is-size-7 mb-3">
    Monthly budget from {now().format("MMM YYYY")} on. Earlier months keep the budget they had. Unspent
    money carries over to the next month. Clear an amount to drop a category.
  </p>
  {#each rows as row, i}
    <div class="budget-row mb-2">
      <div class="category">
        <CategorySelect options={categories} placeholder="Category" bind:value={row.account} />
      </div>
      <div>
        <input
          class="input"
          inputmode="decimal"
          placeholder="per month"
          aria-label="Monthly amount"
          bind:value={row.amount}
        />
      </div>
      <div>
        <button
          class="button is-white"
          aria-label="Remove"
          on:click={() => (rows = rows.filter((_r, j) => j !== i))}
          ><span class="icon"><i class="fas fa-xmark" /></span></button
        >
      </div>
    </div>
  {/each}
  <button
    class="button is-small mb-3"
    on:click={() => (rows = [...rows, { account: "", amount: "" }])}>Add a category</button
  >
  <div class="field">
    <label class="label is-small" for="budget-funding">Paid from</label>
    <div class="select is-small">
      <select id="budget-funding" bind:value={funding}>
        {#each fundingOptions as a}
          <option value={a}>{a}</option>
        {/each}
      </select>
    </div>
  </div>
  <div class="is-flex is-align-items-center is-justify-content-space-between">
    <span class="is-size-7">Total {formatCurrency(total)} a month</span>
    <div class="buttons">
      <button class="button" on:click={() => dispatch("cancel")}>Cancel</button>
      <button class="button is-link" class:is-loading={saving} disabled={saving} on:click={submit}
        >Save budget</button
      >
    </div>
  </div>
</div>

<style lang="scss">
  .budget-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 7rem auto; /* category, amount, remove */
    gap: 0.5rem;
    align-items: center;
  }
</style>
