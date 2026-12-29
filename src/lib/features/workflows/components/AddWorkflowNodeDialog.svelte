<script lang="ts">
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
  import { getWorkflowEventLabel } from "../stepSchema.js";
  import {
    WORKFLOW_GRAPH_NODE_TYPE,
    WORKFLOW_NODE_EVENT,
    type WorkflowNodeEvent,
  } from "../types.js";
  import {
    ADD_BRANCH_MODE,
    ADD_OPTION_KIND,
    type AddBranchMode,
    type AddOptionInput,
    type AddableOptionsResult,
  } from "../workflowGraph.js";

  export interface ConfirmAddWorkflowNodePayload {
    sourceNodeKey: string;
    event: WorkflowNodeEvent;
    option: AddOptionInput;
    branchMode: AddBranchMode;
  }

  interface Props {
    open?: boolean;
    optionsData?: AddableOptionsResult;
    onClose?: () => void;
    onConfirm?: (payload: ConfirmAddWorkflowNodePayload) => void;
  }

  let { open = false, optionsData, onClose, onConfirm }: Props = $props();

  const END_OPTION_ID = ADD_OPTION_KIND.END;

  let selectedEvent = $state<WorkflowNodeEvent>(WORKFLOW_NODE_EVENT.COMPLETED);
  let selectedId = $state<string | null>(null);
  let branchMode = $state<AddBranchMode>(ADD_BRANCH_MODE.PARALLEL);
  let endLabel = $state("");

  let allowedEvents = $derived(optionsData?.allowedEvents ?? []);
  let selectedEventInfo = $derived(
    allowedEvents.find((e) => e.event === selectedEvent) ??
      allowedEvents[0] ??
      null,
  );
  let stepOptions = $derived(optionsData?.stepOptions ?? []);
  let existingNodeOptions = $derived(optionsData?.existingNodeOptions ?? []);

  let selectedStepOption = $derived(
    stepOptions.find((opt) => opt.id === selectedId) ?? null,
  );
  let selectedExistingOption = $derived(
    existingNodeOptions.find((opt) => opt.id === selectedId) ?? null,
  );
  let isEndSelected = $derived(selectedId === END_OPTION_ID);
  let canConfirm = $derived(
    Boolean(
      optionsData?.sourceNodeKey &&
      selectedEventInfo &&
      (selectedStepOption || isEndSelected || selectedExistingOption),
    ),
  );
  let showBranchMode = $derived(
    Boolean(
      selectedStepOption &&
      selectedEventInfo &&
      selectedEventInfo.existingEdgeCount > 0,
    ),
  );

  $effect(() => {
    if (!open) {
      selectedId = null;
      endLabel = "";
      return;
    }
    const initialEvent =
      optionsData?.defaultEvent ??
      allowedEvents[0]?.event ??
      WORKFLOW_NODE_EVENT.COMPLETED;
    selectedEvent = initialEvent;
    const evInfo = allowedEvents.find((e) => e.event === initialEvent);
    branchMode = evInfo?.hasSingleEndTarget
      ? ADD_BRANCH_MODE.INSERT
      : ADD_BRANCH_MODE.PARALLEL;
  });

  function selectEvent(ev: WorkflowNodeEvent) {
    selectedEvent = ev;
    const evInfo = allowedEvents.find((e) => e.event === ev);
    branchMode = evInfo?.hasSingleEndTarget
      ? ADD_BRANCH_MODE.INSERT
      : ADD_BRANCH_MODE.PARALLEL;
    if (
      selectedExistingOption &&
      selectedExistingOption.alreadyConnectedByEvent[ev]
    ) {
      selectedId = null;
    }
  }

  function buildAddOption(): AddOptionInput | null {
    if (isEndSelected) {
      return { kind: ADD_OPTION_KIND.END, label: endLabel.trim() };
    }
    if (selectedStepOption) {
      return {
        kind: ADD_OPTION_KIND.STEP,
        stepType: selectedStepOption.stepType,
      };
    }
    if (selectedExistingOption) {
      return {
        kind: ADD_OPTION_KIND.EXISTING,
        targetNodeKey: selectedExistingOption.nodeKey,
      };
    }
    return null;
  }

  function confirmSelected() {
    if (!optionsData?.sourceNodeKey) return;
    const option = buildAddOption();
    if (!option) return;
    onConfirm?.({
      sourceNodeKey: optionsData.sourceNodeKey,
      event: selectedEvent,
      option,
      branchMode,
    });
  }
</script>

<Dialog
  {open}
  title={optionsData?.title || "Add Branch or Node"}
  class="max-w-lg"
  {onClose}
  data-testid="add-workflow-node-dialog"
