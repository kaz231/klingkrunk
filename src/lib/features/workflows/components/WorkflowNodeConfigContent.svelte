<script lang="ts">
  import {
    buildBlackboardTree,
    SUB_WORKFLOW_TRIGGER_KIND,
    type SubWorkflowTriggerKind,
  } from "../blackboardContext.js";
  import * as schema from "../stepSchema.js";
  import type {
    ActionFailureSubWorkflowAny,
    JsScriptStepDraft,
    MakefileStepDraft,
    ManualSubWorkflowAny,
    ScriptStepDraft,
    WorkflowFormState,
    WorkflowProjectLike,
    WorkflowStepContext,
  } from "../types.js";
  import {
    SELECTED_NODE_KIND,
    type SelectedNode,
    type StepPatch,
  } from "../workflowGraph.js";
  import ActionFailureTriggerNodeConfig from "./ActionFailureTriggerNodeConfig.svelte";
  import ConflictTriggerNodeConfig from "./ConflictTriggerNodeConfig.svelte";
  import FailureTriggerNodeConfig from "./FailureTriggerNodeConfig.svelte";
  import IssueUpdateSidekick from "./IssueUpdateSidekick.svelte";
  import ManualTriggerNodeConfig from "./ManualTriggerNodeConfig.svelte";
  import MergedTriggerNodeConfig from "./MergedTriggerNodeConfig.svelte";
  import ReviewTriggerNodeConfig from "./ReviewTriggerNodeConfig.svelte";
  import SlackNodeConfig from "./SlackNodeConfig.svelte";
  import WorkflowStepConfig from "./WorkflowStepConfig.svelte";
  import WorktreeNodeConfig from "./WorktreeNodeConfig.svelte";

  const SELECTED_KIND_TO_TRIGGER_KIND: Readonly<
    Record<string, SubWorkflowTriggerKind>
  > = Object.freeze({
    [SELECTED_NODE_KIND.REVIEW_STEP]: SUB_WORKFLOW_TRIGGER_KIND.REVIEW,
    [SELECTED_NODE_KIND.CONFLICT_STEP]: SUB_WORKFLOW_TRIGGER_KIND.CONFLICT,
    [SELECTED_NODE_KIND.MERGED_STEP]: SUB_WORKFLOW_TRIGGER_KIND.MERGED,
    [SELECTED_NODE_KIND.ACTION_FAILURE_STEP]:
      SUB_WORKFLOW_TRIGGER_KIND.ACTION_FAILURE,
    [SELECTED_NODE_KIND.MANUAL_STEP]: SUB_WORKFLOW_TRIGGER_KIND.MANUAL,
    [SELECTED_NODE_KIND.FAILURE_STEP]: SUB_WORKFLOW_TRIGGER_KIND.FAILURE,
  });

  interface Props {
    selected?: SelectedNode | null;
    form: WorkflowFormState;
    project?: WorkflowProjectLike;
    context?: WorkflowStepContext;
    onUpdateWorktree?: (patch: {
      branchTemplate?: string;
      baseBranch?: string;
    }) => void;
    onUpdateStep?: (selected: SelectedNode, patch: StepPatch) => void;
    onMoveStep?: (selected: SelectedNode, delta: number) => void;
    onRemoveStep?: (selected: SelectedNode) => void;
    onRemoveReviewSubWorkflow?: (parentIndex: number) => void;
    onOpenAddReviewStep?: (parentLocalKey: number) => void;
    onRemoveConflictSubWorkflow?: (parentIndex: number) => void;
    onOpenAddConflictStep?: (parentLocalKey: number) => void;
    onRemoveMergedSubWorkflow?: (parentIndex: number) => void;
    onOpenAddMergedStep?: (parentLocalKey: number) => void;
    onUpdateActionFailureSubWorkflow?: (
      parentIndex: number,
      patch: Partial<ActionFailureSubWorkflowAny>,
    ) => void;
    onRemoveActionFailureSubWorkflow?: (parentIndex: number) => void;
    onOpenAddActionFailureStep?: (parentLocalKey: number) => void;
    onUpdateManualSubWorkflow?: (
      parentIndex: number,
      manualIndex: number,
      patch: Partial<ManualSubWorkflowAny>,
    ) => void;
    onRemoveManualSubWorkflow?: (
      parentIndex: number,
      manualIndex: number,
    ) => void;
    onOpenAddManualStep?: (
      parentLocalKey: number,
      manualLocalKey: number,
    ) => void;
    onRemoveFailureSubWorkflow?: (parentIndex: number) => void;
    onOpenAddFailureStep?: (parentLocalKey: number) => void;
    onClose?: () => void;
  }

  let {
    selected = null,
    form,
    project = null,
    context = {},
    onUpdateWorktree,
    onUpdateStep,
    onMoveStep,
    onRemoveStep,
    onRemoveReviewSubWorkflow,
    onOpenAddReviewStep,
    onRemoveConflictSubWorkflow,
    onOpenAddConflictStep,
    onRemoveMergedSubWorkflow,
    onOpenAddMergedStep,
    onUpdateActionFailureSubWorkflow,
    onRemoveActionFailureSubWorkflow,
    onOpenAddActionFailureStep,
    onUpdateManualSubWorkflow,
    onRemoveManualSubWorkflow,
    onOpenAddManualStep,
    onRemoveFailureSubWorkflow,
    onOpenAddFailureStep,
    onClose,
  }: Props = $props();
