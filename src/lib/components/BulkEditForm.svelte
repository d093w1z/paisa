<script lang="ts">
  import _ from "lodash";
  import { createEventDispatcher } from "svelte";
  import Select from "svelte-select";
  import CategorySelect from "$lib/components/CategorySelect.svelte";
  import { RECEIVABLES } from "$lib/bulk_edit";

  export let accounts: string[];
  // how many transactions the operation applies to: the ticked ones, or every one the search shows
  export let targetCount = 0;
  export let ticked = false;

  $: selectItems = _.map(accounts, (account) => {
    return { id: account, name: account };
  });
  $: categories = accounts.filter((a) => !a.startsWith(RECEIVABLES));
  $: people = accounts
    .filter((a) => a.startsWith(RECEIVABLES))
    .map((a) => a.slice(RECEIVABLES.length))
    .sort();

  let selectedItem: { id: string; name: string };

  const OPERATIONS = [
    { id: "set_category", label: "Set category" },
    { id: "split", label: "Split with people" },
    { id: "set_payee", label: "Set payee" },
    { id: "add_tag", label: "Add tag" },
    { id: "remove_tag", label: "Remove tag" },
    { id: "delete", label: "Delete (pending only)" },
    { id: "rename_account", label: "Rename Account" }
  ];
  let selectedOperation = OPERATIONS[0].id;

  let args = { oldAccountName: "", newAccountName: "" };
  let category = "";
  let payee = "";
  let tag = "";
  let splitWith: string[] = [];
  let shareOf: Record<string, string> = {};
  let newPerson = "";

  function togglePerson(name: string) {
    splitWith = splitWith.includes(name)
      ? splitWith.filter((p) => p !== name)
      : [...splitWith, name];
  }

  function addPerson() {
    const name = _.trim(newPerson).replace(/[:;]/g, " ");
    if (name && !splitWith.includes(name)) splitWith = [...splitWith, name];
    newPerson = "";
  }

  // blank amounts everywhere: equal shares; any amount typed: exactly those amounts (blank = nothing)
  $: exact = splitWith.some((p) => _.trim(shareOf[p] || "") !== "");

  function operationArgs() {
    switch (selectedOperation) {
      case "rename_account":
        return args;
      case "set_category":
        return { account: category };
      case "set_payee":
        return { payee };
      case "add_tag":
      case "remove_tag":
        return { tag };
      case "split":
        return exact
          ? {
              shares: Object.fromEntries(
                splitWith.map((p) => [p, Number(_.trim(shareOf[p] || "0").replace(/,/g, "")) || 0])
              )
            }
          : { people: splitWith };
      default:
        return {};
    }
  }

  $: ready =
    targetCount > 0 &&
    ((selectedOperation === "set_category" && _.trim(category) !== "") ||
      (selectedOperation === "set_payee" && _.trim(payee) !== "") ||
      (["add_tag", "remove_tag"].includes(selectedOperation) && /^[\w-]+/.test(_.trim(tag))) ||
      selectedOperation === "split" ||
      selectedOperation === "delete" ||
      (selectedOperation === "rename_account" && args.oldAccountName && args.newAccountName));

  const dispatch = createEventDispatcher();
</script>

<div class="box bulk-edit py-3 px-3">
  <div class="field is-grouped is-grouped-multiline">
    <div class="control">
      <div class="select">
        <select bind:value={selectedOperation}>
          {#each OPERATIONS as operation}
            <option value={operation.id}>{operation.label}</option>
          {/each}
        </select>
      </div>
    </div>
    {#if selectedOperation === "rename_account"}
      <div class="control is-expanded">
        <Select
          bind:value={selectedItem}
          showChevron={true}
          items={selectItems}
          label="name"
          itemId="id"
          placeholder="Old Account name"
          searchable={true}
          clearable={false}
          on:change={(_e) => {
            args.oldAccountName = selectedItem.name;
          }}
        ></Select>
      </div>
      <div class="control is-expanded">
        <input
          bind:value={args.newAccountName}
          class="input"
          type="text"
          placeholder="New Account name"
        />
      </div>
    {:else if selectedOperation === "set_category"}
      <div class="control is-expanded">
        <CategorySelect options={categories} placeholder="Category" bind:value={category} />
      </div>
    {:else if selectedOperation === "set_payee"}
      <div class="control is-expanded">
        <input class="input" type="text" placeholder="Payee" bind:value={payee} />
      </div>
    {:else if selectedOperation === "add_tag" || selectedOperation === "remove_tag"}
      <div class="control is-expanded">
        <input
          class="input"
          type="text"
          placeholder={selectedOperation === "add_tag"
            ? "name:value, e.g. Recurring:Netflix (shows on the Recurring page)"
            : "name"}
          bind:value={tag}
        />
      </div>
    {/if}
    <p class="control">
      <button
        class="button is-link"
        disabled={!ready}
        on:click={(_e) =>
          dispatch("preview", { operation: selectedOperation, args: operationArgs() })}
        >Preview</button
      >
    </p>
  </div>

  {#if selectedOperation === "split"}
    <div class="split-people mb-2">
      {#each _.uniq([...people, ...splitWith]) as p}
        <button
          class="button is-small is-rounded"
          class:is-link={splitWith.includes(p)}
          on:click={() => togglePerson(p)}>{p}</button
        >
      {/each}
      <input
        class="input is-small new-person"
        placeholder="Someone new"
        autocapitalize="words"
        bind:value={newPerson}
        on:change={addPerson}
      />
    </div>
    {#if splitWith.length}
      <div class="split-amounts">
        {#each splitWith as p}
          <label class="is-size-7"
            >{p}
            <input
              class="input is-small"
              inputmode="decimal"
              placeholder="equal"
              bind:value={shareOf[p]}
            /></label
          >
        {/each}
      </div>
    {/if}
    <p class="help">
      {#if splitWith.length === 0}
        No one picked: Preview removes existing splits, so you pay the whole amount.
      {:else if exact}
        Exactly these amounts go to each person (blank = nothing); you keep the rest.
      {:else}
        Each transaction is shared equally between you and {splitWith.join(", ")}. Type amounts for
        exact shares.
      {/if}
      Shares go to Assets:Receivables:&lt;name&gt; (what they owe you).
    </p>
  {:else if selectedOperation === "delete"}
    <p class="help">
      Only pending (!) entries are deleted, the ones no statement has confirmed yet. Confirmed
      entries are skipped.
    </p>
  {/if}
  <p class="help">
    Applies to {targetCount}
    {ticked ? "ticked" : "shown"} transaction{targetCount === 1 ? "" : "s"}. {ticked
      ? ""
      : "Tick rows to pick some."} Preview shows every change before anything is saved.
  </p>
</div>

<style lang="scss">
  @media screen and (max-width: 768px) {
    /* phones: the operation, its value and Preview each get a full-width line */
    .bulk-edit :global(.field.is-grouped > .control.is-expanded) {
      flex-basis: 100%;
    }
  }
  .split-people {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
  }
  .new-person {
    width: 9rem;
  }
  .split-amounts {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(7rem, 1fr));
    gap: 0.5rem;
    margin-bottom: 0.5rem;
  }
</style>
