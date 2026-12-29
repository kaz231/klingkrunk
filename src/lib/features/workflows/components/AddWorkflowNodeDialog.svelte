<script lang="ts">
  import {
    GRAPH_ADD_BRANCH_MODE,
    GRAPH_ADD_OPTION_KIND,
    type GraphAddBranchMode,
    type GraphAddOptionsResult,
    type GraphApplyAddOptionParams,
    type GraphResolvedAddTrigger,
  } from "$lib/shared/graph";
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
    Dialog,
  } from "$lib/ui";
  import goIconUrl from "../../../../assets/go.svg";
  import javascriptIconUrl from "../../../../assets/javascript.svg";
  import {
    parseNodeCanvasId,
    WORKFLOW_EDGE_TYPE,
    WORKFLOW_NODE_TYPE,
  } from "../nodes/index.js";
  import { getWorkflowEventLabel } from "../stepSchema.js";
  import { getStepDefinition } from "../steps/index.js";
  import {
    WORKFLOW_NODE_EVENT,
    type WorkflowGraphEdgeDraft,
    type WorkflowGraphNodeDraft,
    type WorkflowNodeEvent,
  } from "../types.js";
  import type { WorkflowGraphNodeRecord } from "../workflowGraphService.js";

  export type ConfirmAddWorkflowNodePayload = GraphApplyAddOptionParams<
    WorkflowGraphNodeRecord,
    WorkflowGraphEdgeDraft
  >;

  interface Props {
    open?: boolean;
    optionsData?: GraphAddOptionsResult | null;
    onClose?: () => void;
    onConfirm?: (payload: ConfirmAddWorkflowNodePayload) => void;
  }

  let {
    open = false,
    optionsData = null,
    onClose,
    onConfirm,
  }: Props = $props();

  let selectedTriggerId = $state<string>(WORKFLOW_NODE_EVENT.COMPLETED);
  let selectedId = $state<string | null>(null);
  let branchMode = $state<GraphAddBranchMode>(GRAPH_ADD_BRANCH_MODE.PARALLEL);
  let endLabel = $state("");

  let allowedTriggers = $derived(optionsData?.allowedTriggers ?? []);
  let selectedTrigger = $derived(
    allowedTriggers.find((t) => t.id === selectedTriggerId) ??
      allowedTriggers[0] ??
      null,
  );
  let creatableOptions = $derived(optionsData?.creatableNodeOptions ?? []);
  let endOption = $derived(
    creatableOptions.find((opt) => opt.nodeType === WORKFLOW_NODE_TYPE.END) ??
      null,
  );
  let stepOptions = $derived(
    creatableOptions
      .filter((opt) => opt.nodeType === WORKFLOW_NODE_TYPE.STEP)
      .map((opt) => {
        const draft = opt.defaultData as WorkflowGraphNodeDraft | undefined;
        const stepDef = getStepDefinition(draft?.nodeType);
        return {
          ...opt,
          badgeVariant: stepDef.badgeVariant,
          isJs: Boolean(stepDef.isJs),
          isGo: Boolean(stepDef.isGo),
        };
      }),
  );
  let existingTargetOptions = $derived(
    (optionsData?.existingTargetOptions ?? []).map((opt) => ({
      ...opt,
      optionId: `existing:${parseNodeCanvasId(opt.nodeId)}`,
      isEnd: opt.nodeType === WORKFLOW_NODE_TYPE.END,
    })),
  );

  let selectedStepOption = $derived(
    stepOptions.find((opt) => opt.id === selectedId) ?? null,
  );
  let selectedExistingOption = $derived(
    existingTargetOptions.find((opt) => opt.optionId === selectedId) ?? null,
  );
  let isEndSelected = $derived(
    Boolean(endOption && selectedId === endOption.id),
  );
  let canConfirm = $derived(
    Boolean(
      optionsData?.sourceNodeId &&
      selectedTrigger &&
      (selectedStepOption || isEndSelected || selectedExistingOption),
    ),
  );
  let showBranchMode = $derived(
    Boolean(
      selectedStepOption &&
      selectedTrigger &&
      selectedTrigger.existingEdgeCount > 0,
    ),
  );

  function hasSingleEndTarget(
    trigger: GraphResolvedAddTrigger | null,
  ): boolean {
    if (!trigger || trigger.existingEdgeCount !== 1) return false;
    return existingTargetOptions.some(
      (target) =>
        target.isEnd && target.connectedTriggerIds.includes(trigger.id),
    );
  }

  $effect(() => {
    if (!open) {
      selectedId = null;
      endLabel = "";
      return;
    }
    const initialTriggerId =
      optionsData?.defaultTriggerId ??
      allowedTriggers[0]?.id ??
      WORKFLOW_NODE_EVENT.COMPLETED;
    selectedTriggerId = initialTriggerId;
    const triggerInfo =
      allowedTriggers.find((t) => t.id === initialTriggerId) ?? null;
    branchMode = hasSingleEndTarget(triggerInfo)
      ? GRAPH_ADD_BRANCH_MODE.INSERT
      : GRAPH_ADD_BRANCH_MODE.PARALLEL;
  });

  function selectTrigger(triggerId: string) {
    selectedTriggerId = triggerId;
    const triggerInfo = allowedTriggers.find((t) => t.id === triggerId) ?? null;
    branchMode = hasSingleEndTarget(triggerInfo)
      ? GRAPH_ADD_BRANCH_MODE.INSERT
      : GRAPH_ADD_BRANCH_MODE.PARALLEL;
    if (
      selectedExistingOption &&
      selectedExistingOption.connectedTriggerIds.includes(triggerId)
    ) {
      selectedId = null;
    }
  }

  function buildPayload(): ConfirmAddWorkflowNodePayload | null {
    if (!optionsData?.sourceNodeId || !selectedTrigger) return null;
    const edgeType = selectedTrigger.edgeType || WORKFLOW_EDGE_TYPE.EVENT;
    const edgeData = (selectedTrigger.edgeData ?? {
      event: selectedTrigger.id as WorkflowNodeEvent,
    }) as WorkflowGraphEdgeDraft;

    if (isEndSelected && endOption) {
      const baseEnd = endOption.defaultData as WorkflowGraphNodeDraft;
      return {
        kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
        sourceNodeId: optionsData.sourceNodeId,
        edgeType,
        edgeData,
        nodeType: endOption.nodeType,
        nodeData: {
          ...baseEnd,
          label: endLabel.trim(),
        },
        parentId: null,
      };
    }

    if (selectedStepOption) {
      return {
        kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
        sourceNodeId: optionsData.sourceNodeId,
        edgeType,
        edgeData,
        nodeType: selectedStepOption.nodeType,
        nodeData: selectedStepOption.defaultData as WorkflowGraphNodeDraft,
        branchMode,
      };
    }

    if (selectedExistingOption) {
      return {
        kind: GRAPH_ADD_OPTION_KIND.EXISTING_NODE,
        sourceNodeId: optionsData.sourceNodeId,
        edgeType,
        edgeData,
        targetNodeId: selectedExistingOption.nodeId,
      };
    }

    return null;
  }

  function confirmSelected() {
    const payload = buildPayload();
    if (!payload) return;
    onConfirm?.(payload);
  }
