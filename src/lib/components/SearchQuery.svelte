<script lang="ts">
  import { createEditor } from "$lib/search_query_editor";
  import type { EditorView } from "codemirror";

  let editorDom: HTMLElement;
  export let autocomplete: Record<string, string[]>;
  export let initial = ""; // e.g. from the page URL: ?q=status = pending
  let editor: EditorView;

  $: if (autocomplete && editorDom) {
    if (editor) {
      editor.destroy();
    }

    editor = createEditor(initial, editorDom, autocomplete);
  }
</script>

<div class="search-query-editor" bind:this={editorDom} />
