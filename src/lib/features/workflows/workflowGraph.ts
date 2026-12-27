import type { Edge, Node } from "@xyflow/svelte";
import {
  isProjectGithubHosting,
  projectSupportsIssueUpdate,
} from "$lib/shared/utils/issueHosting.js";
import {
  BADGE_VARIANT,
  type BadgeVariant,
} from "$lib/ui/components/Badge.svelte";
import {
  createWorkflowStep,
  makeActionFailureSubWorkflow,
  makeIssueUpdate,
  makeManualSubWorkflow,
  makeSlackNotification,
  MERGED_SUB_WORKFLOW_ALLOWED_STEP_TYPES,
  moveStepInList,
  parseScriptRetryLimit,
  validateIssueUpdate,
} from "./stepSchema.js";
import {
  buildStepAddOptions,
  hasVisibleActionFailureSubWorkflow,
  hasVisibleConflictSubWorkflow,
  hasVisibleFailureSubWorkflow,
  hasVisibleMergedSubWorkflow,
  hasVisibleReviewSubWorkflow,
  isScriptStepType,
  isStepConfigValid,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
  type StepAddOption,
} from "./steps/index.js";
import type {
  ActionFailureSubWorkflowAny,
  IssueUpdateDraft,
  ManualSubWorkflowAny,
  SlackNotificationDraft,
  WorkflowAddTarget,
  WorkflowFormLike,
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
  WorkflowStepDraft,
  WorkflowStepSummary,
} from "./types.js";

export {
  hasVisibleActionFailureSubWorkflow,
  hasVisibleConflictSubWorkflow,
  hasVisibleFailureSubWorkflow,
  hasVisibleMergedSubWorkflow,
  hasVisibleReviewSubWorkflow,
  isProjectGithubHosting,
  isScriptStepType,
  isStepConfigValid,
  projectSupportsIssueUpdate,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
};

export const WORKTREE_NODE_ID = "worktree";
export const ADD_MAIN_NODE_ID = "add:main";

export const WORKFLOW_NODE_TYPE = Object.freeze({
  WORKTREE: "workflow_worktree",
  STEP: "workflow_step",
  SLACK_NOTIFICATION: "workflow_slack",
  ISSUE_UPDATE: "workflow_issue_update",
  REVIEW_TRIGGER: "workflow_review_trigger",
  CONFLICT_TRIGGER: "workflow_conflict_trigger",
  MERGED_TRIGGER: "workflow_merged_trigger",
  ACTION_FAILURE_TRIGGER: "workflow_action_failure_trigger",
  MANUAL_TRIGGER: "workflow_manual_trigger",
  FAILURE_TRIGGER: "workflow_failure_trigger",
  ADD_NODE: "workflow_add",
} as const);

export type WorkflowNodeType =
  (typeof WORKFLOW_NODE_TYPE)[keyof typeof WORKFLOW_NODE_TYPE];

export const WORKFLOW_EDGE_TYPE = Object.freeze({
  SEQUENCE: "sequence",
  ATTACHMENT: "attachment",
  REVIEW_BRANCH: "review_branch",
  REVIEW_SEQUENCE: "review_sequence",
  CONFLICT_BRANCH: "conflict_branch",
  CONFLICT_SEQUENCE: "conflict_sequence",
  MERGED_BRANCH: "merged_branch",
  MERGED_SEQUENCE: "merged_sequence",
  ACTION_FAILURE_BRANCH: "action_failure_branch",
  ACTION_FAILURE_SEQUENCE: "action_failure_sequence",
  MANUAL_BRANCH: "manual_branch",
  MANUAL_SEQUENCE: "manual_sequence",
  FAILURE_BRANCH: "failure_branch",
  FAILURE_SEQUENCE: "failure_sequence",
  ADD: "add",
} as const);

export type WorkflowEdgeType =
  (typeof WORKFLOW_EDGE_TYPE)[keyof typeof WORKFLOW_EDGE_TYPE];

export const WORKFLOW_HANDLE = Object.freeze({
  TOP: "top",
  BOTTOM: "bottom",
  LEFT: "left",
  RIGHT: "right",
} as const);

export type WorkflowHandle =
  (typeof WORKFLOW_HANDLE)[keyof typeof WORKFLOW_HANDLE];

export const WORKFLOW_EDGE_MARKER = Object.freeze({
  type: "arrowclosed" as const,
  width: 14,
  height: 14,
});

export const SELECTED_NODE_KIND = Object.freeze({
  WORKTREE: "worktree",
  STEP: "step",
  SLACK: "slack",
  ISSUE_UPDATE: "issue_update",
  REVIEW_TRIGGER: "review_trigger",
  REVIEW_STEP: "review_step",
  CONFLICT_TRIGGER: "conflict_trigger",
  CONFLICT_STEP: "conflict_step",
  MERGED_TRIGGER: "merged_trigger",
  MERGED_STEP: "merged_step",
  ACTION_FAILURE_TRIGGER: "action_failure_trigger",
  ACTION_FAILURE_STEP: "action_failure_step",
  MANUAL_TRIGGER: "manual_trigger",
  MANUAL_STEP: "manual_step",
  FAILURE_TRIGGER: "failure_trigger",
  FAILURE_STEP: "failure_step",
} as const);

export type SelectedNodeKind =
  (typeof SELECTED_NODE_KIND)[keyof typeof SELECTED_NODE_KIND];

export const WORKFLOW_ADD_ORIENTATION = Object.freeze({
  HORIZONTAL: "horizontal",
  VERTICAL: "vertical",
} as const);

export type WorkflowAddOrientation =
  (typeof WORKFLOW_ADD_ORIENTATION)[keyof typeof WORKFLOW_ADD_ORIENTATION];

export const ADD_TARGET_KIND = Object.freeze({
  MAIN_END: "main_end",
  STEP: "step",
  REVIEW_END: "review_end",
  CONFLICT_END: "conflict_end",
  MERGED_END: "merged_end",
  ACTION_FAILURE_END: "action_failure_end",
  MANUAL_END: "manual_end",
  FAILURE_END: "failure_end",
} as const);

export type AddTargetKind =
  (typeof ADD_TARGET_KIND)[keyof typeof ADD_TARGET_KIND];

export const ADD_ELEMENT_KIND = Object.freeze({
  STEP: "step",
  REVIEW_STEP: "review_step",
  CONFLICT_STEP: "conflict_step",
  MERGED_STEP: "merged_step",
  ACTION_FAILURE_STEP: "action_failure_step",
  MANUAL_STEP: "manual_step",
  FAILURE_STEP: "failure_step",
  SLACK_NOTIFICATION: "slack_notification",
  ISSUE_UPDATE: "issue_update",
  REVIEW_SUB_WORKFLOW: "review_sub_workflow",
  CONFLICT_SUB_WORKFLOW: "conflict_sub_workflow",
  MERGED_SUB_WORKFLOW: "merged_sub_workflow",
  ACTION_FAILURE_SUB_WORKFLOW: "action_failure_sub_workflow",
  MANUAL_SUB_WORKFLOW: "manual_sub_workflow",
  FAILURE_SUB_WORKFLOW: "failure_sub_workflow",
} as const);

export type AddElementKind =
  (typeof ADD_ELEMENT_KIND)[keyof typeof ADD_ELEMENT_KIND];

export interface WorkflowGraphLayout {
  readonly mainX: number;
  readonly startY: number;
  readonly stepWidth: number;
  readonly stepHeight: number;
  readonly worktreeHeight: number;
  readonly verticalGap: number;
  readonly horizontalGap: number;
  readonly attachmentWidth: number;
  readonly attachmentHeight: number;
  readonly reviewTriggerWidth: number;
  readonly reviewTriggerHeight: number;
  readonly reviewStepWidth: number;
  readonly reviewStepHeight: number;
  readonly branchHorizontalGap: number;
  readonly branchVerticalGap: number;
  readonly addNodeSize: number;
  readonly addVerticalGap: number;
}

export const WORKFLOW_GRAPH_LAYOUT: Readonly<WorkflowGraphLayout> =
  Object.freeze({
    mainX: 0,
    startY: 0,
    stepWidth: 340,
    stepHeight: 96,
    worktreeHeight: 96,
    verticalGap: 48,
    horizontalGap: 68,
    attachmentWidth: 272,
    attachmentHeight: 72,
    reviewTriggerWidth: 248,
    reviewTriggerHeight: 84,
    reviewStepWidth: 272,
    reviewStepHeight: 92,
    branchHorizontalGap: 44,
    branchVerticalGap: 24,
    addNodeSize: 40,
    addVerticalGap: 36,
  });

export type WorktreeNodeData = {
  branchTemplate: string;
  baseBranch: string;
  isValid: boolean;
};

export type StepNodeData = {
  step: WorkflowStepAny;
  index: number;
  totalSteps: number;
  badge: string;
  isSubWorkflow: boolean;
  isConflictSubWorkflow?: boolean;
  isMergedSubWorkflow?: boolean;
  isActionFailureSubWorkflow?: boolean;
  isManualSubWorkflow?: boolean;
  isFailureSubWorkflow?: boolean;
  parentLocalKey: number | null;
  manualLocalKey?: number;
  summary: WorkflowStepSummary;
};

export type SlackNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  manualLocalKey?: number;
  subStepLocalKey: number | null;
  slackNotification: SlackNotificationDraft;
  isValid: boolean;
};

export type IssueUpdateNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  manualLocalKey?: number;
  subStepLocalKey: number | null;
  issueUpdate: IssueUpdateDraft;
  isGithub: boolean;
  isValid: boolean;
};

export type ReviewTriggerNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  subStepCount: number;
};

export type ConflictTriggerNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  subStepCount: number;
};

export type MergedTriggerNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  subStepCount: number;
};

export type ActionFailureTriggerNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  subStepCount: number;
  watchedCount: number;
  autoRetry: boolean;
};

export type ManualTriggerNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  manualLocalKey: number;
  manualIndex: number;
  manualSubWorkflow: ManualSubWorkflowAny;
  subStepCount: number;
  nameRequired: boolean;
  isValid: boolean;
};

export type FailureTriggerNodeData = {
  parentLocalKey: number;
  parentStepIndex: number;
  step: WorkflowStepAny;
  subStepCount: number;
  retryLimit: number;
  isValid: boolean;
};

export type AddNodeData = {
  target: WorkflowAddTarget;
  ariaLabel: string;
  testId: string;
  stepLocalKey?: number;
  stepIndex?: number;
  orientation: WorkflowAddOrientation;
};

