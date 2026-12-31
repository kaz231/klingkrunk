<script lang="ts">
  import type { UpdaterCapabilities } from "$lib/desktop/index.js";
  import type {
    ConnectorStatus,
    GithubAccountStatus,
    LlmDownloadProgressEvent,
    LlmModelInfo,
    SlackAccountStatus,
  } from "$lib/features/connectors";
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CloseIcon,
    Dialog,
  } from "$lib/ui";
  import AboutSettingsTab from "./AboutSettingsTab.svelte";
  import ConnectorsSettingsTab from "./ConnectorsSettingsTab.svelte";
  import LlmSettingsTab from "./LlmSettingsTab.svelte";
  import NotificationsSettingsTab from "./NotificationsSettingsTab.svelte";
  import OsSettingsTab from "./OsSettingsTab.svelte";
  import { SETTINGS_SECTION, type SettingsSection } from "../types.js";

  const SECTIONS: ReadonlyArray<{ id: SettingsSection; label: string }> = [
    { id: SETTINGS_SECTION.CONNECTORS, label: "Connectors" },
    { id: SETTINGS_SECTION.NOTIFICATIONS, label: "Notifications" },
    { id: SETTINGS_SECTION.LLMS, label: "LLMs" },
    { id: SETTINGS_SECTION.OS, label: "OS" },
    { id: SETTINGS_SECTION.ABOUT, label: "About" },
  ];

  interface Props {
    open?: boolean;
    initialSection?: SettingsSection;
    connectorStatus?: ConnectorStatus | null;
    githubAccounts?: GithubAccountStatus[];
    slackAccounts?: SlackAccountStatus[];
    llmModels?: LlmModelInfo[];
    llmDownload?: LlmDownloadProgressEvent | null;
    updater?: UpdaterCapabilities | undefined;
    onConnectorChange?: ((status: ConnectorStatus) => void) | undefined;
    onGithubAccountsChange?: (() => Promise<unknown> | void) | undefined;
    onSlackAccountsChange?: (() => Promise<unknown> | void) | undefined;
    onLlmChange?: (() => Promise<unknown> | void) | undefined;
    onClose?: (() => void) | undefined;
  }

  let {
    open = false,
    initialSection = SETTINGS_SECTION.CONNECTORS,
    connectorStatus = null,
    githubAccounts = [],
    slackAccounts = [],
    llmModels = [],
    llmDownload = null,
    updater = undefined,
    onConnectorChange = undefined,
    onGithubAccountsChange = undefined,
    onSlackAccountsChange = undefined,
    onLlmChange = undefined,
    onClose = undefined,
  }: Props = $props();

  let activeSection = $state<SettingsSection>(SETTINGS_SECTION.CONNECTORS);
  let isOpen = $derived(Boolean(open));

  $effect(() => {
    if (isOpen) {
      activeSection = initialSection || SETTINGS_SECTION.CONNECTORS;
    }
  });
</script>

<Dialog
  {open}
  ariaLabelledby="settings-dialog-title"
  showCloseButton={false}
  bodyClass="p-ui-0"
  {onClose}
  class="max-w-3xl"
>
  {#snippet children({ close })}
    <div class="flex h-130 max-h-dvh w-full overflow-hidden">
      <aside
        class="flex w-52 shrink-0 flex-col border-r border-border-subtle bg-surface-subtle p-ui-3"
        aria-label="Settings navigation"
      >
        <h2
          id="settings-dialog-title"
          class="px-ui-2-5 py-ui-2 text-ui-xs font-semibold tracking-wider text-text-muted uppercase"
        >
          Settings
        </h2>
        <nav class="mt-ui-1 space-y-ui-1">
          {#each SECTIONS as section (section.id)}
            {@const isSelected = activeSection === section.id}
            <button
              type="button"
              onclick={() => (activeSection = section.id)}
              aria-current={isSelected ? "page" : undefined}
              class="flex w-full cursor-pointer items-center gap-ui-2-5 rounded-ui-lg px-ui-2-5 py-ui-2 text-left text-ui-sm font-medium transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
                ? 'bg-accent-subtle text-text-strong ring-1 ring-accent-border'
                : 'text-text-secondary hover:bg-surface-elevated hover:text-text-strong'}"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                class="size-ui-4 shrink-0 {isSelected
                  ? 'text-accent-hover'
                  : 'text-text-muted'}"
              >
                {#if section.id === SETTINGS_SECTION.LLMS}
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
                {:else if section.id === SETTINGS_SECTION.NOTIFICATIONS}
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                {:else if section.id === SETTINGS_SECTION.OS}
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <path d="M8 21h8" />
                  <path d="M12 17v4" />
                {:else if section.id === SETTINGS_SECTION.ABOUT}
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 16v-4" />
                  <path d="M12 8h.01" />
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

      <div class="flex min-w-0 flex-1 flex-col bg-surface-base">
        <header
          class="flex shrink-0 items-center justify-between border-b border-border-subtle px-ui-6 py-ui-4"
        >
          <h3 class="text-ui-base font-semibold text-text-strong">
            {SECTIONS.find((s) => s.id === activeSection)?.label ?? ""}
          </h3>
          <Button
            variant={BUTTON_VARIANT.GHOST}
            size={BUTTON_SIZE.ICON}
            onclick={close}
            aria-label="Close settings"
            title="Close"
          >
            <CloseIcon size={16} />
          </Button>
        </header>

        <div class="flex-1 overflow-y-auto p-ui-6">
          {#if activeSection === SETTINGS_SECTION.CONNECTORS}
            <ConnectorsSettingsTab
              {open}
              {connectorStatus}
              {githubAccounts}
              {slackAccounts}
              {onConnectorChange}
              {onGithubAccountsChange}
              {onSlackAccountsChange}
            />
          {:else if activeSection === SETTINGS_SECTION.LLMS}
            <LlmSettingsTab {open} {llmModels} {llmDownload} {onLlmChange} />
          {:else if activeSection === SETTINGS_SECTION.NOTIFICATIONS}
            <NotificationsSettingsTab {open} />
          {:else if activeSection === SETTINGS_SECTION.OS}
            <OsSettingsTab {open} />
          {:else if activeSection === SETTINGS_SECTION.ABOUT}
            <AboutSettingsTab {open} {updater} />
          {/if}
        </div>
      </div>
    </div>
  {/snippet}
</Dialog>
