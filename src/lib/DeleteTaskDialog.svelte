<script>
  import { tick } from "svelte";
  import { deleteTask } from "./api/tasks.js";
  import Dialog from "./Dialog.svelte";

  let { open = false, task = null, onDeleted, onClose } = $props();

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

  async function handleConfirm(close) {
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
  preventClose={deleting}
  ariaLabelledby="delete-task-dialog-title"
  {onClose}
  class="max-w-md"
>
  {#snippet children({ close })}
    <div class="flex flex-col overflow-hidden">
      <header
        class="flex items-center justify-between border-b border-slate-800 px-6 py-4"
      >
        <h2
          id="delete-task-dialog-title"
          class="text-base font-semibold text-white"
        >
          Delete task
        </h2>
        <button
          type="button"
          onclick={close}
          disabled={deleting}
          aria-label="Close dialog"
          title="Close"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span aria-hidden="true">&times;</span>
        </button>
      </header>

      <div class="space-y-4 px-6 py-5">
        <p class="text-sm text-slate-300">
          Are you sure you want to delete task
          <span class="font-semibold text-white">{task?.issue_key}</span>
          <span class="text-slate-400">({task?.issue_summary})</span>?
        </p>

        {#if task?.worktree_name}
          <label
            class="flex cursor-pointer items-start gap-2.5 text-xs text-slate-300 select-none"
          >
            <input
              type="checkbox"
              bind:checked={removeWorktree}
              disabled={deleting}
              class="mt-0.5 h-3.5 w-3.5 rounded border-slate-700 bg-slate-950 text-rose-500 focus:ring-2 focus:ring-rose-500 focus:ring-offset-0"
            />
            <span>
              Also remove git worktree
              <span class="font-mono text-slate-200">{task.worktree_name}</span>
              from disk and delete its local branch
            </span>
          </label>
        {/if}

        {#if removeWorktree}
          {#if task?.worktree_path}
            <div
              class="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 font-mono text-xs break-all text-slate-400"
            >
              {task.worktree_path}
            </div>
          {/if}

          <label
            class="flex cursor-pointer items-start gap-2.5 pl-6 text-xs text-slate-300 select-none"
          >
            <input
              type="checkbox"
              bind:checked={forceWorktree}
              disabled={deleting}
              class="mt-0.5 h-3.5 w-3.5 rounded border-slate-700 bg-slate-950 text-rose-500 focus:ring-2 focus:ring-rose-500 focus:ring-offset-0"
            />
            <span>
              Force remove <span class="text-slate-400">
                (discard uncommitted changes and untracked files)
              </span>
            </span>
          </label>
        {/if}

        {#if deleteError}
          <div
            class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
          >
            {deleteError}
          </div>
        {/if}
      </div>

      <footer
        class="flex items-center justify-end gap-2.5 border-t border-slate-800 bg-slate-950/40 px-6 py-4"
      >
        <button
          type="button"
          onclick={close}
          disabled={deleting}
          class="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onclick={() => handleConfirm(close)}
          disabled={deleting}
          class="cursor-pointer rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-400 focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          {deleting ? "Deleting..." : "Delete Task"}
        </button>
      </footer>
    </div>
  {/snippet}
</Dialog>
