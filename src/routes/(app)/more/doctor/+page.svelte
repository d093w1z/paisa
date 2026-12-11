<script lang="ts">
  import { onMount } from "svelte";
  import * as toast from "bulma-toast";
  import COLORS from "$lib/colors";
  import { ajax, type Issue } from "$lib/utils";
  import { renderIssues } from "$lib/doctor";

  let issues: Issue[] = [];
  let ignored = 0;
  async function load() {
    ({ issues, ignored } = await ajax("/api/diagnosis"));
    renderIssues(issues, ignore);
  }

  // Saved in the config (doctor_ignore), where Config → Doctor Ignore can undo it
  async function ignore(issue: string, account: string) {
    const { config } = await ajax("/api/config");
    config.doctor_ignore = [...(config.doctor_ignore || []), { issue, account }];
    const { success, error } = await ajax("/api/config", {
      method: "POST",
      body: JSON.stringify(config)
    });
    toast.toast({
      message: success ? `${issue} hidden for ${account}` : `Failed to save config: ${error}`,
      type: success ? "is-success" : "is-danger",
      duration: success ? 3000 : 10000
    });
    if (success) await load();
  }

  onMount(load);
</script>

<section class="section tab-doctor">
  <div class="container is-fluid">
    <div class="columns">
      <div class="column is-12 has-text-centered">
        <div>
          <b
            class="p-1 has-text-white"
            style="background-color: {issues.length > 0 ? COLORS.lossText : COLORS.gainText}"
            >{issues.length}</b
          >
          potential issue(s) found.
          {#if ignored}
            <span class="has-text-grey"
              >{ignored} hidden as fine (<a href="/more/config">Config → Doctor Ignore</a>)</span
            >
          {/if}
        </div>
      </div>
    </div>
    <div class="columns is-flex-wrap-wrap" id="d3-diagnosis" />
  </div>
</section>
