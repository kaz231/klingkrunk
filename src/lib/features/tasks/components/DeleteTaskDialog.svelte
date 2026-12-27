<script lang="ts">
  import { tick } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_VARIANT,
    Dialog,
  } from "$lib/ui";
  import { deleteTask } from "../api.js";
  import type { Task } from "../types.js";

  interface DeleteTaskDialogProps {
    open?: boolean;
    task?: Task | null;
    onDeleted?: (task: Task) => Promise<void> | void;
    onClose?: () => void;
  }

  let {
    open = false,
    task = null,
    onDeleted,
    onClose,
  }: DeleteTaskDialogProps = $props();

  let removeWorktree = $state(true);
  let forceWorktree = $state(false);
  let deleting = $state(false);
  let deleteError = $state("");

  $effect(() => {
    if (open) {
      removeWorktree = Boolean(task?.worktree_name);
      forceWorktree = false;
      deleting = false;
      deleteError = "";
    }
  });

  async function handleConfirm(close: () => void) {
    if (!task || deleting) return;
    deleting = true;
    deleteError = "";
    try {
      await deleteTask({
        id: task.id,
        removeWorktree,
        forceWorktree,
      });
      await onDeleted?.(task);
      deleting = false;
      await tick();
      close();
    } catch (err) {
      deleteError = String(err);
    } finally {
      deleting = false;
    }
  }
</script>

<Dialog
  {open}
  title="Delete task"
  preventClose={deleting}
  ariaLabelledby="delete-task-dialog-title"
  {onClose}
  class="max-w-md"
>
  <div class="space-y-ui-4">
    <p class="text-ui-sm text-text-secondary">
      Are you sure you want to delete task
      <span class="font-semibold text-text-strong">{task?.issue_key}</span>
      <span class="text-text-muted">({task?.issue_summary})</span>?
    </p>

    {#if task?.worktree_name}
      <label
        class="flex cursor-pointer items-start gap-ui-2-5 text-ui-xs text-text-secondary select-none"
      >
        <input
          type="checkbox"
          bind:checked={removeWorktree}
          disabled={deleting}
          class="mt-0.5 size-3.5 rounded-ui-sm border-border-default bg-surface-canvas text-status-danger focus:ring-2 focus:ring-focus-ring focus:ring-offset-0"
        />
        <span>
          Also remove git worktree
          <span class="font-ui-mono text-text-primary">
            {task.worktree_name}
          </span>
          from disk and delete its local branch
        </span>
      </label>
    {/if}

    {#if removeWorktree}
      {#if task?.worktree_path}
        <div
          class="rounded-ui-lg border border-border-subtle bg-surface-canvas/60 px-ui-3 py-ui-2 font-ui-mono text-ui-xs break-all text-text-muted"
        >
          {task.worktree_path}
        </div>
      {/if}

      <label
        class="flex cursor-pointer items-start gap-ui-2-5 pl-ui-6 text-ui-xs text-text-secondary select-none"
      >
        <input
          type="checkbox"
          bind:checked={forceWorktree}
          disabled={deleting}
          class="mt-0.5 size-3.5 rounded-ui-sm border-border-default bg-surface-canvas text-status-danger focus:ring-2 focus:ring-focus-ring focus:ring-offset-0"
        />
        <span>
          Force remove <span class="text-text-muted">
            (discard uncommitted changes and untracked files)
          </span>
        </span>
      </label>
    {/if}

    {#if deleteError}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        class="wrap-break-word"
      >
        {deleteError}
      </Alert>
    {/if}
  </div>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      onclick={close}
      disabled={deleting}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      onclick={() => handleConfirm(close)}
      disabled={deleting}
    >
      {deleting ? "Deleting..." : "Delete Task"}
    </Button>
  {/snippet}
</Dialog>