export type WorkflowGraphNode =
  | (Node<WorktreeNodeData, typeof WORKFLOW_NODE_TYPE.WORKTREE> & {
      width: number;
      height: number;
    })
  | (Node<StepNodeData, typeof WORKFLOW_NODE_TYPE.STEP> & {
      width: number;
      height: number;
    })
  | (Node<SlackNodeData, typeof WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION> & {
      width: number;
      height: number;
    })
  | (Node<IssueUpdateNodeData, typeof WORKFLOW_NODE_TYPE.ISSUE_UPDATE> & {
      width: number;
      height: number;
    })
  | (Node<ReviewTriggerNodeData, typeof WORKFLOW_NODE_TYPE.REVIEW_TRIGGER> & {
      width: number;
      height: number;
    })
  | (Node<
      ConflictTriggerNodeData,
      typeof WORKFLOW_NODE_TYPE.CONFLICT_TRIGGER
    > & {
      width: number;
      height: number;
    })
  | (Node<MergedTriggerNodeData, typeof WORKFLOW_NODE_TYPE.MERGED_TRIGGER> & {
      width: number;
      height: number;
    })
  | (Node<
      ActionFailureTriggerNodeData,
      typeof WORKFLOW_NODE_TYPE.ACTION_FAILURE_TRIGGER
    > & {
      width: number;
      height: number;
    })
  | (Node<ManualTriggerNodeData, typeof WORKFLOW_NODE_TYPE.MANUAL_TRIGGER> & {
      width: number;
      height: number;
    })
  | (Node<FailureTriggerNodeData, typeof WORKFLOW_NODE_TYPE.FAILURE_TRIGGER> & {
      width: number;
      height: number;
    })
  | (Node<AddNodeData, typeof WORKFLOW_NODE_TYPE.ADD_NODE> & {
      width: number;
      height: number;
    });

export type WorkflowGraphEdge = Edge<
  Record<string, unknown>,
  WorkflowEdgeType
> & {
  sourceHandle: WorkflowHandle;
  targetHandle: WorkflowHandle;
  markerEnd?: { type: "arrowclosed"; width: number; height: number };
  class: string;
};

export interface WorkflowGraph {
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
}

const HORIZONTAL_EDGE_TYPES: ReadonlySet<string> = new Set([
  WORKFLOW_EDGE_TYPE.ATTACHMENT,
  WORKFLOW_EDGE_TYPE.REVIEW_BRANCH,
  WORKFLOW_EDGE_TYPE.REVIEW_SEQUENCE,
  WORKFLOW_EDGE_TYPE.CONFLICT_BRANCH,
  WORKFLOW_EDGE_TYPE.CONFLICT_SEQUENCE,
  WORKFLOW_EDGE_TYPE.MERGED_BRANCH,
  WORKFLOW_EDGE_TYPE.MERGED_SEQUENCE,
  WORKFLOW_EDGE_TYPE.ACTION_FAILURE_BRANCH,
  WORKFLOW_EDGE_TYPE.ACTION_FAILURE_SEQUENCE,
  WORKFLOW_EDGE_TYPE.MANUAL_BRANCH,
  WORKFLOW_EDGE_TYPE.MANUAL_SEQUENCE,
  WORKFLOW_EDGE_TYPE.FAILURE_BRANCH,
  WORKFLOW_EDGE_TYPE.FAILURE_SEQUENCE,
]);

export function stepNodeId(localKey: string | number): string {
  return `step:${localKey}`;
}

export function slackNodeId(localKey: string | number): string {
  return `slack:${localKey}`;
}

export function issueUpdateNodeId(localKey: string | number): string {
  return `issue_update:${localKey}`;
}

export function reviewTriggerNodeId(localKey: string | number): string {
  return `review_trigger:${localKey}`;
}

export function reviewStepNodeId(
  parentLocalKey: string | number,
  subLocalKey: string | number,
): string {
  return `review_step:${parentLocalKey}:${subLocalKey}`;
}

export function addStepNodeId(localKey: string | number): string {
  return `add:step:${localKey}`;
}

export function addReviewNodeId(parentLocalKey: string | number): string {
  return `add:review:${parentLocalKey}`;
}

export function conflictTriggerNodeId(localKey: string | number): string {
  return `conflict_trigger:${localKey}`;
}

export function conflictStepNodeId(
  parentLocalKey: string | number,
  subLocalKey: string | number,
): string {
  return `conflict_step:${parentLocalKey}:${subLocalKey}`;
}

export function addConflictNodeId(parentLocalKey: string | number): string {
  return `add:conflict:${parentLocalKey}`;
}

export function mergedTriggerNodeId(localKey: string | number): string {
  return `merged_trigger:${localKey}`;
}

export function mergedStepNodeId(
  parentLocalKey: string | number,
  subLocalKey: string | number,
): string {
  return `merged_step:${parentLocalKey}:${subLocalKey}`;
}

export function addMergedNodeId(parentLocalKey: string | number): string {
  return `add:merged:${parentLocalKey}`;
}

export function actionFailureTriggerNodeId(localKey: string | number): string {
  return `action_failure_trigger:${localKey}`;
}

export function actionFailureStepNodeId(
  parentLocalKey: string | number,
  subLocalKey: string | number,
): string {
  return `action_failure_step:${parentLocalKey}:${subLocalKey}`;
}

export function addActionFailureNodeId(
  parentLocalKey: string | number,
): string {
  return `add:action_failure:${parentLocalKey}`;
}

export function manualTriggerNodeId(
  parentLocalKey: string | number,
  manualLocalKey: string | number,
): string {
  return `manual_trigger:${parentLocalKey}:${manualLocalKey}`;
}

export function manualStepNodeId(
  parentLocalKey: string | number,
  manualLocalKey: string | number,
  subLocalKey: string | number,
): string {
  return `manual_step:${parentLocalKey}:${manualLocalKey}:${subLocalKey}`;
}

export function addManualNodeId(
  parentLocalKey: string | number,
  manualLocalKey: string | number,
): string {
  return `add:manual:${parentLocalKey}:${manualLocalKey}`;
}

export function failureTriggerNodeId(localKey: string | number): string {
  return `failure_trigger:${localKey}`;
}

export function failureStepNodeId(
  parentLocalKey: string | number,
  subLocalKey: string | number,
): string {
  return `failure_step:${parentLocalKey}:${subLocalKey}`;
}

export function addFailureNodeId(parentLocalKey: string | number): string {
  return `add:failure:${parentLocalKey}`;
}

/**
 * Checks whether a Slack notification attachment is valid.
 */
export function isSlackConfigValid(
  slack: SlackNotificationDraft | null | undefined,
): boolean {
  if (!slack) return true;
  return (
    String(slack.channelId ?? "").trim().length > 0 &&
    String(slack.messageTemplate ?? "").trim().length > 0
  );
}

function createEdge({
  source,
  target,
  type,
  sourceHandle,
  targetHandle,
  dashed = false,
}: {
  source: string;
  target: string;
  type: WorkflowEdgeType;
  sourceHandle?: WorkflowHandle;
  targetHandle?: WorkflowHandle;
  dashed?: boolean;
}): WorkflowGraphEdge {
  const isHorizontal = HORIZONTAL_EDGE_TYPES.has(type);
  return {
    id: `wf-edge:${type}:${source}->${target}`,
    source,
    target,
    sourceHandle:
      sourceHandle ??
      (isHorizontal ? WORKFLOW_HANDLE.RIGHT : WORKFLOW_HANDLE.BOTTOM),
    targetHandle:
      targetHandle ??
      (isHorizontal ? WORKFLOW_HANDLE.LEFT : WORKFLOW_HANDLE.TOP),
    type,
    markerEnd: dashed ? undefined : { ...WORKFLOW_EDGE_MARKER },
    class: `workflow-edge workflow-edge--${type}${dashed ? " workflow-edge--dashed" : ""}`,
  };
}

/**
 * Renders Slack notification and issue update attachment nodes beneath a sub-workflow step.
 */
function appendSubStepAttachmentNodes({
  nodes,
  edges,
  subId,
  subStep,
  parentLocalKey,
  parentStepIndex,
  manualLocalKey,
  cursorX,
  topY,
  isGithub,
  layout,
}: {
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
  subId: string;
  subStep: WorkflowStepAny;
  parentLocalKey: number;
  parentStepIndex: number;
  manualLocalKey?: number;
  cursorX: number;
  topY: number;
  isGithub: boolean;
  layout: WorkflowGraphLayout;
}): number {
  let subBottomY = topY + layout.reviewStepHeight;
  let subAttachY = subBottomY + layout.branchVerticalGap;
  const subKey = subStep.localKey ?? 0;

  if (subStep.slackNotification) {
    const subSlackId = slackNodeId(subKey);
    const data: SlackNodeData = {
      parentLocalKey,
      parentStepIndex,
      ...(manualLocalKey !== undefined ? { manualLocalKey } : {}),
      subStepLocalKey: subKey,
      slackNotification: subStep.slackNotification,
      isValid: isSlackConfigValid(subStep.slackNotification),
    };
    nodes.push({
      id: subSlackId,
      type: WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION,
      position: { x: cursorX, y: subAttachY },
      width: layout.reviewStepWidth,
      height: layout.attachmentHeight,
      data,
    });
    edges.push(
      createEdge({
        source: subId,
        target: subSlackId,
        type: WORKFLOW_EDGE_TYPE.ATTACHMENT,
        sourceHandle: WORKFLOW_HANDLE.BOTTOM,
        targetHandle: WORKFLOW_HANDLE.TOP,
      }),
    );
    subBottomY = subAttachY + layout.attachmentHeight;
    subAttachY = subBottomY + layout.branchVerticalGap;
  }

  if (subStep.issueUpdate) {
    const subIssueId = issueUpdateNodeId(subKey);
    const data: IssueUpdateNodeData = {
      parentLocalKey,
      parentStepIndex,
      ...(manualLocalKey !== undefined ? { manualLocalKey } : {}),
      subStepLocalKey: subKey,
      issueUpdate: subStep.issueUpdate,
      isGithub,
      isValid: validateIssueUpdate(subStep.issueUpdate) === null,
    };
    nodes.push({
      id: subIssueId,
      type: WORKFLOW_NODE_TYPE.ISSUE_UPDATE,
      position: { x: cursorX, y: subAttachY },
      width: layout.reviewStepWidth,
      height: layout.attachmentHeight,
      data,
    });
    edges.push(
      createEdge({
        source: subId,
        target: subIssueId,
        type: WORKFLOW_EDGE_TYPE.ATTACHMENT,
        sourceHandle: WORKFLOW_HANDLE.BOTTOM,
        targetHandle: WORKFLOW_HANDLE.TOP,
      }),
    );
    subBottomY = subAttachY + layout.attachmentHeight;
  }

  return subBottomY;
}

interface BranchSpec {
  subSteps: readonly WorkflowStepAny[];
  triggerId: string;
  triggerType:
    | typeof WORKFLOW_NODE_TYPE.REVIEW_TRIGGER
    | typeof WORKFLOW_NODE_TYPE.CONFLICT_TRIGGER
    | typeof WORKFLOW_NODE_TYPE.MERGED_TRIGGER
    | typeof WORKFLOW_NODE_TYPE.ACTION_FAILURE_TRIGGER;
  branchEdgeType: WorkflowEdgeType;
  sequenceEdgeType: WorkflowEdgeType;
  stepIdFn: (subKey: string | number) => string;
  badgePrefix: string;
  isConflictSubWorkflow?: boolean;
  isMergedSubWorkflow?: boolean;
  isActionFailureSubWorkflow?: boolean;
  extraTriggerData?: { watchedCount: number; autoRetry: boolean };
  addId: string;
  addTargetKind:
    | typeof ADD_TARGET_KIND.REVIEW_END
    | typeof ADD_TARGET_KIND.CONFLICT_END
    | typeof ADD_TARGET_KIND.MERGED_END
    | typeof ADD_TARGET_KIND.ACTION_FAILURE_END;
  addAriaLabel: string;
  addTestId: string;
}

