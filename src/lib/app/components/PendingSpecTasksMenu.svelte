<script lang="ts">
  import {
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    IssueSpecIcon,
  } from "$lib/ui";
  import type { BadgeVariant } from "$lib/ui/components/Badge.svelte";
  import {
    PENDING_SPEC_TASK_STATUS,
    type PendingSpecTaskItem,
    type PendingSpecTaskStatus,
  } from "$lib/features/issue-specs";

  const STATUS_BADGE_VARIANT: Readonly<
    Record<PendingSpecTaskStatus, BadgeVariant>
  > = Object.freeze({
    [PENDING_SPEC_TASK_STATUS.DESCRIBING]: BADGE_VARIANT.NEUTRAL,
    [PENDING_SPEC_TASK_STATUS.GENERATING]: BADGE_VARIANT.ACCENT,
    [PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL]: BADGE_VARIANT.WARNING,
    [PENDING_SPEC_TASK_STATUS.REGENERATING]: BADGE_VARIANT.HIGHLIGHT,
  });

  interface Props {
    pendingSpecTasks?: readonly PendingSpecTaskItem[];
    onOpen?: () => void;
    onSelectPendingSpecTask?: (task: PendingSpecTaskItem) => void;
  }

  let {
    pendingSpecTasks = [],
    onOpen,
    onSelectPendingSpecTask,
  }: Props = $props();

  const baseId = $props.id();
  const menuId = `titlebar-pending-spec-tasks-menu-${baseId}`;

  let menuOpen = $state(false);
  let containerEl = $state<HTMLElement | null>(null);
  let triggerEl = $state<HTMLElement | null>(null);

  $effect(() => {
    if (!menuOpen) return;

    function handleOutsidePointerDown(event: PointerEvent): void {
      if (event.target instanceof Node && containerEl?.contains(event.target)) {
        return;
      }
      menuOpen = false;
    }

    function handleWindowKeydown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        menuOpen = false;
        const triggerButton = triggerEl?.querySelector("button");
        if (triggerButton instanceof HTMLElement) {
          triggerButton.focus();
        }
      }
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    window.addEventListener("keydown", handleWindowKeydown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
      window.removeEventListener("keydown", handleWindowKeydown);
    };
  });

  function getStatusBadgeVariant(
    status: PendingSpecTaskStatus | string,
  ): BadgeVariant {
    return (
      STATUS_BADGE_VARIANT[status as PendingSpecTaskStatus] ??
      BADGE_VARIANT.NEUTRAL
    );
  }

  function toggleMenu(): void {
    const nextOpen = !menuOpen;
    if (nextOpen) {
      onOpen?.();
    }
    menuOpen = nextOpen;
  }

  function handleSelectTask(task: PendingSpecTaskItem): void {
    if (!task) return;
    menuOpen = false;
    onSelectPendingSpecTask?.(task);
  }

  function handleFocusOut(event: FocusEvent): void {
    if (
      event.relatedTarget instanceof Node &&
      containerEl?.contains(event.relatedTarget)
    ) {
      return;
    }
    menuOpen = false;
  }
</script>

<div
  bind:this={containerEl}
  data-tauri-drag-region="false"
  onfocusout={handleFocusOut}
  class="relative flex items-center"
>
  <span bind:this={triggerEl} class="inline-flex">
    <Button
      variant={BUTTON_VARIANT.GHOST}
      size={BUTTON_SIZE.ICON}
      aria-label="Pending spec tasks"
      title="Pending spec tasks"
      aria-haspopup="menu"
      aria-expanded={menuOpen ? "true" : "false"}
      aria-controls={menuOpen ? menuId : undefined}
      data-testid="pending-spec-tasks-trigger"
      onclick={toggleMenu}
      class="relative {menuOpen ? 'bg-surface-elevated text-text-strong' : ''}"
    >
      <IssueSpecIcon class="size-4" />
      {#if pendingSpecTasks.length > 0}
        <span
          aria-hidden="true"
          data-testid="pending-spec-tasks-count"
          class="pointer-events-none absolute -top-1 -right-1 flex h-ui-4 min-w-ui-4 items-center justify-center rounded-ui-full bg-accent-primary px-ui-1 text-2xs font-semibold text-text-inverse"
        >
          {pendingSpecTasks.length}
        </span>
      {/if}
    </Button>
  </span>

  {#if menuOpen}
    <div
      id={menuId}
      role="menu"
      aria-label="Pending spec tasks"
      data-testid="pending-spec-tasks-menu"
      class="absolute top-full right-0 z-50 mt-ui-1-5 w-80 overflow-hidden rounded-ui-lg border border-border-default bg-surface-base py-ui-1 text-text-primary shadow-xl shadow-surface-canvas/70"
    >
      <div
        class="flex items-center justify-between border-b border-border-subtle px-ui-3 py-ui-1-5"
      >
        <span class="text-caption font-semibold text-text-secondary">
          Pending spec tasks
        </span>
        <span class="text-caption text-text-subtle">
          {pendingSpecTasks.length}
        </span>
      </div>

      {#if pendingSpecTasks.length === 0}
        <p
          data-testid="pending-spec-tasks-empty"
          class="p-ui-4 text-center text-ui-xs text-text-muted"
        >
          No pending spec tasks
        </p>
      {:else}
        <div class="max-h-64 overflow-y-auto">
          {#each pendingSpecTasks as task (task.tabId)}
            <button
              type="button"
              role="menuitem"
              data-testid="pending-spec-task-item"
              data-tab-id={task.tabId}
              data-project-id={task.projectId}
              data-status={task.status}
              onclick={() => handleSelectTask(task)}
              class="flex w-full cursor-pointer items-center justify-between gap-ui-3 px-ui-3 py-ui-2 text-left transition hover:bg-surface-elevated focus-visible:bg-surface-elevated focus-visible:outline-none"
            >
              <div class="min-w-0 flex-1">
                <div class="truncate text-ui-xs font-medium text-text-strong">
                  {task.specTitle}
                </div>
                <div class="truncate text-caption text-text-subtle">
                  {task.projectName}
                </div>
              </div>
              <Badge
                variant={getStatusBadgeVariant(task.status)}
                size={BADGE_SIZE.XS}
                data-testid="pending-spec-task-status"
                class="shrink-0"
              >
                {task.statusLabel}
              </Badge>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</div>