</script>

<Dialog
  {open}
  title={optionsData?.sourceTitle
    ? `Add Branch from ${optionsData.sourceTitle}`
    : "Add Branch or Node"}
  class="max-w-lg"
  {onClose}
  data-testid="add-workflow-node-dialog"
>
  <div class="max-h-96 space-y-ui-4 overflow-y-auto pr-ui-1">
    {#if optionsData?.sourceNodeId}
      <p class="text-ui-xs text-text-muted">
        Choose a triggering event and attach a new step, end node, or existing
        target.
      </p>
    {/if}

    {#if allowedTriggers.length > 0}
      <section class="space-y-ui-2" aria-label="Triggering event">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          Triggering Event
        </h3>
        <div
          class="flex flex-wrap gap-ui-1-5"
          data-testid="add-dialog-event-selector"
        >
          {#each allowedTriggers as trigger (trigger.id)}
            {@const active = selectedTriggerId === trigger.id}
            <button
              type="button"
              data-testid="add-dialog-event-{trigger.id}"
              aria-pressed={active}
              onclick={() => selectTrigger(trigger.id)}
              class="inline-flex cursor-pointer items-center gap-ui-1-5 rounded-ui-lg border px-ui-2-5 py-ui-1-5 text-ui-xs font-medium transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {active
                ? 'border-accent-primary bg-accent-subtle text-text-strong ring-1 ring-accent-primary/40'
                : 'border-border-subtle bg-surface-subtle text-text-secondary hover:border-border-default hover:bg-surface-elevated/60'}"
            >
              <span>{trigger.label || getWorkflowEventLabel(trigger.id)}</span>
              {#if trigger.existingEdgeCount > 0}
                <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
                  {trigger.existingEdgeCount}
                </Badge>
              {/if}
            </button>
          {/each}
        </div>
        {#if selectedTrigger?.description}
          <p class="text-caption text-text-muted">
            {selectedTrigger.description}
          </p>
        {/if}
      </section>
    {/if}

    {#if showBranchMode}
      <section class="space-y-ui-2" aria-label="Branch placement">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          Placement on {selectedTrigger?.label ||
            getWorkflowEventLabel(selectedTriggerId)}
        </h3>
        <div class="grid grid-cols-2 gap-ui-2">
          <button
            type="button"
            data-testid="add-branch-mode-parallel"
            aria-pressed={branchMode === GRAPH_ADD_BRANCH_MODE.PARALLEL}
            onclick={() => (branchMode = GRAPH_ADD_BRANCH_MODE.PARALLEL)}
            class="cursor-pointer rounded-ui-lg border p-ui-2-5 text-left transition {branchMode ===
            GRAPH_ADD_BRANCH_MODE.PARALLEL
              ? 'border-accent-primary bg-accent-subtle text-text-strong'
              : 'border-border-subtle bg-surface-subtle text-text-secondary hover:border-border-default'}"
          >
            <p class="text-ui-xs font-semibold">Add Parallel Branch</p>
            <p class="mt-0.5 text-2xs text-text-muted">
              Keep existing branch and fan out another on this event.
            </p>
          </button>
          <button
            type="button"
            data-testid="add-branch-mode-insert"
            aria-pressed={branchMode === GRAPH_ADD_BRANCH_MODE.INSERT}
            onclick={() => (branchMode = GRAPH_ADD_BRANCH_MODE.INSERT)}
            class="cursor-pointer rounded-ui-lg border p-ui-2-5 text-left transition {branchMode ===
            GRAPH_ADD_BRANCH_MODE.INSERT
              ? 'border-accent-primary bg-accent-subtle text-text-strong'
              : 'border-border-subtle bg-surface-subtle text-text-secondary hover:border-border-default'}"
          >
            <p class="text-ui-xs font-semibold">Insert Before Target</p>
            <p class="mt-0.5 text-2xs text-text-muted">
              Place this step inline before the existing target node.
            </p>
          </button>
        </div>
      </section>
    {/if}

    <section class="space-y-ui-2" aria-label="End node">
      <h3
        class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
      >
        Terminal Node
      </h3>
      <button
        type="button"
        data-testid="add-node-option-end"
        aria-pressed={isEndSelected}
        onclick={() => (selectedId = endOption?.id ?? "end")}
        ondblclick={confirmSelected}
        class="flex w-full cursor-pointer items-start justify-between gap-ui-3 rounded-ui-lg border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isEndSelected
          ? 'border-status-success bg-status-success-subtle ring-1 ring-status-success-border'
          : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-elevated/60'}"
      >
        <div class="min-w-0">
          <p class="text-ui-xs font-semibold text-text-strong">
            {endOption?.label ?? "End Node"}
          </p>
          <p class="mt-0.5 text-caption text-text-muted">
            {endOption?.description ?? "Terminate this workflow branch."}
          </p>
        </div>
        <Badge variant={BADGE_VARIANT.SUCCESS} size={BADGE_SIZE.XS}>End</Badge>
      </button>

      {#if isEndSelected}
        <div class="pt-ui-1">
          <label
            for="add-end-node-label"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            End Node Label <span class="text-text-subtle">(optional)</span>
          </label>
          <input
            id="add-end-node-label"
            data-testid="add-end-label-input"
            type="text"
            bind:value={endLabel}
            placeholder="e.g. Done, No Changes, Failed"
            class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
          />
        </div>
      {/if}
    </section>

    {#if stepOptions.length > 0}
      <section class="space-y-ui-2" aria-label="Workflow steps">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          New Workflow Step
        </h3>
        <div class="space-y-ui-1-5">
          {#each stepOptions as option (option.id)}
            {@const isSelected = selectedId === option.id}
            <button
              type="button"
              data-testid="add-node-option-{option.id}"
              aria-pressed={isSelected}
              onclick={() => (selectedId = option.id)}
              ondblclick={confirmSelected}
              class="flex w-full cursor-pointer items-start justify-between gap-ui-3 rounded-ui-lg border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
                ? 'border-accent-primary bg-accent-subtle ring-1 ring-accent-primary/40'
                : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-elevated/60'}"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-ui-1-5">
                  {#if option.isJs}
                    <img
                      src={javascriptIconUrl}
                      alt=""
                      class="size-3.5 shrink-0"
                    />
                  {:else if option.isGo}
                    <img src={goIconUrl} alt="" class="size-3.5 shrink-0" />
                  {/if}
                  <p class="text-ui-xs font-semibold text-text-strong">
                    {option.label}
                  </p>
                </div>
                <p class="mt-0.5 text-caption text-text-muted">
                  {option.description}
                </p>
              </div>
              <Badge
                variant={option.badgeVariant}
                size={BADGE_SIZE.XS}
                class="shrink-0"
              >
                Step
              </Badge>
            </button>
          {/each}
        </div>
      </section>
    {/if}

    {#if existingTargetOptions.length > 0}
      <section class="space-y-ui-2" aria-label="Connect existing node">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          Connect to Existing Node
        </h3>
        <div class="space-y-ui-1-5">
          {#each existingTargetOptions as nodeOpt (nodeOpt.optionId)}
            {@const isSelected = selectedId === nodeOpt.optionId}
            {@const alreadyConnected =
              nodeOpt.connectedTriggerIds.includes(selectedTriggerId)}
            <button
              type="button"
              data-testid="add-node-option-{nodeOpt.optionId}"
              disabled={alreadyConnected}
              aria-pressed={isSelected}
              onclick={() => (selectedId = nodeOpt.optionId)}
              ondblclick={confirmSelected}
              class="flex w-full cursor-pointer items-center justify-between gap-ui-3 rounded-ui-lg border p-ui-2-5 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 {isSelected
                ? 'border-accent-primary bg-accent-subtle ring-1 ring-accent-primary/40'
                : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-elevated/60'}"
            >
              <div class="min-w-0">
                <p class="truncate text-ui-xs font-semibold text-text-strong">
                  {nodeOpt.title}
                </p>
                <p class="mt-0.5 font-ui-mono text-2xs text-text-muted">
                  {alreadyConnected
                    ? `Already connected on ${selectedTrigger?.label || getWorkflowEventLabel(selectedTriggerId)}`
                    : nodeOpt.isEnd
                      ? "end"
                      : "step"}
                </p>
              </div>
              <Badge
                variant={nodeOpt.isEnd
                  ? BADGE_VARIANT.SUCCESS
                  : BADGE_VARIANT.NEUTRAL}
                size={BADGE_SIZE.XS}
              >
                {nodeOpt.isEnd ? "End" : "Existing"}
              </Badge>
            </button>
          {/each}
        </div>
      </section>
    {/if}
  </div>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={close}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.MD}
      disabled={!canConfirm}
      onclick={confirmSelected}
      data-testid="confirm-add-workflow-node"
    >
      Add
    </Button>
  {/snippet}
</Dialog>
