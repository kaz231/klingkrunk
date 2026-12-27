<script lang="ts">
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CodeBracketIcon,
  } from "$lib/ui";
  import {
    appendBlackboardPlaceholder,
    type BlackboardTreeNode,
  } from "../blackboardContext.js";
  import BlackboardContextDialog from "./BlackboardContextDialog.svelte";

  interface Props {
    tree?: BlackboardTreeNode[];
    projectId?: number | null;
    value?: string;
    ariaLabel?: string;
    testId?: string;
    onAppend?: ((nextValue: string) => void) | undefined;
  }

  let {
    tree = [],
    projectId = null,
    value = "",
    ariaLabel = "Add context",
    testId = "add-context-button",
    onAppend = undefined,
  }: Props = $props();

  let dialogOpen = $state(false);

  function handleAdd(path: string) {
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
