<script lang="ts">
  // One category, picked from a searchable list that works on phones (a <datalist> doesn't on most
  // mobile browsers). The writer's suggestions come first. A name that isn't a category yet is
  // offered as new, placed where it fits: "cafe" next to the current category (Expenses:Food:Cafe)
  // or at the top of Expenses, "dining:cafe" under an existing Dining. Typing a full path works too.
  import { iconify } from "$lib/icon";
  import Select from "svelte-select";

  export let value = "";
  export let options: string[] = [];
  export let suggestions: string[] = [];
  export let placeholder = "";
  export let near = ""; // the category a new one most likely sits next to (default: the top suggestion)

  type Item = { value: string; label: string; group: string; created?: boolean };

  const ROOTS = [
    "Expenses",
    "Income",
    "Assets:Transfers",
    "Assets:Investments",
    "Assets:Receivables",
    "Assets:Cash",
    "Liabilities:EMI"
  ];
  export let roots = ROOTS; // where a new name may go (an account picker: ["Assets", "Liabilities"])
  const underRoot = (a: string) => roots.some((r) => a === r || a.startsWith(r + ":"));
  const ancestors = (a: string) =>
    a.split(":").map((_p, i, parts) => parts.slice(0, i + 1).join(":"));

  function newOnes(typed: string, options: string[], near: string): string[] {
    const t = typed
      .trim()
      .replace(/\s*:\s*/g, ":")
      .replace(/^:+|:+$/g, "");
    if (t.length < 2 || options.some((o) => o.toLowerCase() === t.toLowerCase())) return [];
    if (underRoot(t)) return [t];
    const parts = t.split(":");
    const leaf = parts.pop();
    const head = parts.join(":").toLowerCase();
    const parents = new Set<string>();
    if (head) {
      for (const a of options.flatMap(ancestors))
        if (a.toLowerCase() === head || a.toLowerCase().endsWith(":" + head)) parents.add(a);
    } else {
      const p = near.split(":").slice(0, -1).join(":");
      if (p) parents.add(p);
      parents.add("Expenses");
    }
    const name = leaf.charAt(0).toUpperCase() + leaf.slice(1);
    return [...parents]
      .filter(underRoot)
      .map((p) => `${p}:${name}`)
      .filter((c) => !options.includes(c))
      .slice(0, 3);
  }

  const groupBy = (i: Item) => i.group;
  let filterText = "";
  $: created = newOnes(filterText, options, near || suggestions[0] || "").map((v) => ({
    value: v,
    label: v,
    group: "New",
    created: true
  }));
  $: items = [
    ...suggestions.map((s) => ({ value: s, label: s, group: "Suggested" })),
    ...options
      .filter((o) => !suggestions.includes(o))
      .map((o) => ({ value: o, label: o, group: "All" })),
    ...created
  ] as Item[];
  $: selected = value
    ? items.find((i) => i.value === value) || { value, label: value, group: "" }
    : null;

  // svelte-select matches the typed text against labels; "dining:cafe" must still show its new
  // Expenses:Food:Dining:Cafe, so a new item always passes.
  function itemFilter(label: string, text: string, item: Item) {
    return item.created || label.toLowerCase().includes(text.toLowerCase());
  }
</script>

<Select
  --list-z-index="30"
  --list-max-height="16rem"
  class="is-small custom-icon"
  {items}
  value={selected}
  {groupBy}
  {itemFilter}
  searchable
  clearable
  listAutoWidth={false}
  {placeholder}
  bind:filterText
  on:change={(e) => (value = e.detail.value)}
  on:clear={() => (value = "")}
>
  <div slot="selection" let:selection>{iconify(selection.label)}</div>
  <div slot="item" let:item>{item.created ? "Add: " : ""}{iconify(item.label)}</div>
</Select>
