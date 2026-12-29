<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import type { BlackboardTreeNode } from "../blackboardContext.js";
  import {
    getAllowedEventsForNodeType,
    getWorkflowEventLabel,
    supportsNodeEvent,
  } from "../stepSchema.js";
  import {
    getStepDefinition,
    isScriptStepType,
    summarizeWorkflowStep,
  } from "../steps/index.js";
  import {
    WORKFLOW_GRAPH_NODE_TYPE,
    type JsScriptStepDraft,
    type MakefileStepDraft,
    type ScriptStepDraft,
    type WorkflowGraphEdgeDraft,
    type WorkflowGraphNodeDraft,
    type WorkflowLoopGroupDraft,
    type WorkflowNodeEvent,
    type WorkflowProjectLike,
    type WorkflowStepAny,
    type WorkflowStepContext,
  } from "../types.js";
  import { isNodeEligibleForLoopGroup } from "../loopGroupEligibility.js";
  import { getGraphNodeDisplayTitle } from "../nodes/displayTitle.js";
  import type { StepPatch } from "../nodes/shared.js";
  import ScriptRetryLimitField from "./ScriptRetryLimitField.svelte";

  interface Props {
    node: WorkflowGraphNodeDraft;
    step: WorkflowStepAny;
    nodes?: readonly WorkflowGraphNodeDraft[];
    edges?: readonly WorkflowGraphEdgeDraft[];
    loopGroups?: readonly WorkflowLoopGroupDraft[];
    blackboardTree?: BlackboardTreeNode[];
    project?: WorkflowProjectLike;
    context?: WorkflowStepContext;
    onUpdate?: (patch: StepPatch) => void;
    onRemove?: () => void;
    onAssignLoopGroup?: (groupKey: string | null) => void;
    onCreateLoopGroup?: () => void;
    onSelectLoopGroup?: (groupKey: string) => void;
    onOpenAddBranch?: () => void;
    onUpdateEdge?: (
      edgeLocalKey: number,
      patch: Partial<Pick<WorkflowGraphEdgeDraft, "event" | "targetNodeKey">>,
    ) => void;
    onRemoveEdge?: (edgeLocalKey: number) => void;
  }

  let {
    node,
    step,
    nodes = [],
    edges = [],
    loopGroups = [],
    blackboardTree = [],
    project = null,
    context = {},
    onUpdate,
    onRemove,
    onAssignLoopGroup,
    onCreateLoopGroup,
    onSelectLoopGroup,
    onOpenAddBranch,
    onUpdateEdge,
    onRemoveEdge,
  }: Props = $props();

  let stepDef = $derived(getStepDefinition(step?.stepType));
  let summary = $derived(summarizeWorkflowStep(step, { project, context }));
  let StepFields = $derived(stepDef.FieldsComponent);
  let fieldProps = $derived(stepDef.getFieldProps?.(context, project) ?? {});

  let allowedEvents = $derived(getAllowedEventsForNodeType(node.nodeType));
  let outgoingEdges = $derived(
    edges.filter((e) => e.sourceNodeKey === node.nodeKey),
  );
  let targetOptions = $derived(
    nodes.filter((n) => n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START),
  );
  let eligibleLoopGroupKeys = $derived(
    new Set(
      loopGroups
        .filter((group) =>
          isNodeEligibleForLoopGroup(
            { nodes, edges, loopGroups },
            group.groupKey,
            node.nodeKey,
          ),
        )
        .map((group) => group.groupKey),
    ),
  );
</script>

