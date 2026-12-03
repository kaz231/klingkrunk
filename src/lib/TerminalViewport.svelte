<script>
  import Terminal from "./Terminal.svelte";
  import { DEFAULT_TAB_ID } from "./stores/terminalsStore.svelte.js";
  import { getTerminalsContext } from "./terminals.js";

  let { activeTaskId = null, activeProjectId = null } = $props();

  const terminalsStore = getTerminalsContext();

  let taskTabs = $derived(
    terminalsStore ? terminalsStore.getTaskTabs(activeTaskId) : [],
  );
  let activeTaskTabId = $derived(
    terminalsStore ? terminalsStore.getActiveTabId(activeTaskId) : null,
  );
  let projectTabs = $derived(
    terminalsStore ? terminalsStore.getProjectTabs(activeProjectId) : [],
  );
  let activeProjectTabId = $derived(
    terminalsStore
      ? terminalsStore.getProjectActiveTabId(activeProjectId)
      : null,
  );
  let showingTaskTerminal = $derived(
    activeTaskId !== null &&
      taskTabs.length > 0 &&
      activeTaskTabId !== DEFAULT_TAB_ID,
  );
  let showingProjectTerminal = $derived(
    activeProjectId !== null &&
      projectTabs.length > 0 &&
      activeProjectTabId !== DEFAULT_TAB_ID,
  );
</script>

<div
  class="relative min-h-0 flex-1"
  class:hidden={!showingTaskTerminal && !showingProjectTerminal}
>
  {#if terminalsStore}
    {#each terminalsStore.tabs as tab (tab.id)}
      {@const isActive =
        (showingTaskTerminal &&
          tab.taskId === activeTaskId &&
          tab.id === activeTaskTabId) ||
        (showingProjectTerminal &&
          tab.projectId === activeProjectId &&
          tab.id === activeProjectTabId)}
      <div
        class="size-full"
        class:hidden={!isActive}
        role="tabpanel"
        data-testid="terminal-panel"
        data-active={isActive ? "true" : "false"}
      >
        <Terminal
          id={tab.id}
          cwd={tab.cwd}
          active={isActive}
          attach={Boolean(tab.attach)}
          initialCommand={tab.initialCommand ?? null}
        />
      </div>
    {/each}
  {/if}
</div>
