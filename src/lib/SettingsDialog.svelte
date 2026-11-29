<script>
  import Dialog from "./Dialog.svelte";
  import ConnectorsSettingsTab from "./settings/ConnectorsSettingsTab.svelte";
  import LlmSettingsTab from "./settings/LlmSettingsTab.svelte";
  import NotificationsSettingsTab from "./settings/NotificationsSettingsTab.svelte";

  const SECTIONS = [
    { id: "connectors", label: "Connectors" },
    { id: "notifications", label: "Notifications" },
    { id: "llms", label: "LLMs" },
  ];

  let {
    open = false,
    initialSection = "connectors",
    connectorStatus = null,
    githubAccounts = [],
    slackAccounts = [],
    llmModels = [],
    llmDownload = null,
    onConnectorChange,
    onGithubAccountsChange,
    onSlackAccountsChange,
    onLlmChange,
    onClose,
  } = $props();

  let activeSection = $state("connectors");
  let isOpen = $derived(Boolean(open));

  $effect(() => {
    if (isOpen) {
      activeSection = initialSection || "connectors";
    }
  });
</script>

<Dialog
  {open}
  ariaLabelledby="settings-dialog-title"
  {onClose}
  class="max-w-3xl"
>
  {#snippet children({ close })}
    <div class="flex h-[520px] max-h-[80vh] w-full overflow-hidden">
      <aside
        class="flex w-52 shrink-0 flex-col border-r border-slate-800 bg-slate-950/50 p-3"
        aria-label="Settings navigation"
      >
        <h2
          id="settings-dialog-title"
          class="px-2.5 py-2 text-xs font-semibold tracking-wider text-slate-400 uppercase"
        >
          Settings
        </h2>
        <nav class="mt-1 space-y-1">
          {#each SECTIONS as section (section.id)}
            {@const isSelected = activeSection === section.id}
            <button
              type="button"
              onclick={() => (activeSection = section.id)}
              aria-current={isSelected ? "page" : undefined}
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {isSelected
                ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30'
                : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'}"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                class="h-4 w-4 shrink-0 {isSelected
                  ? 'text-sky-400'
                  : 'text-slate-400'}"
              >
                {#if section.id === "llms"}
                  <rect x="4" y="4" width="16" height="16" rx="2" />
                  <rect x="9" y="9" width="6" height="6" />
                  <path d="M15 2v2" />
                  <path d="M15 20v2" />
                  <path d="M2 15h2" />
                  <path d="M2 9h2" />
                  <path d="M20 15h2" />
                  <path d="M20 9h2" />
                  <path d="M9 2v2" />
                  <path d="M9 20v2" />
                {:else if section.id === "notifications"}
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                {:else}
                  <path d="M12 22v-5" />
                  <path d="M9 8V2" />
                  <path d="M15 8V2" />
                  <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
                {/if}
              </svg>
              <span>{section.label}</span>
            </button>
          {/each}
        </nav>
      </aside>

      <div class="flex min-w-0 flex-1 flex-col bg-slate-900">
        <header
          class="flex shrink-0 items-center justify-between border-b border-slate-800 px-6 py-4"
        >
          <h3 class="text-base font-semibold text-white">
            {SECTIONS.find((s) => s.id === activeSection)?.label ?? ""}
          </h3>
          <button
            type="button"
            onclick={close}
            aria-label="Close settings"
            title="Close"
            class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              class="h-4 w-4"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </header>

        <div class="flex-1 overflow-y-auto p-6">
          {#if activeSection === "connectors"}
            <ConnectorsSettingsTab
              {open}
              {connectorStatus}
              {githubAccounts}
              {slackAccounts}
              {onConnectorChange}
              {onGithubAccountsChange}
              {onSlackAccountsChange}
            />
          {:else if activeSection === "llms"}
            <LlmSettingsTab {open} {llmModels} {llmDownload} {onLlmChange} />
          {:else if activeSection === "notifications"}
            <NotificationsSettingsTab {open} />
          {/if}
        </div>
      </div>
    </div>
  {/snippet}
</Dialog>