</script>

{#if selected?.kind === SELECTED_NODE_KIND.WORKTREE}
  {@const worktreeTree = buildBlackboardTree({ steps: [], stepIndex: 0 })}
  <WorktreeNodeConfig
    branchTemplate={form.branchTemplate}
    baseBranch={form.baseBranch}
    remoteBranches={context.remoteBranches ?? []}
    blackboardTree={worktreeTree}
    projectId={project?.id ?? null}
    onUpdate={onUpdateWorktree}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.STEP || selected?.kind === SELECTED_NODE_KIND.REVIEW_STEP || selected?.kind === SELECTED_NODE_KIND.CONFLICT_STEP || selected?.kind === SELECTED_NODE_KIND.MERGED_STEP || selected?.kind === SELECTED_NODE_KIND.ACTION_FAILURE_STEP || selected?.kind === SELECTED_NODE_KIND.MANUAL_STEP || selected?.kind === SELECTED_NODE_KIND.FAILURE_STEP}
  {@const totalSteps =
    selected.kind === SELECTED_NODE_KIND.STEP
      ? form.steps.length
      : selected.kind === SELECTED_NODE_KIND.MANUAL_STEP
        ? (selected.manualSubWorkflow?.steps ?? []).length
        : selected.kind === SELECTED_NODE_KIND.FAILURE_STEP
          ? (selected.parentStep.failureSubWorkflow ?? []).length
          : selected.kind === SELECTED_NODE_KIND.CONFLICT_STEP
            ? (selected.parentStep.conflictSubWorkflow ?? []).length
            : selected.kind === SELECTED_NODE_KIND.MERGED_STEP
              ? (selected.parentStep.mergedSubWorkflow ?? []).length
              : selected.kind === SELECTED_NODE_KIND.ACTION_FAILURE_STEP
                ? (selected.parentStep.actionFailureSubWorkflow?.steps ?? [])
                    .length
                : (selected.parentStep.reviewSubWorkflow ?? []).length}
  {@const isSubWorkflow = selected.kind !== SELECTED_NODE_KIND.STEP}
  {@const parentStepIndex =
    selected.kind !== SELECTED_NODE_KIND.STEP
      ? form.steps.findIndex(
          (s) => s.localKey === selected.parentStep?.localKey,
        )
      : null}
  {@const triggerKind = SELECTED_KIND_TO_TRIGGER_KIND[selected.kind] ?? null}
  {@const stepBlackboardTree = buildBlackboardTree({
    steps: form.steps,
    stepIndex: selected.index,
    isSubWorkflow,
    parentStepIndex,
    triggerKind,
  })}
  <WorkflowStepConfig
    step={selected.step}
    index={selected.index}
    total={totalSteps}
    {isSubWorkflow}
    blackboardTree={stepBlackboardTree}
    {project}
    {context}
    onUpdate={(patch) => onUpdateStep?.(selected, patch)}
    onMove={(delta) => onMoveStep?.(selected, delta)}
    onRemove={() => onRemoveStep?.(selected)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.SLACK}
  {@const slackBlackboardTree = buildBlackboardTree({
    steps: form.steps,
    stepIndex: selected.index,
    includeCurrentStep: true,
  })}
  <SlackNodeConfig
    localKey={selected.step.localKey ?? 0}
    slackNotification={selected.step.slackNotification ??
      schema.makeSlackNotification()}
    blackboardTree={slackBlackboardTree}
    projectId={project?.id ?? null}
    onUpdate={(slackNotification) =>
      onUpdateStep?.(selected, { slackNotification })}
    onRemove={() => {
      onUpdateStep?.(selected, { slackNotification: null });
      onClose?.();
    }}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.ISSUE_UPDATE}
  <IssueUpdateSidekick
    localKey={selected.step.localKey ?? 0}
    issueUpdate={selected.step.issueUpdate}
    {project}
    onAttach={() =>
      onUpdateStep?.(selected, { issueUpdate: schema.makeIssueUpdate() })}
    onUpdate={(patch) =>
      onUpdateStep?.(selected, {
        issueUpdate: {
          ...(selected.step.issueUpdate ?? schema.makeIssueUpdate()),
          ...patch,
        },
      })}
    onRemove={() => {
      onUpdateStep?.(selected, { issueUpdate: null });
      onClose?.();
    }}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.REVIEW_TRIGGER}
  <ReviewTriggerNodeConfig
    subStepCount={(selected.step.reviewSubWorkflow ?? []).length}
    onRemoveSubWorkflow={() => onRemoveReviewSubWorkflow?.(selected.index)}
    onAddReviewStep={() => onOpenAddReviewStep?.(selected.step.localKey ?? 0)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.CONFLICT_TRIGGER}
  <ConflictTriggerNodeConfig
    subStepCount={(selected.step.conflictSubWorkflow ?? []).length}
    onRemoveSubWorkflow={() => onRemoveConflictSubWorkflow?.(selected.index)}
    onAddConflictStep={() =>
      onOpenAddConflictStep?.(selected.step.localKey ?? 0)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.MERGED_TRIGGER}
  <MergedTriggerNodeConfig
    subStepCount={(selected.step.mergedSubWorkflow ?? []).length}
    onRemoveSubWorkflow={() => onRemoveMergedSubWorkflow?.(selected.index)}
    onAddMergedStep={() => onOpenAddMergedStep?.(selected.step.localKey ?? 0)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.ACTION_FAILURE_TRIGGER}
  <ActionFailureTriggerNodeConfig
    actionFailureSubWorkflow={selected.step.actionFailureSubWorkflow}
    githubWorkflows={context.githubWorkflows ?? []}
    subStepCount={(selected.step.actionFailureSubWorkflow?.steps ?? []).length}
    onUpdate={(patch) =>
      onUpdateActionFailureSubWorkflow?.(selected.index, patch)}
    onRemoveSubWorkflow={() =>
      onRemoveActionFailureSubWorkflow?.(selected.index)}
    onAddActionFailureStep={() =>
      onOpenAddActionFailureStep?.(selected.step.localKey ?? 0)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.MANUAL_TRIGGER}
  <ManualTriggerNodeConfig
    manualSubWorkflow={selected.manualSubWorkflow}
    nameRequired={selected.totalManualSubWorkflows > 1}
    onUpdate={(patch) =>
      onUpdateManualSubWorkflow?.(
        selected.parentIndex,
        selected.manualIndex,
        patch,
      )}
    onRemoveSubWorkflow={() =>
      onRemoveManualSubWorkflow?.(selected.parentIndex, selected.manualIndex)}
    onAddManualStep={() =>
      onOpenAddManualStep?.(
        selected.parentStep.localKey ?? 0,
        selected.manualSubWorkflow.localKey ?? 0,
      )}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.FAILURE_TRIGGER}
  <FailureTriggerNodeConfig
    step={selected.step as
      ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft}
    subStepCount={(selected.step.failureSubWorkflow ?? []).length}
    onUpdateStep={(patch) => onUpdateStep?.(selected, patch)}
    onRemoveSubWorkflow={() => onRemoveFailureSubWorkflow?.(selected.index)}
    onAddFailureStep={() => onOpenAddFailureStep?.(selected.step.localKey ?? 0)}
  />
{/if}