/**
 * Builds the `@xyflow/svelte` graph for a workflow definition form.
 */
export function buildWorkflowGraph({
  form,
  project = null,
  context = {},
  layout = WORKFLOW_GRAPH_LAYOUT,
}: {
  form: WorkflowFormLike | null | undefined;
  project?: WorkflowProjectLike;
  context?: WorkflowStepContext;
  layout?: WorkflowGraphLayout;
}): WorkflowGraph {
  const nodes: WorkflowGraphNode[] = [];
  const edges: WorkflowGraphEdge[] = [];
  const steps: readonly WorkflowStepAny[] = Array.isArray(form?.steps)
    ? form.steps
    : [];
  const isGithub = isProjectGithubHosting(project);
  const sideStartX = layout.mainX + layout.stepWidth + layout.horizontalGap;

  let currentY = layout.startY;
  const branchTemplate = String(form?.branchTemplate ?? "").trim();
  const baseBranch = String(form?.baseBranch ?? "").trim();

  // 1. Fixed first step: Create Worktree
  nodes.push({
    id: WORKTREE_NODE_ID,
    type: WORKFLOW_NODE_TYPE.WORKTREE,
    position: { x: layout.mainX, y: currentY },
    width: layout.stepWidth,
    height: layout.worktreeHeight,
    data: {
      branchTemplate,
      baseBranch,
      isValid: branchTemplate.length > 0,
    },
  });

  let prevMainNodeId = WORKTREE_NODE_ID;
  currentY += layout.worktreeHeight + layout.verticalGap;

  // 2. Main workflow steps + attached nodes
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const stepKey = step.localKey ?? i;
    const nodeId = stepNodeId(stepKey);
    const summary = summarizeWorkflowStep(step, { project, context });

    nodes.push({
      id: nodeId,
      type: WORKFLOW_NODE_TYPE.STEP,
      position: { x: layout.mainX, y: currentY },
      width: layout.stepWidth,
      height: layout.stepHeight,
      data: {
        step,
        index: i,
        totalSteps: steps.length,
        badge: String(i + 2),
        isSubWorkflow: false,
        parentLocalKey: null,
        summary,
      },
    });

    edges.push(
      createEdge({
        source: prevMainNodeId,
        target: nodeId,
        type: WORKFLOW_EDGE_TYPE.SEQUENCE,
      }),
    );

    let rowBottomY = currentY + layout.stepHeight;
    let sideCursorY = currentY;

    // 2a. Slack Notification node
    if (step.slackNotification) {
      const sNodeId = slackNodeId(stepKey);
      nodes.push({
        id: sNodeId,
        type: WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.attachmentWidth,
        height: layout.attachmentHeight,
        data: {
          parentLocalKey: stepKey,
          parentStepIndex: i,
          subStepLocalKey: null,
          slackNotification: step.slackNotification,
          isValid: isSlackConfigValid(step.slackNotification),
        },
      });
      edges.push(
        createEdge({
          source: nodeId,
          target: sNodeId,
          type: WORKFLOW_EDGE_TYPE.ATTACHMENT,
        }),
      );
      const bottomY = sideCursorY + layout.attachmentHeight;
      rowBottomY = Math.max(rowBottomY, bottomY);
      sideCursorY = bottomY + layout.branchVerticalGap;
    }

    // 2b. Issue Update node
    if (step.issueUpdate) {
      const iuNodeId = issueUpdateNodeId(stepKey);
      nodes.push({
        id: iuNodeId,
        type: WORKFLOW_NODE_TYPE.ISSUE_UPDATE,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.attachmentWidth,
        height: layout.attachmentHeight,
        data: {
          parentLocalKey: stepKey,
          parentStepIndex: i,
          subStepLocalKey: null,
          issueUpdate: step.issueUpdate,
          isGithub,
          isValid: validateIssueUpdate(step.issueUpdate) === null,
        },
      });
      edges.push(
        createEdge({
          source: nodeId,
          target: iuNodeId,
          type: WORKFLOW_EDGE_TYPE.ATTACHMENT,
        }),
      );
      const bottomY = sideCursorY + layout.attachmentHeight;
      rowBottomY = Math.max(rowBottomY, bottomY);
      sideCursorY = bottomY + layout.branchVerticalGap;
    }

    // 2c. PR Review & Merge Conflict Sub-Workflow branches
    const branchSpecs: BranchSpec[] = [
      ...(hasVisibleReviewSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.reviewSubWorkflow)
                ? step.reviewSubWorkflow
                : [],
              triggerId: reviewTriggerNodeId(stepKey),
              triggerType: WORKFLOW_NODE_TYPE.REVIEW_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.REVIEW_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.REVIEW_SEQUENCE,
              stepIdFn: (subKey: string | number) =>
                reviewStepNodeId(stepKey, subKey),
              badgePrefix: "R",
              isConflictSubWorkflow: false,
              addId: addReviewNodeId(stepKey),
              addTargetKind: ADD_TARGET_KIND.REVIEW_END,
              addAriaLabel: `Add review sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-review",
            } satisfies BranchSpec,
          ]
        : []),
      ...(hasVisibleConflictSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.conflictSubWorkflow)
                ? step.conflictSubWorkflow
                : [],
              triggerId: conflictTriggerNodeId(stepKey),
              triggerType: WORKFLOW_NODE_TYPE.CONFLICT_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.CONFLICT_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.CONFLICT_SEQUENCE,
              stepIdFn: (subKey: string | number) =>
                conflictStepNodeId(stepKey, subKey),
              badgePrefix: "C",
              isConflictSubWorkflow: true,
              isMergedSubWorkflow: false,
              addId: addConflictNodeId(stepKey),
              addTargetKind: ADD_TARGET_KIND.CONFLICT_END,
              addAriaLabel: `Add conflict sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-conflict",
            } satisfies BranchSpec,
          ]
        : []),
      ...(hasVisibleMergedSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.mergedSubWorkflow)
                ? step.mergedSubWorkflow
                : [],
              triggerId: mergedTriggerNodeId(stepKey),
              triggerType: WORKFLOW_NODE_TYPE.MERGED_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.MERGED_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.MERGED_SEQUENCE,
              stepIdFn: (subKey: string | number) =>
                mergedStepNodeId(stepKey, subKey),
              badgePrefix: "G",
              isConflictSubWorkflow: false,
              isMergedSubWorkflow: true,
              addId: addMergedNodeId(stepKey),
              addTargetKind: ADD_TARGET_KIND.MERGED_END,
              addAriaLabel: `Add merged sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-merged",
            } satisfies BranchSpec,
          ]
        : []),
      ...(hasVisibleActionFailureSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.actionFailureSubWorkflow?.steps)
                ? step.actionFailureSubWorkflow.steps
                : [],
              triggerId: actionFailureTriggerNodeId(stepKey),
              triggerType: WORKFLOW_NODE_TYPE.ACTION_FAILURE_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.ACTION_FAILURE_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.ACTION_FAILURE_SEQUENCE,
              stepIdFn: (subKey: string | number) =>
                actionFailureStepNodeId(stepKey, subKey),
              badgePrefix: "A",
              isConflictSubWorkflow: false,
              isMergedSubWorkflow: false,
              isActionFailureSubWorkflow: true,
              extraTriggerData: {
                watchedCount: (
                  step.actionFailureSubWorkflow?.watchedWorkflows ?? []
                ).length,
                autoRetry: Boolean(step.actionFailureSubWorkflow?.autoRetry),
              },
              addId: addActionFailureNodeId(stepKey),
              addTargetKind: ADD_TARGET_KIND.ACTION_FAILURE_END,
              addAriaLabel: `Add GitHub Action failure sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-action-failure",
            } satisfies BranchSpec,
          ]
        : []),
    ];

    for (const spec of branchSpecs) {
      const subSteps = spec.subSteps;
      if (spec.triggerType === WORKFLOW_NODE_TYPE.ACTION_FAILURE_TRIGGER) {
        nodes.push({
          id: spec.triggerId,
          type: spec.triggerType,
          position: { x: sideStartX, y: sideCursorY },
          width: layout.reviewTriggerWidth,
          height: layout.reviewTriggerHeight,
          data: {
            parentLocalKey: stepKey,
            parentStepIndex: i,
            subStepCount: subSteps.length,
            watchedCount: spec.extraTriggerData?.watchedCount ?? 0,
            autoRetry: spec.extraTriggerData?.autoRetry ?? false,
          },
        });
      } else {
        nodes.push({
          id: spec.triggerId,
          type: spec.triggerType,
          position: { x: sideStartX, y: sideCursorY },
          width: layout.reviewTriggerWidth,
          height: layout.reviewTriggerHeight,
          data: {
            parentLocalKey: stepKey,
            parentStepIndex: i,
            subStepCount: subSteps.length,
          },
        });
      }
      edges.push(
        createEdge({
          source: nodeId,
          target: spec.triggerId,
          type: spec.branchEdgeType,
        }),
      );

      let prevBranchNodeId = spec.triggerId;
      let branchCursorX =
        sideStartX + layout.reviewTriggerWidth + layout.branchHorizontalGap;
      let branchRowBottomY = sideCursorY + layout.reviewTriggerHeight;

      for (let j = 0; j < subSteps.length; j += 1) {
        const subStep = subSteps[j];
        const subKey = subStep.localKey ?? j;
        const subId = spec.stepIdFn(subKey);
        const subSummary = summarizeWorkflowStep(subStep, { project, context });

        nodes.push({
          id: subId,
          type: WORKFLOW_NODE_TYPE.STEP,
          position: { x: branchCursorX, y: sideCursorY },
          width: layout.reviewStepWidth,
          height: layout.reviewStepHeight,
          data: {
            step: subStep,
            index: j,
            totalSteps: subSteps.length,
            badge: `${spec.badgePrefix}${j + 1}`,
            isSubWorkflow: true,
            isConflictSubWorkflow: Boolean(spec.isConflictSubWorkflow),
            isMergedSubWorkflow: Boolean(spec.isMergedSubWorkflow),
            isActionFailureSubWorkflow: Boolean(
              spec.isActionFailureSubWorkflow,
            ),
            parentLocalKey: stepKey,
            summary: subSummary,
          },
        });

        edges.push(
          createEdge({
            source: prevBranchNodeId,
            target: subId,
            type: spec.sequenceEdgeType,
          }),
        );

        const subBottomY = appendSubStepAttachmentNodes({
          nodes,
          edges,
          subId,
          subStep,
          parentLocalKey: stepKey,
          parentStepIndex: i,
          cursorX: branchCursorX,
          topY: sideCursorY,
          isGithub,
          layout,
        });

        branchRowBottomY = Math.max(branchRowBottomY, subBottomY);
        prevBranchNodeId = subId;
        branchCursorX += layout.reviewStepWidth + layout.branchHorizontalGap;
      }

      const branchAddY =
        sideCursorY +
        Math.round((layout.reviewTriggerHeight - layout.addNodeSize) / 2);
      nodes.push({
        id: spec.addId,
        type: WORKFLOW_NODE_TYPE.ADD_NODE,
        position: { x: branchCursorX, y: branchAddY },
        width: layout.addNodeSize,
        height: layout.addNodeSize,
        data: {
          target: {
            kind: spec.addTargetKind,
            parentLocalKey: stepKey,
          },
          ariaLabel: spec.addAriaLabel,
          testId: spec.addTestId,
          orientation: WORKFLOW_ADD_ORIENTATION.HORIZONTAL,
        },
      });
      edges.push(
        createEdge({
          source: prevBranchNodeId,
          target: spec.addId,
          type: WORKFLOW_EDGE_TYPE.ADD,
          sourceHandle: WORKFLOW_HANDLE.RIGHT,
          targetHandle: WORKFLOW_HANDLE.LEFT,
          dashed: true,
        }),
      );

      rowBottomY = Math.max(rowBottomY, branchRowBottomY);
      sideCursorY = branchRowBottomY + layout.branchVerticalGap;
    }

    // 2c-bis. PR Manual Sub-Workflow branches
    const manualSubWorkflows =
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST &&
      Array.isArray(step.manualSubWorkflows)
        ? step.manualSubWorkflows
        : [];
    const requireManualNames = manualSubWorkflows.length > 1;
    for (let m = 0; m < manualSubWorkflows.length; m += 1) {
      const manualWf = manualSubWorkflows[m];
      const manualKey = manualWf.localKey ?? m;
      const manualSteps = Array.isArray(manualWf.steps) ? manualWf.steps : [];
      const manualName = String(manualWf.name ?? "").trim();
      const triggerId = manualTriggerNodeId(stepKey, manualKey);
      nodes.push({
        id: triggerId,
        type: WORKFLOW_NODE_TYPE.MANUAL_TRIGGER,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.reviewTriggerWidth,
        height: layout.reviewTriggerHeight,
        data: {
          parentLocalKey: stepKey,
          parentStepIndex: i,
          manualLocalKey: manualKey,
          manualIndex: m,
          manualSubWorkflow: manualWf,
          subStepCount: manualSteps.length,
          nameRequired: requireManualNames,
          isValid: !requireManualNames || manualName.length > 0,
        },
      });
      edges.push(
        createEdge({
          source: nodeId,
          target: triggerId,
          type: WORKFLOW_EDGE_TYPE.MANUAL_BRANCH,
        }),
      );

      let prevManualNodeId = triggerId;
      let manualCursorX =
        sideStartX + layout.reviewTriggerWidth + layout.branchHorizontalGap;
      let manualRowBottomY = sideCursorY + layout.reviewTriggerHeight;

      for (let j = 0; j < manualSteps.length; j += 1) {
        const subStep = manualSteps[j];
        const subKey = subStep.localKey ?? j;
        const subId = manualStepNodeId(stepKey, manualKey, subKey);
        const subSummary = summarizeWorkflowStep(subStep, { project, context });

        nodes.push({
          id: subId,
          type: WORKFLOW_NODE_TYPE.STEP,
          position: { x: manualCursorX, y: sideCursorY },
          width: layout.reviewStepWidth,
          height: layout.reviewStepHeight,
          data: {
            step: subStep,
            index: j,
            totalSteps: manualSteps.length,
            badge: `M${j + 1}`,
            isSubWorkflow: true,
            isManualSubWorkflow: true,
            parentLocalKey: stepKey,
            manualLocalKey: manualKey,
            summary: subSummary,
          },
        });

        edges.push(
          createEdge({
            source: prevManualNodeId,
            target: subId,
            type: WORKFLOW_EDGE_TYPE.MANUAL_SEQUENCE,
          }),
        );

        const subBottomY = appendSubStepAttachmentNodes({
          nodes,
          edges,
          subId,
          subStep,
          parentLocalKey: stepKey,
          parentStepIndex: i,
          manualLocalKey: manualKey,
          cursorX: manualCursorX,
          topY: sideCursorY,
          isGithub,
          layout,
        });

        manualRowBottomY = Math.max(manualRowBottomY, subBottomY);
        prevManualNodeId = subId;
        manualCursorX += layout.reviewStepWidth + layout.branchHorizontalGap;
      }

      const manualAddId = addManualNodeId(stepKey, manualKey);
      const manualAddY =
        sideCursorY +
        Math.round((layout.reviewTriggerHeight - layout.addNodeSize) / 2);
      nodes.push({
        id: manualAddId,
        type: WORKFLOW_NODE_TYPE.ADD_NODE,
        position: { x: manualCursorX, y: manualAddY },
        width: layout.addNodeSize,
        height: layout.addNodeSize,
        data: {
          target: {
            kind: ADD_TARGET_KIND.MANUAL_END,
            parentLocalKey: stepKey,
            manualLocalKey: manualKey,
          },
          ariaLabel: `Add manual sub-workflow step to ${manualName || "Manual Sub-Workflow"}`,
          testId: "workflow-add-node-manual",
          stepLocalKey: manualKey,
          stepIndex: m,
          orientation: WORKFLOW_ADD_ORIENTATION.HORIZONTAL,
        },
      });
      edges.push(
        createEdge({
          source: prevManualNodeId,
          target: manualAddId,
          type: WORKFLOW_EDGE_TYPE.ADD,
          sourceHandle: WORKFLOW_HANDLE.RIGHT,
          targetHandle: WORKFLOW_HANDLE.LEFT,
          dashed: true,
        }),
      );

      rowBottomY = Math.max(rowBottomY, manualRowBottomY);
      sideCursorY = manualRowBottomY + layout.branchVerticalGap;
    }

    // 2c-ter. Script Failure Sub-Workflow branch
    if (hasVisibleFailureSubWorkflow(step)) {
      const failureSteps = Array.isArray(step.failureSubWorkflow)
        ? step.failureSubWorkflow
        : [];
      const triggerId = failureTriggerNodeId(stepKey);
      const { value: retryLimit, error: retryError } = parseScriptRetryLimit(
        step.retryLimit,
      );
      nodes.push({
        id: triggerId,
        type: WORKFLOW_NODE_TYPE.FAILURE_TRIGGER,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.reviewTriggerWidth,
        height: layout.reviewTriggerHeight,
        data: {
          parentLocalKey: stepKey,
          parentStepIndex: i,
          step,
          subStepCount: failureSteps.length,
          retryLimit,
          isValid: retryError === null,
        },
      });
      edges.push(
        createEdge({
          source: nodeId,
          target: triggerId,
          type: WORKFLOW_EDGE_TYPE.FAILURE_BRANCH,
        }),
      );

      let prevFailureNodeId = triggerId;
      let failureCursorX =
        sideStartX + layout.reviewTriggerWidth + layout.branchHorizontalGap;
      let failureRowBottomY = sideCursorY + layout.reviewTriggerHeight;

      for (let j = 0; j < failureSteps.length; j += 1) {
        const subStep = failureSteps[j];
        const subKey = subStep.localKey ?? j;
        const subId = failureStepNodeId(stepKey, subKey);
        const subSummary = summarizeWorkflowStep(subStep, { project, context });

        nodes.push({
          id: subId,
          type: WORKFLOW_NODE_TYPE.STEP,
          position: { x: failureCursorX, y: sideCursorY },
          width: layout.reviewStepWidth,
          height: layout.reviewStepHeight,
          data: {
            step: subStep,
            index: j,
            totalSteps: failureSteps.length,
            badge: `F${j + 1}`,
            isSubWorkflow: true,
            isFailureSubWorkflow: true,
            parentLocalKey: stepKey,
            summary: subSummary,
          },
        });

        edges.push(
          createEdge({
            source: prevFailureNodeId,
            target: subId,
            type: WORKFLOW_EDGE_TYPE.FAILURE_SEQUENCE,
          }),
        );

        const subBottomY = appendSubStepAttachmentNodes({
          nodes,
          edges,
          subId,
          subStep,
          parentLocalKey: stepKey,
          parentStepIndex: i,
          cursorX: failureCursorX,
          topY: sideCursorY,
          isGithub,
          layout,
        });

        failureRowBottomY = Math.max(failureRowBottomY, subBottomY);
        prevFailureNodeId = subId;
        failureCursorX += layout.reviewStepWidth + layout.branchHorizontalGap;
      }

      const failureAddId = addFailureNodeId(stepKey);
      const failureAddY =
        sideCursorY +
        Math.round((layout.reviewTriggerHeight - layout.addNodeSize) / 2);
      nodes.push({
        id: failureAddId,
        type: WORKFLOW_NODE_TYPE.ADD_NODE,
        position: { x: failureCursorX, y: failureAddY },
        width: layout.addNodeSize,
        height: layout.addNodeSize,
        data: {
          target: {
            kind: ADD_TARGET_KIND.FAILURE_END,
            parentLocalKey: stepKey,
          },
          ariaLabel: `Add failure sub-workflow step to ${summary.title}`,
          testId: "workflow-add-node-failure",
          orientation: WORKFLOW_ADD_ORIENTATION.HORIZONTAL,
        },
      });
      edges.push(
        createEdge({
          source: prevFailureNodeId,
          target: failureAddId,
          type: WORKFLOW_EDGE_TYPE.ADD,
          sourceHandle: WORKFLOW_HANDLE.RIGHT,
          targetHandle: WORKFLOW_HANDLE.LEFT,
          dashed: true,
        }),
      );

      rowBottomY = Math.max(rowBottomY, failureRowBottomY);
      sideCursorY = failureRowBottomY + layout.branchVerticalGap;
    }

    // 2d. Round plus-button node connected to this step (for attachments & insert-after)
    const stepAddId = addStepNodeId(stepKey);
    const stepAddY =
      sideCursorY === currentY
        ? currentY + Math.round((layout.stepHeight - layout.addNodeSize) / 2)
        : sideCursorY;
    nodes.push({
      id: stepAddId,
      type: WORKFLOW_NODE_TYPE.ADD_NODE,
      position: { x: sideStartX, y: stepAddY },
      width: layout.addNodeSize,
      height: layout.addNodeSize,
      data: {
        target: {
          kind: ADD_TARGET_KIND.STEP,
          stepLocalKey: stepKey,
          stepIndex: i,
        },
        ariaLabel: `Add element to ${summary.title}`,
        testId: "workflow-add-node-step",
        stepLocalKey: stepKey,
        stepIndex: i,
        orientation: WORKFLOW_ADD_ORIENTATION.HORIZONTAL,
      },
    });
    edges.push(
      createEdge({
        source: nodeId,
        target: stepAddId,
        type: WORKFLOW_EDGE_TYPE.ADD,
        sourceHandle: WORKFLOW_HANDLE.RIGHT,
        targetHandle: WORKFLOW_HANDLE.LEFT,
        dashed: true,
      }),
    );

    rowBottomY = Math.max(rowBottomY, stepAddY + layout.addNodeSize);
    prevMainNodeId = nodeId;
    currentY = rowBottomY + layout.verticalGap;
  }

  // 3. Trailing round plus-button node at bottom of main pipeline
  const mainAddX =
    layout.mainX + Math.round((layout.stepWidth - layout.addNodeSize) / 2);
  const mainAddY = currentY - layout.verticalGap + layout.addVerticalGap;
  nodes.push({
    id: ADD_MAIN_NODE_ID,
    type: WORKFLOW_NODE_TYPE.ADD_NODE,
    position: { x: mainAddX, y: mainAddY },
    width: layout.addNodeSize,
    height: layout.addNodeSize,
    data: {
      target: {
        kind: ADD_TARGET_KIND.MAIN_END,
      },
      ariaLabel: "Add workflow step",
      testId: "workflow-add-node-main",
      orientation: WORKFLOW_ADD_ORIENTATION.VERTICAL,
    },
  });
  edges.push(
    createEdge({
      source: prevMainNodeId,
      target: ADD_MAIN_NODE_ID,
      type: WORKFLOW_EDGE_TYPE.ADD,
      sourceHandle: WORKFLOW_HANDLE.BOTTOM,
      targetHandle: WORKFLOW_HANDLE.TOP,
      dashed: true,
    }),
  );

  return { nodes, edges };
}