>
  <div class="max-h-96 space-y-ui-4 overflow-y-auto pr-ui-1">
    {#if optionsData?.description}
      <p class="text-ui-xs text-text-muted">{optionsData.description}</p>
    {/if}

    {#if allowedEvents.length > 0}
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
          {#each allowedEvents as ev (ev.event)}
            {@const active = selectedEvent === ev.event}
            <button
              type="button"
              data-testid="add-dialog-event-{ev.event}"
              aria-pressed={active}
              onclick={() => selectEvent(ev.event)}
              class="inline-flex cursor-pointer items-center gap-ui-1-5 rounded-ui-lg border px-ui-2-5 py-ui-1-5 text-ui-xs font-medium transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {active
                ? 'border-accent-primary bg-accent-subtle text-text-strong ring-1 ring-accent-primary/40'
                : 'border-border-subtle bg-surface-subtle text-text-secondary hover:border-border-default hover:bg-surface-elevated/60'}"
            >
              <span>{ev.label || getWorkflowEventLabel(ev.event)}</span>
              {#if ev.existingEdgeCount > 0}
                <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
                  {ev.existingEdgeCount}
                </Badge>
              {/if}
            </button>
          {/each}
        </div>
        {#if selectedEventInfo}
          <p class="text-caption text-text-muted">
            {selectedEventInfo.description}
          </p>
        {/if}
      </section>
    {/if}

    {#if showBranchMode}
      <section class="space-y-ui-2" aria-label="Branch placement">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          Placement on {selectedEventInfo?.label ||
            getWorkflowEventLabel(selectedEvent)}
        </h3>
        <div class="grid grid-cols-2 gap-ui-2">
          <button
            type="button"
            data-testid="add-branch-mode-parallel"
            aria-pressed={branchMode === ADD_BRANCH_MODE.PARALLEL}
            onclick={() => (branchMode = ADD_BRANCH_MODE.PARALLEL)}
            class="cursor-pointer rounded-ui-lg border p-ui-2-5 text-left transition {branchMode ===
            ADD_BRANCH_MODE.PARALLEL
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
            aria-pressed={branchMode === ADD_BRANCH_MODE.INSERT}
            onclick={() => (branchMode = ADD_BRANCH_MODE.INSERT)}
            class="cursor-pointer rounded-ui-lg border p-ui-2-5 text-left transition {branchMode ===
            ADD_BRANCH_MODE.INSERT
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
        onclick={() => (selectedId = END_OPTION_ID)}
        ondblclick={confirmSelected}
        class="flex w-full cursor-pointer items-start justify-between gap-ui-3 rounded-ui-lg border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isEndSelected
          ? 'border-status-success bg-status-success-subtle ring-1 ring-status-success-border'
          : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-elevated/60'}"
      >
        <div class="min-w-0">
          <p class="text-ui-xs font-semibold text-text-strong">
            {optionsData?.endOption.label ?? "End Node"}
          </p>
          <p class="mt-0.5 text-caption text-text-muted">
            {optionsData?.endOption.description ??
              "Terminate this workflow branch."}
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

    {#if existingNodeOptions.length > 0}
      <section class="space-y-ui-2" aria-label="Connect existing node">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          Connect to Existing Node
        </h3>
        <div class="space-y-ui-1-5">
          {#each existingNodeOptions as nodeOpt (nodeOpt.id)}
            {@const isSelected = selectedId === nodeOpt.id}
            {@const alreadyConnected = Boolean(
              nodeOpt.alreadyConnectedByEvent[selectedEvent],
            )}
            <button
              type="button"
              data-testid="add-node-option-{nodeOpt.id}"
              disabled={alreadyConnected}
              aria-pressed={isSelected}
              onclick={() => (selectedId = nodeOpt.id)}
              ondblclick={confirmSelected}
              class="flex w-full cursor-pointer items-center justify-between gap-ui-3 rounded-ui-lg border p-ui-2-5 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 {isSelected
                ? 'border-accent-primary bg-accent-subtle ring-1 ring-accent-primary/40'
                : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-elevated/60'}"
            >
              <div class="min-w-0">
                <p class="truncate text-ui-xs font-semibold text-text-strong">
                  {nodeOpt.label}
                </p>
                <p class="mt-0.5 font-ui-mono text-2xs text-text-muted">
                  {alreadyConnected
                    ? `Already connected on ${selectedEventInfo?.label || getWorkflowEventLabel(selectedEvent)}`
                    : nodeOpt.nodeType}
                </p>
              </div>
              <Badge
                variant={nodeOpt.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END
                  ? BADGE_VARIANT.SUCCESS
                  : BADGE_VARIANT.NEUTRAL}
                size={BADGE_SIZE.XS}
              >
                {nodeOpt.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END
                  ? "End"
                  : "Existing"}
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