<div class="space-y-ui-4">
  <div
    class="flex flex-wrap items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <div class="flex flex-wrap items-center gap-ui-2">
      <Badge variant={summary.badgeVariant} size={BADGE_SIZE.SM}>
        {summary.typeLabel}
      </Badge>
      {#if summary.warning}
        <Badge variant={BADGE_VARIANT.WARNING} size={BADGE_SIZE.XS}>
          {summary.warning}
        </Badge>
      {/if}
    </div>

    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      aria-label="Remove step"
      title="Remove node"
      onclick={() => onRemove?.()}
    >
      Remove
    </Button>
  </div>

  <div class="space-y-ui-3">
    {#key node.nodeKey}
      <StepFields
        {step}
        {blackboardTree}
        {...fieldProps}
        onUpdate={(patch: StepPatch) => onUpdate?.(patch)}
      />
    {/key}

    {#if isScriptStepType(step?.stepType)}
      <ScriptRetryLimitField
        step={step as ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft}
        {onUpdate}
      />
    {/if}
  </div>

  <div
    class="space-y-ui-2 border-t border-border-subtle pt-ui-3"
    data-testid="node-loop-group-section"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <label
        for="node-loop-group-{node.localKey}"
        class="text-ui-xs font-medium text-text-secondary"
      >
        Loop Group
      </label>
      {#if node.loopGroupKey}
        <Button
          variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
          size={BUTTON_SIZE.SM}
          data-testid="configure-node-loop-group"
          onclick={() =>
            node.loopGroupKey && onSelectLoopGroup?.(node.loopGroupKey)}
        >
          Configure Loop
        </Button>
      {:else}
        <Button
          variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
          size={BUTTON_SIZE.SM}
          data-testid="create-loop-group-from-node"
          onclick={() => onCreateLoopGroup?.()}
        >
          + Create Loop Group
        </Button>
      {/if}
    </div>

    <select
      id="node-loop-group-{node.localKey}"
      data-testid="node-loop-group-select"
      value={node.loopGroupKey ?? ""}
      onchange={(e) => onAssignLoopGroup?.(e.currentTarget.value || null)}
      class="w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      <option value="">None (outside loop group)</option>
      {#each loopGroups as group (group.groupKey)}
        {@const isCurrent = node.loopGroupKey === group.groupKey}
        {@const isEligible =
          isCurrent || eligibleLoopGroupKeys.has(group.groupKey)}
        <option value={group.groupKey} disabled={!isEligible}>
          {String(group.label ?? "").trim() || group.groupKey}{!isEligible
            ? " (ineligible)"
            : ""}
        </option>
      {/each}
    </select>
  </div>

  <div
    class="space-y-ui-2 border-t border-border-subtle pt-ui-3"
    data-testid="node-outgoing-edges-section"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <p class="text-ui-xs font-medium text-text-secondary">
        Outgoing Branches ({outgoingEdges.length})
      </p>
      <Button
        variant={BUTTON_VARIANT.SUBTLE}
        size={BUTTON_SIZE.SM}
        data-testid="node-add-outgoing-branch"
        onclick={() => onOpenAddBranch?.()}
      >
        + Add Branch
      </Button>
    </div>

    {#if outgoingEdges.length === 0}
      <p
        class="text-caption text-text-muted"
        data-testid="step-terminates-branch-note"
      >
        No outgoing edges. This step terminates its branch unless you add an
        outgoing branch.
      </p>
    {:else}
      <div class="space-y-ui-2">
        {#each outgoingEdges as edge (edge.localKey)}
          {@const eventValid = supportsNodeEvent(node.nodeType, edge.event)}
          <div
            class="space-y-ui-1-5 rounded-ui-lg border p-ui-2-5 {eventValid
              ? 'border-border-subtle bg-surface-canvas'
              : 'border-status-danger-border bg-status-danger-subtle'}"
          >
            <div class="grid grid-cols-2 gap-ui-2">
              <select
                aria-label="Edge event"
                data-testid="node-edge-event-{edge.localKey}"
                value={edge.event}
                onchange={(e) =>
                  onUpdateEdge?.(edge.localKey, {
                    event: e.currentTarget.value as WorkflowNodeEvent,
                  })}
                class="rounded-ui-md border border-border-default bg-surface-subtle px-ui-2 py-ui-1 text-ui-xs text-text-primary"
              >
                {#if !eventValid}
                  <option value={edge.event}>
                    {getWorkflowEventLabel(edge.event)} (invalid)
                  </option>
                {/if}
                {#each allowedEvents as ev (ev)}
                  <option value={ev}>{getWorkflowEventLabel(ev)}</option>
                {/each}
              </select>

              <select
                aria-label="Edge target"
                data-testid="node-edge-target-{edge.localKey}"
                value={edge.targetNodeKey}
                onchange={(e) =>
                  onUpdateEdge?.(edge.localKey, {
                    targetNodeKey: e.currentTarget.value,
                  })}
                class="rounded-ui-md border border-border-default bg-surface-subtle px-ui-2 py-ui-1 text-ui-xs text-text-primary"
              >
                {#each targetOptions as target (target.nodeKey)}
                  <option value={target.nodeKey}>
                    {getGraphNodeDisplayTitle(target)}
                  </option>
                {/each}
              </select>
            </div>
            <div class="flex justify-end">
              <Button
                variant={BUTTON_VARIANT.GHOST}
                size={BUTTON_SIZE.SM}
                onclick={() => onRemoveEdge?.(edge.localKey)}
              >
                Remove Edge
              </Button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