function buildStepOptions({
  includeCreatePr,
  includePrSubWorkflowSteps = true,
  mergedOnly = false,
  project = null,
  context = {},
  kind = includeCreatePr ? ADD_ELEMENT_KIND.STEP : ADD_ELEMENT_KIND.REVIEW_STEP,
}: {
  includeCreatePr: boolean;
  includePrSubWorkflowSteps?: boolean;
  mergedOnly?: boolean;
  project?: WorkflowProjectLike;
  context?: WorkflowStepContext;
  kind?: string;
}): StepAddOption[] {
  return buildStepAddOptions({
    includeCreatePr,
    includePrSubWorkflowSteps,
    mergedOnly,
    project,
    context,
    kind,
  });
}

export interface AddAttachmentOption {
  id: string;
  kind: AddElementKind;
  label: string;
  description: string;
  badgeVariant: BadgeVariant | (string & {});
}

export interface AddableOptionsResult {
  title: string;
  description: string;
  stepOptions: StepAddOption[];
  attachmentOptions: AddAttachmentOption[];
}

/**
 * Computes valid addable options for a given plus-button target.
 */
export function getAddableOptionsForTarget({
  target,
  form,
  project = null,
  context = {},
}: {
  target: WorkflowAddTarget | null | undefined;
  form: WorkflowFormLike | null | undefined;
  project?: WorkflowProjectLike;
  context?: WorkflowStepContext;
}): AddableOptionsResult {
  if (!target) {
    return {
      title: "Add Element",
      description: "",
      stepOptions: [],
      attachmentOptions: [],
    };
  }

  const steps: readonly WorkflowStepAny[] = Array.isArray(form?.steps)
    ? form.steps
    : [];

  if (target.kind === ADD_TARGET_KIND.MAIN_END) {
    return {
      title: "Add Workflow Step",
      description: "Choose a step to append to the end of the pipeline.",
      stepOptions: buildStepOptions({
        includeCreatePr: true,
        project,
        context,
      }),
      attachmentOptions: [],
    };
  }

  if (target.kind === ADD_TARGET_KIND.REVIEW_END) {
    const parentStep = steps.find((s) => s.localKey === target.parentLocalKey);
    const parentTitle = parentStep
      ? summarizeWorkflowStep(parentStep, { project, context }).title
      : "Pull Request";
    return {
      title: `Add Review Sub-Workflow Step`,
      description: `Choose a step to run when a PR review is received on "${parentTitle}".`,
      stepOptions: buildStepOptions({
        includeCreatePr: false,
        project,
        context,
        kind: ADD_ELEMENT_KIND.REVIEW_STEP,
      }),
      attachmentOptions: [],
    };
  }

  if (target.kind === ADD_TARGET_KIND.CONFLICT_END) {
    const parentStep = steps.find((s) => s.localKey === target.parentLocalKey);
    const parentTitle = parentStep
      ? summarizeWorkflowStep(parentStep, { project, context }).title
      : "Pull Request";
    return {
      title: "Add Conflict Sub-Workflow Step",
      description: `Choose a step to run when merge conflicts are detected on "${parentTitle}".`,
      stepOptions: buildStepOptions({
        includeCreatePr: false,
        project,
        context,
        kind: ADD_ELEMENT_KIND.CONFLICT_STEP,
      }),
      attachmentOptions: [],
    };
  }

  if (target.kind === ADD_TARGET_KIND.MERGED_END) {
    const parentStep = steps.find((s) => s.localKey === target.parentLocalKey);
    const parentTitle = parentStep
      ? summarizeWorkflowStep(parentStep, { project, context }).title
      : "Pull Request";
    return {
      title: "Add Merged Sub-Workflow Step",
      description: `Choose a step to run once "${parentTitle}" is merged.`,
      stepOptions: buildStepOptions({
        includeCreatePr: false,
        mergedOnly: true,
        project,
        context,
        kind: ADD_ELEMENT_KIND.MERGED_STEP,
      }),
      attachmentOptions: [],
    };
  }

  if (target.kind === ADD_TARGET_KIND.ACTION_FAILURE_END) {
    const parentStep = steps.find((s) => s.localKey === target.parentLocalKey);
    const parentTitle = parentStep
      ? summarizeWorkflowStep(parentStep, { project, context }).title
      : "Pull Request";
    return {
      title: "Add GitHub Action Failure Sub-Workflow Step",
      description: `Choose a step to run when a watched GitHub Action fails or is cancelled on "${parentTitle}".`,
      stepOptions: buildStepOptions({
        includeCreatePr: false,
        project,
        context,
        kind: ADD_ELEMENT_KIND.ACTION_FAILURE_STEP,
      }),
      attachmentOptions: [],
    };
  }

  if (target.kind === ADD_TARGET_KIND.MANUAL_END) {
    const parentStep = steps.find((s) => s.localKey === target.parentLocalKey);
    const manualList: readonly ManualSubWorkflowAny[] = Array.isArray(
      parentStep?.manualSubWorkflows,
    )
      ? parentStep.manualSubWorkflows
      : [];
    const manualWf = manualList.find(
      (mw) => mw.localKey === target.manualLocalKey,
    );
    const manualLabel =
      String(manualWf?.name ?? "").trim() || "Manual Sub-Workflow";
    return {
      title: "Add Manual Sub-Workflow Step",
      description: `Choose a step to run when "${manualLabel}" is triggered manually.`,
      stepOptions: buildStepOptions({
        includeCreatePr: false,
        project,
        context,
        kind: ADD_ELEMENT_KIND.MANUAL_STEP,
      }),
      attachmentOptions: [],
    };
  }

  if (target.kind === ADD_TARGET_KIND.FAILURE_END) {
    const parentStep = steps.find((s) => s.localKey === target.parentLocalKey);
    const parentTitle = parentStep
      ? summarizeWorkflowStep(parentStep, { project, context }).title
      : "Script Step";
    return {
      title: "Add Failure Sub-Workflow Step",
      description: `Choose a step to run when "${parentTitle}" fails before retrying.`,
      stepOptions: buildStepOptions({
        includeCreatePr: false,
        includePrSubWorkflowSteps: false,
        project,
        context,
        kind: ADD_ELEMENT_KIND.FAILURE_STEP,
      }),
      attachmentOptions: [],
    };
  }

  if (target.kind === ADD_TARGET_KIND.STEP) {
    const step = steps.find((s) => s.localKey === target.stepLocalKey);
    if (!step) {
      return {
        title: "Add Element",
        description: "",
        stepOptions: [],
        attachmentOptions: [],
      };
    }

    const summary = summarizeWorkflowStep(step, { project, context });
    const attachmentOptions: AddAttachmentOption[] = [];

    if (!step.slackNotification) {
      attachmentOptions.push({
        id: "attach:slack_notification",
        kind: ADD_ELEMENT_KIND.SLACK_NOTIFICATION,
        label: "Slack Notification",
        description: "Send a Slack message when this step completes.",
        badgeVariant: BADGE_VARIANT.NOTIFY,
      });
    }

    if (
      step.stepType !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE &&
      projectSupportsIssueUpdate(project) &&
      !step.issueUpdate
    ) {
      const isGithub = isProjectGithubHosting(project);
      attachmentOptions.push({
        id: "attach:issue_update",
        kind: ADD_ELEMENT_KIND.ISSUE_UPDATE,
        label: isGithub ? "GitHub Issue Update" : "Jira Issue Update",
        description: `Update the linked ${isGithub ? "GitHub" : "Jira"} issue status after this step.`,
        badgeVariant: BADGE_VARIANT.ACCENT,
      });
    }

    if (
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST &&
      !hasVisibleReviewSubWorkflow(step)
    ) {
      attachmentOptions.push({
        id: "attach:review_sub_workflow",
        kind: ADD_ELEMENT_KIND.REVIEW_SUB_WORKFLOW,
        label: "PR Review Sub-Workflow",
        description:
          "Run a sub-workflow branch when reviewers comment or request changes.",
        badgeVariant: BADGE_VARIANT.INFO,
      });
    }

    if (
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST &&
      !hasVisibleConflictSubWorkflow(step)
    ) {
      attachmentOptions.push({
        id: "attach:conflict_sub_workflow",
        kind: ADD_ELEMENT_KIND.CONFLICT_SUB_WORKFLOW,
        label: "Merge Conflict Sub-Workflow",
        description:
          "Run a sub-workflow branch when merge conflicts are detected on the open PR.",
        badgeVariant: BADGE_VARIANT.WARNING,
      });
    }

    if (
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST &&
      !hasVisibleMergedSubWorkflow(step)
    ) {
      attachmentOptions.push({
        id: "attach:merged_sub_workflow",
        kind: ADD_ELEMENT_KIND.MERGED_SUB_WORKFLOW,
        label: "PR Merged Sub-Workflow",
        description:
          "Run a sub-workflow branch once when the pull request is merged.",
        badgeVariant: BADGE_VARIANT.SUCCESS,
      });
    }

    if (
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST &&
      !hasVisibleActionFailureSubWorkflow(step)
    ) {
      attachmentOptions.push({
        id: "attach:action_failure_sub_workflow",
        kind: ADD_ELEMENT_KIND.ACTION_FAILURE_SUB_WORKFLOW,
        label: "GitHub Action Failure Sub-Workflow",
        description:
          "Run a sub-workflow branch when a watched GitHub Action fails or is cancelled.",
        badgeVariant: BADGE_VARIANT.DANGER,
      });
    }

    if (step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST) {
      attachmentOptions.push({
        id: "attach:manual_sub_workflow",
        kind: ADD_ELEMENT_KIND.MANUAL_SUB_WORKFLOW,
        label: "Manual Sub-Workflow",
        description:
          "Add a custom sub-workflow triggered manually from the task timeline with a prompt.",
        badgeVariant: BADGE_VARIANT.ACCENT,
      });
    }

    if (
      isScriptStepType(step.stepType) &&
      !hasVisibleFailureSubWorkflow(step)
    ) {
      attachmentOptions.push({
        id: "attach:failure_sub_workflow",
        kind: ADD_ELEMENT_KIND.FAILURE_SUB_WORKFLOW,
        label: "Failure Sub-Workflow",
        description:
          "Run recovery steps on failure and automatically retry this script step.",
        badgeVariant: BADGE_VARIANT.DANGER,
      });
    }

    return {
      title: `Add to ${summary.title}`,
      description:
        "Attach a side node to this step or insert a new workflow step after it.",
      stepOptions: buildStepOptions({
        includeCreatePr: true,
        project,
        context,
      }),
      attachmentOptions,
    };
  }

  return {
    title: "Add Element",
    description: "",
    stepOptions: [],
    attachmentOptions: [],
  };
}

