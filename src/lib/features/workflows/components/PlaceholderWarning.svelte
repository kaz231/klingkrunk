<script lang="ts">
  import {
    findUnresolvedPlaceholders,
    type BlackboardTreeNode,
  } from "../blackboardContext.js";

  interface Props {
    value?: string;
    tree?: BlackboardTreeNode[];
    extraValidTokens?: readonly string[];
    testId?: string;
  }

  let {
    value = "",
    tree = [],
    extraValidTokens = [],
    testId = "unresolved-placeholder-warning",
  }: Props = $props();

  let unresolved = $derived(
    findUnresolvedPlaceholders(value, tree, extraValidTokens),
  );
</script>

{#if unresolved.length > 0}
  <p
    role="status"
    data-testid={testId}
    class="mt-ui-1-5 text-caption text-status-warning-text"
  >
    {unresolved.length === 1
      ? "Unresolved placeholder:"
      : "Unresolved placeholders:"}
    {#each unresolved as token, idx (token)}
      <code
        class="ml-ui-1 rounded-ui-sm bg-status-warning-subtle px-ui-1 py-0.5 font-ui-mono text-caption text-status-warning-text"
      >
        {token}
      </code>{#if idx < unresolved.length - 1}<span>,</span>{/if}
    {/each}
  </p>
{/if}
