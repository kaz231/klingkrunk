<script lang="ts">
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import {
    getAllowedEventsForNodeType,
    getWorkflowEventLabel,
    validateLoopIterationLimit,
  } from "../stepSchema.js";
  import {
    WORKFLOW_GRAPH_NODE_TYPE,
    WORKFLOW_NODE_EVENT,
    type WorkflowGraphEdgeDraft,
    type WorkflowGraphNodeDraft,
    type WorkflowLoopGroupDraft,
    type WorkflowNodeEvent,
  } from "../types.js";
  import { getEligibleLoopGroupCandidateKeys } from "../loopGroupEligibility.js";
  import { getGraphNodeDisplayTitle } from "../nodes/displayTitle.js";

  interface Props {
    group: WorkflowLoopGroupDraft;
    nodes?: readonly WorkflowGraphNodeDraft[];
    edges?: readonly WorkflowGraphEdgeDraft[];
    validationError?: string | null;
    onUpdateGroup?: (
      patch: Partial<
        Pick<
          WorkflowLoopGroupDraft,
          "label" | "iterationLimit" | "entryNodeKey"
        >
      >,
    ) => void;
    onToggleMember?: (nodeKey: string, included: boolean) => void;
    onAddEdge?: (
      sourceNodeKey: string,
      event: WorkflowNodeEvent,
      targetNodeKey: string,
    ) => void;
    onRemoveEdge?: (edgeLocalKey: number) => void;
    onRemoveGroup?: () => void;
  }

  let {
    group,
    nodes = [],
    edges = [],
    validationError = null,
    onUpdateGroup,
    onToggleMember,
    onAddEdge,
    onRemoveEdge,
    onRemoveGroup,
  }: Props = $props();

  let limitError = $derived(validateLoopIterationLimit(group.iterationLimit));
  let candidateNodes = $derived(
    nodes.filter(
      (n) =>
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
    ),
  );
  let memberNodes = $derived(
    candidateNodes.filter((n) => n.loopGroupKey === group.groupKey),
  );
  let memberKeySet = $derived(new Set(memberNodes.map((n) => n.nodeKey)));
  let eligibleCandidateKeys = $derived(
    getEligibleLoopGroupCandidateKeys({ nodes, edges }, group.groupKey),
  );
  let outsideTargets = $derived(
    nodes.filter(
      (n) =>
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
        !memberKeySet.has(n.nodeKey),
    ),
  );
  let nodeByKey = $derived(new Map(nodes.map((n) => [n.nodeKey, n])));

  let loopBackEdges = $derived(
    edges.filter(
      (e) =>
        memberKeySet.has(e.sourceNodeKey) &&
        e.targetNodeKey === group.entryNodeKey,
    ),
  );
  let exitEdges = $derived(
    edges.filter(
      (e) =>
        memberKeySet.has(e.sourceNodeKey) && !memberKeySet.has(e.targetNodeKey),
    ),
  );

  let loopBackSourceKey = $state("");
  let loopBackEvent = $state<WorkflowNodeEvent>(WORKFLOW_NODE_EVENT.COMPLETED);
  let exitSourceKey = $state("");
  let exitEvent = $state<WorkflowNodeEvent>(WORKFLOW_NODE_EVENT.COMPLETED);
  let exitTargetKey = $state("");

  $effect(() => {
    if (
      memberNodes.length > 0 &&
      !memberNodes.some((n) => n.nodeKey === loopBackSourceKey)
    ) {
      loopBackSourceKey =
        memberNodes[memberNodes.length - 1]?.nodeKey ?? memberNodes[0].nodeKey;
    }
    if (
      memberNodes.length > 0 &&
      !memberNodes.some((n) => n.nodeKey === exitSourceKey)
    ) {
      exitSourceKey = memberNodes[0].nodeKey;
    }
    if (
      outsideTargets.length > 0 &&
      !outsideTargets.some((n) => n.nodeKey === exitTargetKey)
    ) {
      const firstEnd = outsideTargets.find(
        (n) => n.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END,
      );
      exitTargetKey = firstEnd?.nodeKey ?? outsideTargets[0].nodeKey;
    }
  });

  let loopBackAllowedEvents = $derived.by(() => {
    const src = nodeByKey.get(loopBackSourceKey);
    return src ? getAllowedEventsForNodeType(src.nodeType) : [];
  });
  let exitAllowedEvents = $derived.by(() => {
    const src = nodeByKey.get(exitSourceKey);
    return src ? getAllowedEventsForNodeType(src.nodeType) : [];
  });

  $effect(() => {
    if (
      loopBackAllowedEvents.length > 0 &&
      !loopBackAllowedEvents.includes(loopBackEvent)
    ) {
      loopBackEvent = loopBackAllowedEvents[0];
    }
  });

  $effect(() => {
    if (
      exitAllowedEvents.length > 0 &&
      !exitAllowedEvents.includes(exitEvent)
    ) {
      exitEvent = exitAllowedEvents[0];
    }
  });
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.HIGHLIGHT} size={BADGE_SIZE.SM}>
      Bounded Loop Group
    </Badge>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      data-testid="loop-group-remove-button"
      onclick={() => onRemoveGroup?.()}
    >
      Remove Loop Group
    </Button>
  </div>

  {#if validationError}
    <Alert
      variant={ALERT_VARIANT.DANGER}
      size={ALERT_SIZE.SM}
      data-testid="loop-group-validation-error"
    >
      {validationError}
    </Alert>
  {/if}

  <div>
    <label
      for="loop-group-label-{group.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Loop Group Label
    </label>
    <input
      id="loop-group-label-{group.localKey}"
      data-testid="loop-group-label-input"
      type="text"
      value={group.label}
      oninput={(e) => onUpdateGroup?.({ label: e.currentTarget.value })}
      placeholder="e.g. Retry Tests"
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="loop-group-limit-{group.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Iteration Limit
    </label>
    <input
      id="loop-group-limit-{group.localKey}"
      data-testid="loop-group-limit-input"
      type="text"
      inputmode="numeric"
      value={group.iterationLimit}
      oninput={(e) =>
        onUpdateGroup?.({ iterationLimit: e.currentTarget.value })}
      aria-invalid={limitError ? "true" : undefined}
      class="mt-ui-1-5 w-full rounded-ui-lg border bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-sm text-text-primary focus:ring-1 focus:outline-none {limitError
        ? 'border-status-danger-border focus:border-status-danger-border focus:ring-status-danger-border'
        : 'border-border-default focus:border-accent-primary focus:ring-focus-ring'}"
    />
    {#if limitError}
      <p
        class="mt-ui-1 text-caption font-medium text-status-danger-text"
        data-testid="loop-group-limit-error"
      >
        {limitError}
      </p>
    {/if}
  </div>

  <div>
    <label
      for="loop-group-entry-{group.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Entry Node
    </label>
    <select
      id="loop-group-entry-{group.localKey}"
      data-testid="loop-group-entry-select"
      value={group.entryNodeKey}
      onchange={(e) => onUpdateGroup?.({ entryNodeKey: e.currentTarget.value })}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      {#if memberNodes.length === 0}
        <option value="">Select member nodes below first</option>
      {/if}
      {#each memberNodes as member (member.nodeKey)}
        <option value={member.nodeKey}>
          {getGraphNodeDisplayTitle(member)}
        </option>
      {/each}
    </select>
  </div>

  <div class="space-y-ui-2 border-t border-border-subtle pt-ui-3">
    <p class="text-ui-xs font-medium text-text-secondary">
      Member Nodes ({memberNodes.length})
    </p>
    <div
      class="space-y-ui-1 rounded-ui-lg border border-border-subtle bg-surface-canvas p-ui-2"
    >
      {#if candidateNodes.length === 0}
        <p class="px-ui-2 py-ui-1 text-caption text-text-muted">
          Add workflow steps before assigning loop members.
        </p>
      {:else}
        {#each candidateNodes as cand (cand.nodeKey)}
          {@const inThisGroup = cand.loopGroupKey === group.groupKey}
          {@const inOtherGroup = Boolean(cand.loopGroupKey) && !inThisGroup}
          {@const isEligible =
            inThisGroup ||
            (!inOtherGroup && eligibleCandidateKeys.has(cand.nodeKey))}
          <label
            class="flex items-center justify-between gap-ui-2 rounded-ui-md px-ui-2 py-ui-1 text-ui-xs {isEligible
              ? 'cursor-pointer hover:bg-surface-elevated/60'
              : 'cursor-not-allowed opacity-60'}"
          >
            <span class="flex min-w-0 items-center gap-ui-2">
              <input
                type="checkbox"
                checked={inThisGroup}
                disabled={!isEligible}
                data-testid="loop-group-member-{cand.nodeKey}"
                onchange={(e) =>
                  onToggleMember?.(cand.nodeKey, e.currentTarget.checked)}
                class="size-3.5 rounded-ui-sm border-border-strong bg-surface-base text-accent-primary focus:ring-focus-ring disabled:cursor-not-allowed"
              />
              <span class="truncate text-text-primary">
                {getGraphNodeDisplayTitle(cand)}
              </span>
            </span>
            {#if cand.nodeKey === group.entryNodeKey && inThisGroup}
              <Badge variant={BADGE_VARIANT.HIGHLIGHT} size={BADGE_SIZE.XS}>
                Entry
              </Badge>
            {:else if inOtherGroup}
              <span class="text-2xs text-text-subtle">In another loop</span>
            {:else if !isEligible}
              <span class="text-2xs text-text-subtle">Ineligible</span>
            {/if}
          </label>
        {/each}
      {/if}
    </div>
  </div>

  <div class="space-y-ui-2 border-t border-border-subtle pt-ui-3">
    <p class="text-ui-xs font-medium text-text-secondary">
      Loop-Back Edges ({loopBackEdges.length})
    </p>
    {#each loopBackEdges as edge (edge.localKey)}
      {@const srcNode = nodeByKey.get(edge.sourceNodeKey)}
      <div
        class="flex items-center justify-between gap-ui-2 rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-2-5 py-ui-1-5 text-ui-xs"
      >
        <span class="min-w-0 truncate">
          {srcNode ? getGraphNodeDisplayTitle(srcNode) : edge.sourceNodeKey}
          <span class="mx-ui-1 font-medium text-accent-secondary-text">
            --{getWorkflowEventLabel(edge.event)}→
          </span>
          Entry
        </span>
        <Button
          variant={BUTTON_VARIANT.GHOST}
          size={BUTTON_SIZE.SM}
          onclick={() => onRemoveEdge?.(edge.localKey)}
        >
          Remove
        </Button>
      </div>
    {/each}

    {#if memberNodes.length > 0 && group.entryNodeKey}
      <div
        class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-2-5"
      >
        <div class="grid grid-cols-2 gap-ui-2">
          <select
            aria-label="Loop-back source node"
            data-testid="loop-back-source-select"
            bind:value={loopBackSourceKey}
            class="rounded-ui-md border border-border-default bg-surface-canvas px-ui-2 py-ui-1 text-ui-xs text-text-primary"
          >
            {#each memberNodes as member (member.nodeKey)}
              <option value={member.nodeKey}>
                {getGraphNodeDisplayTitle(member)}
              </option>
            {/each}
          </select>
          <select
            aria-label="Loop-back event"
            data-testid="loop-back-event-select"
            bind:value={loopBackEvent}
            class="rounded-ui-md border border-border-default bg-surface-canvas px-ui-2 py-ui-1 text-ui-xs text-text-primary"
          >
            {#each loopBackAllowedEvents as ev (ev)}
              <option value={ev}>{getWorkflowEventLabel(ev)}</option>
            {/each}
          </select>
        </div>
        <Button
          variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
          size={BUTTON_SIZE.SM}
          class="w-full"
          data-testid="loop-group-add-loopback"
          disabled={!loopBackSourceKey || !group.entryNodeKey}
          onclick={() =>
            onAddEdge?.(loopBackSourceKey, loopBackEvent, group.entryNodeKey)}
        >
          + Wire Loop-Back Edge to Entry
        </Button>
      </div>
    {/if}
  </div>

  <div class="space-y-ui-2 border-t border-border-subtle pt-ui-3">
    <p class="text-ui-xs font-medium text-text-secondary">
      Exit Edges ({exitEdges.length})
    </p>
    {#each exitEdges as edge (edge.localKey)}
      {@const srcNode = nodeByKey.get(edge.sourceNodeKey)}
      {@const tgtNode = nodeByKey.get(edge.targetNodeKey)}
      <div
        class="flex items-center justify-between gap-ui-2 rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-2-5 py-ui-1-5 text-ui-xs"
      >
        <span class="min-w-0 truncate">
          {srcNode ? getGraphNodeDisplayTitle(srcNode) : edge.sourceNodeKey}
          <span class="mx-ui-1 font-medium text-accent-hover">
            --{getWorkflowEventLabel(edge.event)}→
          </span>
          {tgtNode ? getGraphNodeDisplayTitle(tgtNode) : edge.targetNodeKey}
        </span>
        <Button
          variant={BUTTON_VARIANT.GHOST}
          size={BUTTON_SIZE.SM}
          onclick={() => onRemoveEdge?.(edge.localKey)}
        >
          Remove
        </Button>
      </div>
    {/each}

    {#if memberNodes.length > 0 && outsideTargets.length > 0}
      <div
        class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-2-5"
      >
        <div class="grid grid-cols-3 gap-ui-1-5">
          <select
            aria-label="Exit source node"
            data-testid="loop-exit-source-select"
            bind:value={exitSourceKey}
            class="rounded-ui-md border border-border-default bg-surface-canvas px-ui-2 py-ui-1 text-ui-xs text-text-primary"
          >
            {#each memberNodes as member (member.nodeKey)}
              <option value={member.nodeKey}>
                {getGraphNodeDisplayTitle(member)}
              </option>
            {/each}
          </select>
          <select
            aria-label="Exit event"
            data-testid="loop-exit-event-select"
            bind:value={exitEvent}
            class="rounded-ui-md border border-border-default bg-surface-canvas px-ui-2 py-ui-1 text-ui-xs text-text-primary"
          >
            {#each exitAllowedEvents as ev (ev)}
              <option value={ev}>{getWorkflowEventLabel(ev)}</option>
            {/each}
          </select>
          <select
            aria-label="Exit target node"
            data-testid="loop-exit-target-select"
            bind:value={exitTargetKey}
            class="rounded-ui-md border border-border-default bg-surface-canvas px-ui-2 py-ui-1 text-ui-xs text-text-primary"
          >
            {#each outsideTargets as tgt (tgt.nodeKey)}
              <option value={tgt.nodeKey}>
                {getGraphNodeDisplayTitle(tgt)}
              </option>
            {/each}
          </select>
        </div>
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          class="w-full"
          data-testid="loop-group-add-exit"
          disabled={!exitSourceKey || !exitTargetKey}
          onclick={() => onAddEdge?.(exitSourceKey, exitEvent, exitTargetKey)}
        >
          + Wire Exit Edge
        </Button>
      </div>
    {/if}
  </div>
</div>