export interface AddOptionInput {
  kind: string;
  stepType?: string;
}

export interface ApplyAddOptionResult<
  TStep extends WorkflowStepAny = WorkflowStepDraft,
> {
  steps: TStep[];
  selectedNodeId: string | null;
}

/**
 * Applies a confirmed option from the Add Dialog to the workflow steps array.
 * Returns the updated steps array and the node ID to select next.
 */
export function applyAddOption<
  TStep extends WorkflowStepAny = WorkflowStepDraft,
>({
  steps = [],
  target,
  option,
  context = {},
}: {
  steps?: readonly TStep[];
  target: WorkflowAddTarget | null | undefined;
  option: AddOptionInput | null | undefined;
  context?: WorkflowStepContext;
}): ApplyAddOptionResult<TStep> {
  const safeSteps: TStep[] = Array.isArray(steps) ? [...steps] : [];
  if (!target || !option) {
    return { steps: safeSteps, selectedNodeId: null };
  }

  if (option.kind === ADD_ELEMENT_KIND.STEP && option.stepType) {
    const newStep = createWorkflowStep(
      option.stepType,
      context,
    ) as unknown as TStep;
    if (target.kind === ADD_TARGET_KIND.STEP) {
      const idx = safeSteps.findIndex(
        (s) => s.localKey === target.stepLocalKey,
      );
      if (idx >= 0) {
        safeSteps.splice(idx + 1, 0, newStep);
        return {
          steps: safeSteps,
          selectedNodeId: stepNodeId(newStep.localKey ?? idx + 1),
        };
      }
    }
    safeSteps.push(newStep);
    return {
      steps: safeSteps,
      selectedNodeId: stepNodeId(newStep.localKey ?? safeSteps.length - 1),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.REVIEW_STEP && option.stepType) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE ||
      target.kind !== ADD_TARGET_KIND.REVIEW_END
    ) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const parentIdx = safeSteps.findIndex(
      (s) => s.localKey === target.parentLocalKey,
    );
    if (parentIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const parent = safeSteps[parentIdx];
    const newSubStep = createWorkflowStep(option.stepType, context);
    safeSteps[parentIdx] = {
      ...parent,
      reviewSubWorkflowEnabled: true,
      reviewSubWorkflow: [...(parent.reviewSubWorkflow ?? []), newSubStep],
    };
    return {
      steps: safeSteps,
      selectedNodeId: reviewStepNodeId(
        parent.localKey ?? parentIdx,
        newSubStep.localKey,
      ),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.CONFLICT_STEP && option.stepType) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE ||
      target.kind !== ADD_TARGET_KIND.CONFLICT_END
    ) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const parentIdx = safeSteps.findIndex(
      (s) => s.localKey === target.parentLocalKey,
    );
    if (parentIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const parent = safeSteps[parentIdx];
    const newSubStep = createWorkflowStep(option.stepType, context);
    safeSteps[parentIdx] = {
      ...parent,
      conflictSubWorkflowEnabled: true,
      conflictSubWorkflow: [...(parent.conflictSubWorkflow ?? []), newSubStep],
    };
    return {
      steps: safeSteps,
      selectedNodeId: conflictStepNodeId(
        parent.localKey ?? parentIdx,
        newSubStep.localKey,
      ),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.MERGED_STEP && option.stepType) {
    if (
      !MERGED_SUB_WORKFLOW_ALLOWED_STEP_TYPES.has(option.stepType) ||
      target.kind !== ADD_TARGET_KIND.MERGED_END
    ) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const parentIdx = safeSteps.findIndex(
      (s) => s.localKey === target.parentLocalKey,
    );
    if (parentIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const parent = safeSteps[parentIdx];
    const newSubStep = createWorkflowStep(option.stepType, context);
    safeSteps[parentIdx] = {
      ...parent,
      mergedSubWorkflowEnabled: true,
      mergedSubWorkflow: [...(parent.mergedSubWorkflow ?? []), newSubStep],
    };
    return {
      steps: safeSteps,
      selectedNodeId: mergedStepNodeId(
        parent.localKey ?? parentIdx,
        newSubStep.localKey,
      ),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.ACTION_FAILURE_STEP && option.stepType) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE ||
      target.kind !== ADD_TARGET_KIND.ACTION_FAILURE_END
    ) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const parentIdx = safeSteps.findIndex(
      (s) => s.localKey === target.parentLocalKey,
    );
    if (parentIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const parent = safeSteps[parentIdx];
    const currentAf: ActionFailureSubWorkflowAny =
      parent.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow();
    const newSubStep = createWorkflowStep(option.stepType, context);
    safeSteps[parentIdx] = {
      ...parent,
      actionFailureSubWorkflow: {
        ...currentAf,
        steps: [...(currentAf.steps ?? []), newSubStep],
      },
    };
    return {
      steps: safeSteps,
      selectedNodeId: actionFailureStepNodeId(
        parent.localKey ?? parentIdx,
        newSubStep.localKey,
      ),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.MANUAL_STEP && option.stepType) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE ||
      target.kind !== ADD_TARGET_KIND.MANUAL_END
    ) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const parentIdx = safeSteps.findIndex(
      (s) => s.localKey === target.parentLocalKey,
    );
    if (parentIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const parent = safeSteps[parentIdx];
    const manualList = Array.isArray(parent.manualSubWorkflows)
      ? parent.manualSubWorkflows
      : [];
    const manualIdx = manualList.findIndex(
      (mw) => mw.localKey === target.manualLocalKey,
    );
    if (manualIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const newSubStep = createWorkflowStep(option.stepType, context);
    const nextManuals = manualList.map((mw, idx) =>
      idx === manualIdx
        ? { ...mw, steps: [...(mw.steps ?? []), newSubStep] }
        : mw,
    );
    safeSteps[parentIdx] = {
      ...parent,
      manualSubWorkflows: nextManuals,
    };
    return {
      steps: safeSteps,
      selectedNodeId: manualStepNodeId(
        parent.localKey ?? parentIdx,
        manualList[manualIdx].localKey ?? manualIdx,
        newSubStep.localKey,
      ),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.FAILURE_STEP && option.stepType) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION ||
      target.kind !== ADD_TARGET_KIND.FAILURE_END
    ) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const parentIdx = safeSteps.findIndex(
      (s) => s.localKey === target.parentLocalKey,
    );
    if (parentIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const parent = safeSteps[parentIdx];
    if (!isScriptStepType(parent.stepType)) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const newSubStep = createWorkflowStep(option.stepType, context);
    safeSteps[parentIdx] = {
      ...parent,
      failureSubWorkflowEnabled: true,
      failureSubWorkflow: [...(parent.failureSubWorkflow ?? []), newSubStep],
    };
    return {
      steps: safeSteps,
      selectedNodeId: failureStepNodeId(
        parent.localKey ?? parentIdx,
        newSubStep.localKey,
      ),
    };
  }

  if (target.kind === ADD_TARGET_KIND.STEP) {
    const idx = safeSteps.findIndex((s) => s.localKey === target.stepLocalKey);
    if (idx < 0) return { steps: safeSteps, selectedNodeId: null };
    const step = safeSteps[idx];
    const stepKey = step.localKey ?? idx;

    if (option.kind === ADD_ELEMENT_KIND.SLACK_NOTIFICATION) {
      safeSteps[idx] = {
        ...step,
        slackNotification: makeSlackNotification(),
      };
      return { steps: safeSteps, selectedNodeId: slackNodeId(stepKey) };
    }

    if (
      option.kind === ADD_ELEMENT_KIND.ISSUE_UPDATE &&
      step.stepType !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE
    ) {
      safeSteps[idx] = {
        ...step,
        issueUpdate: makeIssueUpdate(),
      };
      return {
        steps: safeSteps,
        selectedNodeId: issueUpdateNodeId(stepKey),
      };
    }

    if (
      option.kind === ADD_ELEMENT_KIND.REVIEW_SUB_WORKFLOW &&
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST
    ) {
      safeSteps[idx] = {
        ...step,
        reviewSubWorkflowEnabled: true,
      };
      return {
        steps: safeSteps,
        selectedNodeId: reviewTriggerNodeId(stepKey),
      };
    }

    if (
      option.kind === ADD_ELEMENT_KIND.CONFLICT_SUB_WORKFLOW &&
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST
    ) {
      safeSteps[idx] = {
        ...step,
        conflictSubWorkflowEnabled: true,
      };
      return {
        steps: safeSteps,
        selectedNodeId: conflictTriggerNodeId(stepKey),
      };
    }

    if (
      option.kind === ADD_ELEMENT_KIND.MERGED_SUB_WORKFLOW &&
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST
    ) {
      safeSteps[idx] = {
        ...step,
        mergedSubWorkflowEnabled: true,
      };
      return {
        steps: safeSteps,
        selectedNodeId: mergedTriggerNodeId(stepKey),
      };
    }

    if (
      option.kind === ADD_ELEMENT_KIND.ACTION_FAILURE_SUB_WORKFLOW &&
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST
    ) {
      safeSteps[idx] = {
        ...step,
        actionFailureSubWorkflow:
          step.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow(),
      };
      return {
        steps: safeSteps,
        selectedNodeId: actionFailureTriggerNodeId(stepKey),
      };
    }

    if (
      option.kind === ADD_ELEMENT_KIND.MANUAL_SUB_WORKFLOW &&
      step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST
    ) {
      const newManual = makeManualSubWorkflow(null, context);
      safeSteps[idx] = {
        ...step,
        manualSubWorkflows: [...(step.manualSubWorkflows ?? []), newManual],
      };
      return {
        steps: safeSteps,
        selectedNodeId: manualTriggerNodeId(stepKey, newManual.localKey),
      };
    }

    if (
      option.kind === ADD_ELEMENT_KIND.FAILURE_SUB_WORKFLOW &&
      isScriptStepType(step.stepType)
    ) {
      safeSteps[idx] = {
        ...step,
        failureSubWorkflowEnabled: true,
      };
      return {
        steps: safeSteps,
        selectedNodeId: failureTriggerNodeId(stepKey),
      };
    }
  }

  return { steps: safeSteps, selectedNodeId: null };
}

export type SelectedNode =
  | { kind: typeof SELECTED_NODE_KIND.WORKTREE; nodeId: string }
  | {
      kind: typeof SELECTED_NODE_KIND.STEP;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.SLACK;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
      subStepIndex: number | null;
      parentStep?: WorkflowStepAny;
      parentIndex?: number;
      manualSubWorkflow?: ManualSubWorkflowAny;
      manualIndex?: number;
      isConflictSubWorkflow?: boolean;
      isMergedSubWorkflow?: boolean;
      isActionFailureSubWorkflow?: boolean;
      isFailureSubWorkflow?: boolean;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.ISSUE_UPDATE;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
      subStepIndex: number | null;
      parentStep?: WorkflowStepAny;
      parentIndex?: number;
      manualSubWorkflow?: ManualSubWorkflowAny;
      manualIndex?: number;
      isConflictSubWorkflow?: boolean;
      isMergedSubWorkflow?: boolean;
      isActionFailureSubWorkflow?: boolean;
      isFailureSubWorkflow?: boolean;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.REVIEW_TRIGGER;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.REVIEW_STEP;
      nodeId: string;
      parentStep: WorkflowStepAny;
      parentIndex: number;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.CONFLICT_TRIGGER;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.CONFLICT_STEP;
      nodeId: string;
      parentStep: WorkflowStepAny;
      parentIndex: number;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.MERGED_TRIGGER;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.MERGED_STEP;
      nodeId: string;
      parentStep: WorkflowStepAny;
      parentIndex: number;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.ACTION_FAILURE_TRIGGER;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.ACTION_FAILURE_STEP;
      nodeId: string;
      parentStep: WorkflowStepAny;
      parentIndex: number;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.MANUAL_TRIGGER;
      nodeId: string;
      parentStep: WorkflowStepAny;
      parentIndex: number;
      manualSubWorkflow: ManualSubWorkflowAny;
      manualIndex: number;
      totalManualSubWorkflows: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.MANUAL_STEP;
      nodeId: string;
      parentStep: WorkflowStepAny;
      parentIndex: number;
      manualSubWorkflow: ManualSubWorkflowAny;
      manualIndex: number;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.FAILURE_TRIGGER;
      nodeId: string;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.FAILURE_STEP;
      nodeId: string;
      parentStep: WorkflowStepAny;
      parentIndex: number;
      step: WorkflowStepAny;
      index: number;
    };

/**
 * Resolves a selectedNodeId to its underlying entity in `form`.
 */
export function resolveSelectedNode(
  form: WorkflowFormLike | null | undefined,
  selectedNodeId: string | null | undefined,
): SelectedNode | null {
  if (!selectedNodeId) return null;
  if (selectedNodeId === WORKTREE_NODE_ID) {
    return { kind: SELECTED_NODE_KIND.WORKTREE, nodeId: WORKTREE_NODE_ID };
  }

  const steps: readonly WorkflowStepAny[] = Array.isArray(form?.steps)
    ? form.steps
    : [];

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const stepKey = step.localKey ?? i;
    if (selectedNodeId === stepNodeId(stepKey)) {
      return {
        kind: SELECTED_NODE_KIND.STEP,
        nodeId: selectedNodeId,
        step,
        index: i,
      };
    }
    if (step.slackNotification && selectedNodeId === slackNodeId(stepKey)) {
      return {
        kind: SELECTED_NODE_KIND.SLACK,
        nodeId: selectedNodeId,
        step,
        index: i,
        subStepIndex: null,
      };
    }
    if (step.issueUpdate && selectedNodeId === issueUpdateNodeId(stepKey)) {
      return {
        kind: SELECTED_NODE_KIND.ISSUE_UPDATE,
        nodeId: selectedNodeId,
        step,
        index: i,
        subStepIndex: null,
      };
    }
    if (
      hasVisibleReviewSubWorkflow(step) &&
      selectedNodeId === reviewTriggerNodeId(stepKey)
    ) {
      return {
        kind: SELECTED_NODE_KIND.REVIEW_TRIGGER,
        nodeId: selectedNodeId,
        step,
        index: i,
      };
    }
    const subSteps = Array.isArray(step.reviewSubWorkflow)
      ? step.reviewSubWorkflow
      : [];
    for (let j = 0; j < subSteps.length; j += 1) {
      const subStep = subSteps[j];
      const subKey = subStep.localKey ?? j;
      if (selectedNodeId === reviewStepNodeId(stepKey, subKey)) {
        return {
          kind: SELECTED_NODE_KIND.REVIEW_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (subStep.slackNotification && selectedNodeId === slackNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.SLACK,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
      if (subStep.issueUpdate && selectedNodeId === issueUpdateNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.ISSUE_UPDATE,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
    }

    if (
      hasVisibleConflictSubWorkflow(step) &&
      selectedNodeId === conflictTriggerNodeId(stepKey)
    ) {
      return {
        kind: SELECTED_NODE_KIND.CONFLICT_TRIGGER,
        nodeId: selectedNodeId,
        step,
        index: i,
      };
    }
    const conflictSteps = Array.isArray(step.conflictSubWorkflow)
      ? step.conflictSubWorkflow
      : [];
    for (let j = 0; j < conflictSteps.length; j += 1) {
      const subStep = conflictSteps[j];
      const subKey = subStep.localKey ?? j;
      if (selectedNodeId === conflictStepNodeId(stepKey, subKey)) {
        return {
          kind: SELECTED_NODE_KIND.CONFLICT_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (subStep.slackNotification && selectedNodeId === slackNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.SLACK,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          isConflictSubWorkflow: true,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
      if (subStep.issueUpdate && selectedNodeId === issueUpdateNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.ISSUE_UPDATE,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          isConflictSubWorkflow: true,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
    }

    if (
      hasVisibleMergedSubWorkflow(step) &&
      selectedNodeId === mergedTriggerNodeId(stepKey)
    ) {
      return {
        kind: SELECTED_NODE_KIND.MERGED_TRIGGER,
        nodeId: selectedNodeId,
        step,
        index: i,
      };
    }
    const mergedSteps = Array.isArray(step.mergedSubWorkflow)
      ? step.mergedSubWorkflow
      : [];
    for (let j = 0; j < mergedSteps.length; j += 1) {
      const subStep = mergedSteps[j];
      const subKey = subStep.localKey ?? j;
      if (selectedNodeId === mergedStepNodeId(stepKey, subKey)) {
        return {
          kind: SELECTED_NODE_KIND.MERGED_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (subStep.slackNotification && selectedNodeId === slackNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.SLACK,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          isMergedSubWorkflow: true,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
      if (subStep.issueUpdate && selectedNodeId === issueUpdateNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.ISSUE_UPDATE,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          isMergedSubWorkflow: true,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
    }

    if (
      hasVisibleActionFailureSubWorkflow(step) &&
      selectedNodeId === actionFailureTriggerNodeId(stepKey)
    ) {
      return {
        kind: SELECTED_NODE_KIND.ACTION_FAILURE_TRIGGER,
        nodeId: selectedNodeId,
        step,
        index: i,
      };
    }
    const actionFailureSteps = Array.isArray(
      step.actionFailureSubWorkflow?.steps,
    )
      ? step.actionFailureSubWorkflow.steps
      : [];
    for (let j = 0; j < actionFailureSteps.length; j += 1) {
      const subStep = actionFailureSteps[j];
      const subKey = subStep.localKey ?? j;
      if (selectedNodeId === actionFailureStepNodeId(stepKey, subKey)) {
        return {
          kind: SELECTED_NODE_KIND.ACTION_FAILURE_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (subStep.slackNotification && selectedNodeId === slackNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.SLACK,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          isActionFailureSubWorkflow: true,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
      if (subStep.issueUpdate && selectedNodeId === issueUpdateNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.ISSUE_UPDATE,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          isActionFailureSubWorkflow: true,
          step: subStep,
          index: j,
          subStepIndex: j,
        };
      }
    }

    const manualSubWorkflows = Array.isArray(step.manualSubWorkflows)
      ? step.manualSubWorkflows
      : [];
    for (let m = 0; m < manualSubWorkflows.length; m += 1) {
      const manualWf = manualSubWorkflows[m];
      const manualKey = manualWf.localKey ?? m;
      if (selectedNodeId === manualTriggerNodeId(stepKey, manualKey)) {
        return {
          kind: SELECTED_NODE_KIND.MANUAL_TRIGGER,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          manualSubWorkflow: manualWf,
          manualIndex: m,
          totalManualSubWorkflows: manualSubWorkflows.length,
        };
      }
      const manualSteps = Array.isArray(manualWf.steps) ? manualWf.steps : [];
      for (let j = 0; j < manualSteps.length; j += 1) {
        const subStep = manualSteps[j];
        const subKey = subStep.localKey ?? j;
        if (selectedNodeId === manualStepNodeId(stepKey, manualKey, subKey)) {
          return {
            kind: SELECTED_NODE_KIND.MANUAL_STEP,
            nodeId: selectedNodeId,
            parentStep: step,
            parentIndex: i,
            manualSubWorkflow: manualWf,
            manualIndex: m,
            step: subStep,
            index: j,
          };
        }
        if (
          subStep.slackNotification &&
          selectedNodeId === slackNodeId(subKey)
        ) {
          return {
            kind: SELECTED_NODE_KIND.SLACK,
            nodeId: selectedNodeId,
            parentStep: step,
            parentIndex: i,
            manualSubWorkflow: manualWf,
            manualIndex: m,
            step: subStep,
            index: j,
            subStepIndex: j,
          };
        }
        if (
          subStep.issueUpdate &&
          selectedNodeId === issueUpdateNodeId(subKey)
        ) {
          return {
            kind: SELECTED_NODE_KIND.ISSUE_UPDATE,
            nodeId: selectedNodeId,
            parentStep: step,
            parentIndex: i,
            manualSubWorkflow: manualWf,
            manualIndex: m,
            step: subStep,
            index: j,
            subStepIndex: j,
          };
        }
      }
    }
    if (
      hasVisibleFailureSubWorkflow(step) &&
      selectedNodeId === failureTriggerNodeId(stepKey)
    ) {
      return {
        kind: SELECTED_NODE_KIND.FAILURE_TRIGGER,
        nodeId: selectedNodeId,
        step,
        index: i,
      };
    }
    const failureSteps = Array.isArray(step.failureSubWorkflow)
      ? step.failureSubWorkflow
      : [];
    for (let j = 0; j < failureSteps.length; j += 1) {
      const subStep = failureSteps[j];
      const subKey = subStep.localKey ?? j;
      if (selectedNodeId === failureStepNodeId(stepKey, subKey)) {
        return {
          kind: SELECTED_NODE_KIND.FAILURE_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (subStep.slackNotification && selectedNodeId === slackNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.SLACK,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
          subStepIndex: j,
          isFailureSubWorkflow: true,
        };
      }
      if (subStep.issueUpdate && selectedNodeId === issueUpdateNodeId(subKey)) {
        return {
          kind: SELECTED_NODE_KIND.ISSUE_UPDATE,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
          subStepIndex: j,
          isFailureSubWorkflow: true,
        };
      }
    }
  }

  return null;
}

/**
 * Returns the display title for a resolved selected workflow node.
 */
export function getSelectedNodeTitle(
  selected: SelectedNode | null | undefined,
  {
    project = null,
    context = {},
  }: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
): string {
  if (!selected) return "";
  switch (selected.kind) {
    case SELECTED_NODE_KIND.WORKTREE:
      return "Create Worktree";
    case SELECTED_NODE_KIND.STEP:
    case SELECTED_NODE_KIND.REVIEW_STEP:
    case SELECTED_NODE_KIND.CONFLICT_STEP:
    case SELECTED_NODE_KIND.MERGED_STEP:
    case SELECTED_NODE_KIND.ACTION_FAILURE_STEP:
    case SELECTED_NODE_KIND.MANUAL_STEP:
    case SELECTED_NODE_KIND.FAILURE_STEP:
      return summarizeWorkflowStep(selected.step, { project, context }).title;
    case SELECTED_NODE_KIND.SLACK:
      return "Slack Notification";
    case SELECTED_NODE_KIND.ISSUE_UPDATE:
      return "Issue Update";
    case SELECTED_NODE_KIND.REVIEW_TRIGGER:
      return "PR Review Sub-Workflow";
    case SELECTED_NODE_KIND.FAILURE_TRIGGER:
      return "Failure Sub-Workflow";
    case SELECTED_NODE_KIND.CONFLICT_TRIGGER:
      return "Merge Conflict Sub-Workflow";
    case SELECTED_NODE_KIND.MERGED_TRIGGER:
      return "PR Merged Sub-Workflow";
    case SELECTED_NODE_KIND.ACTION_FAILURE_TRIGGER:
      return "GitHub Action Failure Sub-Workflow";
    case SELECTED_NODE_KIND.MANUAL_TRIGGER:
      return (
        String(selected.manualSubWorkflow?.name ?? "").trim() ||
        "Manual Sub-Workflow"
      );
    default:
      return "Configure Node";
  }
}

export type StepPatch = Record<string, unknown>;

/**
 * Pure step-list mutation helpers for workflow editing.
 */
export function updateStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  index: number,
  patch: StepPatch,
): TStep[] {
  return steps.map((s, i) => (i === index ? ({ ...s, ...patch } as TStep) : s));
}

export function removeStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  index: number,
): TStep[] {
  return steps.filter((_, i) => i !== index);
}

export function updateReviewStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  patch: StepPatch,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.reviewSubWorkflow)
      ? s.reviewSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, reviewSubWorkflow: nextSub };
  });
}

export function moveReviewStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  delta: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      reviewSubWorkflow: moveStepInList(
        s.reviewSubWorkflow ?? [],
        subIndex,
        delta,
      ),
    };
  });
}

export function removeReviewStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.reviewSubWorkflow)
      ? s.reviewSubWorkflow
      : [];
    return {
      ...s,
      reviewSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

export function removeReviewSubWorkflowInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      reviewSubWorkflow: [],
      reviewSubWorkflowEnabled: false,
    };
  });
}

export function updateConflictStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  patch: StepPatch,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.conflictSubWorkflow)
      ? s.conflictSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, conflictSubWorkflow: nextSub };
  });
}

