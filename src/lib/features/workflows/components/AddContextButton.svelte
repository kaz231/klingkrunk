<script>
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CodeBracketIcon,
  } from "$lib/ui";
  import { appendBlackboardPlaceholder } from "../blackboardContext.js";
  import BlackboardContextDialog from "./BlackboardContextDialog.svelte";

  /** @typedef {import("../blackboardContext.js").BlackboardTreeNode} BlackboardTreeNode */

  let {
    tree = /** @type {BlackboardTreeNode[]} */ ([]),
    projectId = /** @type {number | null} */ (null),
    value = "",
    ariaLabel = "Add context",
    testId = "add-context-button",
    onAppend = undefined,
  } = $props();

  let dialogOpen = $state(false);

  function handleAdd(path) {
    const nextValue = appendBlackboardPlaceholder(value, path);
    onAppend?.(nextValue);
  }
</script>

<Button
  variant={BUTTON_VARIANT.GHOST}
  size={BUTTON_SIZE.ICON}
  aria-label={ariaLabel}
  title={ariaLabel}
  data-testid={testId}
  onclick={() => (dialogOpen = true)}
>
  <CodeBracketIcon class="size-4" />
</Button>

{#if dialogOpen}
  <BlackboardContextDialog
    open={dialogOpen}
    {tree}
    {projectId}
    onAdd={handleAdd}
    onClose={() => (dialogOpen = false)}
  />
{/if}
