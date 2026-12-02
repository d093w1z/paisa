<script lang="ts">
  // One category, picked from a searchable list that works on phones (a <datalist> doesn't on most
  // mobile browsers). The writer's suggestions come first; typing a name that isn't listed offers to add it.
  import { iconify } from "$lib/icon";
  import Select from "svelte-select";

  export let value = "";
  export let options: string[] = [];
  export let suggestions: string[] = [];
  export let placeholder = "";

  type Item = { value: string; label: string; group: string; created?: boolean };

  const groupBy = (i: Item) => i.group;
  let filterText = "";
  let created: Item | null = null;
  $: items = [
    ...suggestions.map((s) => ({ value: s, label: s, group: "Suggested" })),
    ...options
      .filter((o) => !suggestions.includes(o))
      .map((o) => ({ value: o, label: o, group: "All" })),
    ...(created ? [created] : [])
  ] as Item[];
  $: selected = value
    ? items.find((i) => i.value === value) || { value, label: value, group: "" }
    : null;

  function onFilter(e: CustomEvent<Item[]>) {
    const typed = filterText.trim();
    if (e.detail.length === 0 && typed)
      created = { value: typed, label: typed, group: "New", created: true };
  }
</script>

<Select
  --list-z-index="30"
  --list-max-height="16rem"
  class="is-small custom-icon"
  {items}
  value={selected}
  {groupBy}
  searchable
  clearable
  listAutoWidth={false}
  {placeholder}
  bind:filterText
  on:filter={onFilter}
  on:change={(e) => (value = e.detail.value)}
  on:clear={() => (value = "")}
>
  <div slot="selection" let:selection>{iconify(selection.label)}</div>
  <div slot="item" let:item>{item.created ? "Add: " : ""}{iconify(item.label)}</div>
</Select>