export function moveConflictStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  delta: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      conflictSubWorkflow: moveStepInList(
        s.conflictSubWorkflow ?? [],
        subIndex,
        delta,
      ),
    };
  });
}

export function removeConflictStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.conflictSubWorkflow)
      ? s.conflictSubWorkflow
      : [];
    return {
      ...s,
      conflictSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

export function removeConflictSubWorkflowInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      conflictSubWorkflow: [],
      conflictSubWorkflowEnabled: false,
    };
  });
}

export function updateMergedStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  patch: StepPatch,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.mergedSubWorkflow)
      ? s.mergedSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, mergedSubWorkflow: nextSub };
  });
}

export function moveMergedStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  delta: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      mergedSubWorkflow: moveStepInList(
        s.mergedSubWorkflow ?? [],
        subIndex,
        delta,
      ),
    };
  });
}

export function removeMergedStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.mergedSubWorkflow)
      ? s.mergedSubWorkflow
      : [];
    return {
      ...s,
      mergedSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

export function removeMergedSubWorkflowInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      mergedSubWorkflow: [],
      mergedSubWorkflowEnabled: false,
    };
  });
}

export function updateActionFailureSubWorkflowInList<
  TStep extends WorkflowStepAny,
>(
  steps: readonly TStep[],
  parentIndex: number,
  patch: Partial<ActionFailureSubWorkflowAny>,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const current =
      s.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow();
    return {
      ...s,
      actionFailureSubWorkflow: {
        ...current,
        ...patch,
      },
    };
  });
}

