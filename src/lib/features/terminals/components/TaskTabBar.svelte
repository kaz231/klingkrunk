<script lang="ts">
  import { ACTION_MENU_ALIGN, ActionMenu, PlusCircleIcon } from "$lib/ui";
  import type { ActionMenuEntry } from "$lib/ui/patterns/actionMenu.js";
  import {
    DEFAULT_TAB_ID,
    PROJECT_TAB_KIND,
    type ExtraTabItem,
    type TabBarItem,
  } from "../types.js";

  interface Props {
    tabs?: TabBarItem[];
    extraTabs?: ExtraTabItem[];
    activeTabId?: string | null;
    overviewTabId?: string;
    canOpenTerminal?: boolean;
    newTabMenuItems?: ActionMenuEntry[] | null;
    newTabMenuLabel?: string;
    newTabTriggerTestId?: string;
    newTabMenuTestId?: string;
    ariaLabel?: string;
    onSelectTab?: ((tabId: string) => void) | undefined;
    onCloseTab?: ((tabId: string) => void) | undefined;
    onNewTerminal?: (() => void) | undefined;
  }

  let {
    tabs = [],
    extraTabs = [],
    activeTabId = DEFAULT_TAB_ID,
    overviewTabId = DEFAULT_TAB_ID,
    canOpenTerminal = false,
    newTabMenuItems = null,
    newTabMenuLabel = "New tab",
    newTabTriggerTestId = "project-new-tab-trigger",
    newTabMenuTestId = "project-new-tab-menu",
    ariaLabel = "Task tabs",
    onSelectTab = undefined,
    onCloseTab = undefined,
    onNewTerminal = undefined,
  }: Props = $props();
</script>

<div
  class="flex shrink-0 items-center gap-ui-1 overflow-x-auto border-b border-border-subtle bg-surface-subtle px-ui-4 pt-ui-2"
  role="tablist"
  aria-label={ariaLabel}
>
  <div
    class="flex items-center rounded-t-ui-lg border border-b-0 px-ui-3 py-ui-1-5 text-ui-xs font-medium transition {activeTabId ===
    overviewTabId
      ? 'border-border-subtle bg-surface-canvas text-text-strong'
      : 'border-transparent text-text-muted hover:bg-surface-elevated hover:text-text-primary'}"
  >
    <button
      type="button"
      role="tab"
      aria-selected={activeTabId === overviewTabId}
      onclick={() => onSelectTab?.(overviewTabId)}
      class="flex cursor-pointer items-center gap-ui-1-5 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    >
      <span>Overview</span>
    </button>
  </div>

  {#each extraTabs as extraTab (extraTab.id)}
    {@const isActive = extraTab.id === activeTabId}
    <div
      class="flex items-center rounded-t-ui-lg border border-b-0 px-ui-3 py-ui-1-5 text-ui-xs font-medium transition {isActive
        ? 'border-border-subtle bg-surface-canvas text-text-strong'
        : 'border-transparent text-text-muted hover:bg-surface-elevated hover:text-text-primary'}"
    >
      <button
        type="button"
        role="tab"
        aria-selected={isActive}
        onclick={() => onSelectTab?.(extraTab.id)}
        class="flex cursor-pointer items-center gap-ui-1-5 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
      >
        <span>{extraTab.label}</span>
      </button>
    </div>
  {/each}

  {#each tabs as tab (tab.id)}
    {@const isActive = tab.id === activeTabId}
    <div
      class="group flex items-center gap-ui-2 rounded-t-ui-lg border border-b-0 px-ui-3 py-ui-1-5 text-ui-xs font-medium transition {isActive
        ? 'border-border-subtle bg-surface-canvas text-text-strong'
        : 'border-transparent text-text-muted hover:bg-surface-elevated hover:text-text-primary'}"
    >
      <button
        type="button"
        role="tab"
        aria-selected={isActive}
        onclick={() => onSelectTab?.(tab.id)}
        class="flex cursor-pointer items-center gap-ui-1-5 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
      >
        {#if tab.kind === PROJECT_TAB_KIND.ISSUE_SPEC}
          {@const isGenerating = Boolean(tab.generating)}
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            data-testid="issue-spec-tab-icon"
            data-generating={isGenerating ? "true" : "false"}
            class="size-ui-3-5 shrink-0 text-accent-secondary-hover {isGenerating
              ? 'animate-pulse'
              : ''}"
            aria-hidden="true"
          >
            <circle cx="8" cy="8" r="5.5" />
            <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
          </svg>
        {:else if tab.kind === PROJECT_TAB_KIND.NEW_ISSUE_SPEC}
          <PlusCircleIcon
            data-testid="new-issue-spec-tab-icon"
            class="size-ui-3-5 shrink-0 text-accent-secondary-hover"
          />
        {:else}
          <span
            class="font-ui-mono text-caption text-accent-hover"
            aria-hidden="true"
          >
            &gt;_
          </span>
        {/if}
        <span>{tab.title}</span>
      </button>
      <button
        type="button"
        onclick={() => onCloseTab?.(tab.id)}
        aria-label="Close {tab.title} tab"
        title="Close tab"
        class="flex size-ui-4 cursor-pointer items-center justify-center rounded-ui-sm text-text-subtle transition hover:bg-surface-elevated hover:text-text-primary focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
      >
        <span aria-hidden="true">&times;</span>
      </button>
    </div>
  {/each}

  {#if Array.isArray(newTabMenuItems)}
    <ActionMenu
      items={newTabMenuItems}
      label={newTabMenuLabel}
      triggerTitle={newTabMenuLabel}
      align={ACTION_MENU_ALIGN.LEFT}
      floating={true}
      triggerTestId={newTabTriggerTestId}
      menuTestId={newTabMenuTestId}
      triggerClass="text-ui-sm"
      class="mb-ui-1 ml-ui-1"
    >
      {#snippet triggerContent()}
        <span aria-hidden="true">+</span>
      {/snippet}
    </ActionMenu>
  {:else if canOpenTerminal}
    <button
      type="button"
      onclick={() => onNewTerminal?.()}
      aria-label="New terminal tab"
      title="New Terminal (zsh)"
      class="mb-ui-1 ml-ui-1 flex size-ui-6 cursor-pointer items-center justify-center rounded-ui-md text-ui-sm text-text-muted transition hover:bg-surface-elevated hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    >
      <span aria-hidden="true">+</span>
    </button>
  {/if}
</div>