export function updateActionFailureStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  patch: StepPatch,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const current =
      s.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow();
    const subSteps = Array.isArray(current.steps) ? current.steps : [];
    return {
      ...s,
      actionFailureSubWorkflow: {
        ...current,
        steps: subSteps.map((sub, j) =>
          j === subIndex ? { ...sub, ...patch } : sub,
        ),
      },
    };
  });
}

export function moveActionFailureStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  delta: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const current: ActionFailureSubWorkflowAny =
      s.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow();
    return {
      ...s,
      actionFailureSubWorkflow: {
        ...current,
        steps: moveStepInList(current.steps ?? [], subIndex, delta),
      },
    };
  });
}

export function removeActionFailureStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const current =
      s.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow();
    const subSteps = Array.isArray(current.steps) ? current.steps : [];
    return {
      ...s,
      actionFailureSubWorkflow: {
        ...current,
        steps: subSteps.filter((_, j) => j !== subIndex),
      },
    };
  });
}

export function removeActionFailureSubWorkflowInList<
  TStep extends WorkflowStepAny,
>(steps: readonly TStep[], parentIndex: number): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      actionFailureSubWorkflow: null,
    };
  });
}

export function updateManualSubWorkflowInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  manualIndex: number,
  patch: Partial<ManualSubWorkflowAny>,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.map((mw, m) =>
        m === manualIndex ? { ...mw, ...patch } : mw,
      ),
    };
  });
}

export function removeManualSubWorkflowInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  manualIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.filter((_, m) => m !== manualIndex),
    };
  });
}

export function updateManualStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  manualIndex: number,
  subIndex: number,
  patch: StepPatch,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.map((mw, m) => {
        if (m !== manualIndex) return mw;
        const subSteps = Array.isArray(mw.steps) ? mw.steps : [];
        return {
          ...mw,
          steps: subSteps.map((sub, j) =>
            j === subIndex ? { ...sub, ...patch } : sub,
          ),
        };
      }),
    };
  });
}

export function moveManualStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  manualIndex: number,
  subIndex: number,
  delta: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.map((mw, m) =>
        m === manualIndex
          ? { ...mw, steps: moveStepInList(mw.steps ?? [], subIndex, delta) }
          : mw,
      ),
    };
  });
}

export function removeManualStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  manualIndex: number,
  subIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.map((mw, m) => {
        if (m !== manualIndex) return mw;
        const subSteps = Array.isArray(mw.steps) ? mw.steps : [];
        return {
          ...mw,
          steps: subSteps.filter((_, j) => j !== subIndex),
        };
      }),
    };
  });
}

export function updateFailureStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  patch: StepPatch,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.failureSubWorkflow)
      ? s.failureSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, failureSubWorkflow: nextSub };
  });
}

export function moveFailureStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
  delta: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      failureSubWorkflow: moveStepInList(
        s.failureSubWorkflow ?? [],
        subIndex,
        delta,
      ),
    };
  });
}

export function removeFailureStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
  subIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const subSteps = Array.isArray(s.failureSubWorkflow)
      ? s.failureSubWorkflow
      : [];
    return {
      ...s,
      failureSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

export function removeFailureSubWorkflowInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  parentIndex: number,
): TStep[] {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      failureSubWorkflow: [],
      failureSubWorkflowEnabled: false,
    };
  });
}

/**
 * Applies a patch to whichever main, review, manual, or failure step a resolved selected node targets.
 */
export function updateSelectedNodeStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  selected: SelectedNode | null | undefined,
  patch: StepPatch,
): TStep[] {
  if (!selected) return steps as TStep[];
  if (selected.kind === SELECTED_NODE_KIND.MANUAL_STEP) {
    return updateManualStepInList(
      steps,
      selected.parentIndex,
      selected.manualIndex,
      selected.index,
      patch,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.REVIEW_STEP) {
    return updateReviewStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      patch,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.FAILURE_STEP) {
    return updateFailureStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      patch,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.CONFLICT_STEP) {
    return updateConflictStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      patch,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.MERGED_STEP) {
    return updateMergedStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      patch,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.ACTION_FAILURE_STEP) {
    return updateActionFailureStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      patch,
    );
  }
  if (
    (selected.kind === SELECTED_NODE_KIND.SLACK ||
      selected.kind === SELECTED_NODE_KIND.ISSUE_UPDATE) &&
    selected.subStepIndex !== null &&
    selected.subStepIndex !== undefined
  ) {
    const parentIdx = selected.parentIndex ?? selected.index;
    if (selected.manualIndex !== null && selected.manualIndex !== undefined) {
      return updateManualStepInList(
        steps,
        parentIdx,
        selected.manualIndex,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isFailureSubWorkflow) {
      return updateFailureStepInList(
        steps,
        parentIdx,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isConflictSubWorkflow) {
      return updateConflictStepInList(
        steps,
        parentIdx,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isMergedSubWorkflow) {
      return updateMergedStepInList(
        steps,
        parentIdx,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isActionFailureSubWorkflow) {
      return updateActionFailureStepInList(
        steps,
        parentIdx,
        selected.subStepIndex,
        patch,
      );
    }
    return updateReviewStepInList(
      steps,
      parentIdx,
      selected.subStepIndex,
      patch,
    );
  }
  if ("index" in selected) {
    return updateStepInList(steps, selected.index, patch);
  }
  return steps as TStep[];
}

/**
 * Moves whichever main, review, conflict, manual, or failure sub-workflow step a resolved selected node targets.
 */
export function moveSelectedNodeStepInList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  selected: SelectedNode | null | undefined,
  delta: number,
): TStep[] {
  if (!selected) return steps as TStep[];
  if (selected.kind === SELECTED_NODE_KIND.MANUAL_STEP) {
    return moveManualStepInList(
      steps,
      selected.parentIndex,
      selected.manualIndex,
      selected.index,
      delta,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.REVIEW_STEP) {
    return moveReviewStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      delta,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.FAILURE_STEP) {
    return moveFailureStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      delta,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.CONFLICT_STEP) {
    return moveConflictStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      delta,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.MERGED_STEP) {
    return moveMergedStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      delta,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.ACTION_FAILURE_STEP) {
    return moveActionFailureStepInList(
      steps,
      selected.parentIndex,
      selected.index,
      delta,
    );
  }
  if ("index" in selected) {
    return moveStepInList(steps, selected.index, delta);
  }
  return steps as TStep[];
}

/**
 * Removes whichever main, review, conflict, manual, or failure sub-workflow step a resolved selected node targets.
 */
export function removeSelectedNodeStepFromList<TStep extends WorkflowStepAny>(
  steps: readonly TStep[],
  selected: SelectedNode | null | undefined,
): TStep[] {
  if (!selected) return steps as TStep[];
  if (selected.kind === SELECTED_NODE_KIND.MANUAL_STEP) {
    return removeManualStepFromList(
      steps,
      selected.parentIndex,
      selected.manualIndex,
      selected.index,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.REVIEW_STEP) {
    return removeReviewStepFromList(
      steps,
      selected.parentIndex,
      selected.index,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.FAILURE_STEP) {
    return removeFailureStepFromList(
      steps,
      selected.parentIndex,
      selected.index,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.CONFLICT_STEP) {
    return removeConflictStepFromList(
      steps,
      selected.parentIndex,
      selected.index,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.MERGED_STEP) {
    return removeMergedStepFromList(
      steps,
      selected.parentIndex,
      selected.index,
    );
  }
  if (selected.kind === SELECTED_NODE_KIND.ACTION_FAILURE_STEP) {
    return removeActionFailureStepFromList(
      steps,
      selected.parentIndex,
      selected.index,
    );
  }
  if ("index" in selected) {
    return removeStepFromList(steps, selected.index);
  }
  return steps as TStep[];
}
