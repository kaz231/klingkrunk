// @ts-check
import {
  isProjectGithubHosting,
  projectSupportsIssueUpdate,
} from "$lib/shared/utils/issueHosting.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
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
} from "./steps/index.js";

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
});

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
});

export const WORKFLOW_HANDLE = Object.freeze({
  TOP: "top",
  BOTTOM: "bottom",
  LEFT: "left",
  RIGHT: "right",
});

export const WORKFLOW_EDGE_MARKER = Object.freeze({
  type: "arrowclosed",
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
});

export const WORKFLOW_ADD_ORIENTATION = Object.freeze({
  HORIZONTAL: "horizontal",
  VERTICAL: "vertical",
});

export const ADD_TARGET_KIND = Object.freeze({
  MAIN_END: "main_end",
  STEP: "step",
  REVIEW_END: "review_end",
  CONFLICT_END: "conflict_end",
  MERGED_END: "merged_end",
  ACTION_FAILURE_END: "action_failure_end",
  MANUAL_END: "manual_end",
  FAILURE_END: "failure_end",
});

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
});

export const WORKFLOW_GRAPH_LAYOUT = Object.freeze({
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

/** @type {Set<string>} */
const HORIZONTAL_EDGE_TYPES = new Set([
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

/** @param {string | number} localKey */
export function stepNodeId(localKey) {
  return `step:${localKey}`;
}

/** @param {string | number} localKey */
export function slackNodeId(localKey) {
  return `slack:${localKey}`;
}

/** @param {string | number} localKey */
export function issueUpdateNodeId(localKey) {
  return `issue_update:${localKey}`;
}

/** @param {string | number} localKey */
export function reviewTriggerNodeId(localKey) {
  return `review_trigger:${localKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} subLocalKey
 */
export function reviewStepNodeId(parentLocalKey, subLocalKey) {
  return `review_step:${parentLocalKey}:${subLocalKey}`;
}

/** @param {string | number} localKey */
export function addStepNodeId(localKey) {
  return `add:step:${localKey}`;
}

/** @param {string | number} parentLocalKey */
export function addReviewNodeId(parentLocalKey) {
  return `add:review:${parentLocalKey}`;
}

/** @param {string | number} localKey */
export function conflictTriggerNodeId(localKey) {
  return `conflict_trigger:${localKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} subLocalKey
 */
export function conflictStepNodeId(parentLocalKey, subLocalKey) {
  return `conflict_step:${parentLocalKey}:${subLocalKey}`;
}

/** @param {string | number} parentLocalKey */
export function addConflictNodeId(parentLocalKey) {
  return `add:conflict:${parentLocalKey}`;
}

/** @param {string | number} localKey */
export function mergedTriggerNodeId(localKey) {
  return `merged_trigger:${localKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} subLocalKey
 */
export function mergedStepNodeId(parentLocalKey, subLocalKey) {
  return `merged_step:${parentLocalKey}:${subLocalKey}`;
}

/** @param {string | number} parentLocalKey */
export function addMergedNodeId(parentLocalKey) {
  return `add:merged:${parentLocalKey}`;
}

/** @param {string | number} localKey */
export function actionFailureTriggerNodeId(localKey) {
  return `action_failure_trigger:${localKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} subLocalKey
 */
export function actionFailureStepNodeId(parentLocalKey, subLocalKey) {
  return `action_failure_step:${parentLocalKey}:${subLocalKey}`;
}

/** @param {string | number} parentLocalKey */
export function addActionFailureNodeId(parentLocalKey) {
  return `add:action_failure:${parentLocalKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} manualLocalKey
 */
export function manualTriggerNodeId(parentLocalKey, manualLocalKey) {
  return `manual_trigger:${parentLocalKey}:${manualLocalKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} manualLocalKey
 * @param {string | number} subLocalKey
 */
export function manualStepNodeId(parentLocalKey, manualLocalKey, subLocalKey) {
  return `manual_step:${parentLocalKey}:${manualLocalKey}:${subLocalKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} manualLocalKey
 */
export function addManualNodeId(parentLocalKey, manualLocalKey) {
  return `add:manual:${parentLocalKey}:${manualLocalKey}`;
}

/** @param {string | number} localKey */
export function failureTriggerNodeId(localKey) {
  return `failure_trigger:${localKey}`;
}

/**
 * @param {string | number} parentLocalKey
 * @param {string | number} subLocalKey
 */
export function failureStepNodeId(parentLocalKey, subLocalKey) {
  return `failure_step:${parentLocalKey}:${subLocalKey}`;
}

/** @param {string | number} parentLocalKey */
export function addFailureNodeId(parentLocalKey) {
  return `add:failure:${parentLocalKey}`;
}

/**
 * Checks whether a Slack notification attachment is valid.
 * @param {Record<string, any> | null | undefined} slack
 */
export function isSlackConfigValid(slack) {
  if (!slack) return true;
  return (
    String(slack.channelId ?? "").trim().length > 0 &&
    String(slack.messageTemplate ?? "").trim().length > 0
  );
}

/**
 * @param {{
 *   source: string,
 *   target: string,
 *   type: string,
 *   sourceHandle?: string,
 *   targetHandle?: string,
 *   dashed?: boolean,
 * }} params
 */
function createEdge({
  source,
  target,
  type,
  sourceHandle,
  targetHandle,
  dashed = false,
}) {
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
 * @param {{
 *   nodes: Array<Record<string, any>>,
 *   edges: Array<Record<string, any>>,
 *   subId: string,
 *   subStep: Record<string, any>,
 *   parentLocalKey: string | number,
 *   parentStepIndex: number,
 *   cursorX: number,
 *   topY: number,
 *   isGithub: boolean,
 *   layout: typeof WORKFLOW_GRAPH_LAYOUT,
 * }} params
 */
function appendSubStepAttachmentNodes({
  nodes,
  edges,
  subId,
  subStep,
  parentLocalKey,
  parentStepIndex,
  cursorX,
  topY,
  isGithub,
  layout,
}) {
  let subBottomY = topY + layout.reviewStepHeight;
  let subAttachY = subBottomY + layout.branchVerticalGap;

  if (subStep.slackNotification) {
    const subSlackId = slackNodeId(subStep.localKey);
    nodes.push({
      id: subSlackId,
      type: WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION,
      position: { x: cursorX, y: subAttachY },
      width: layout.reviewStepWidth,
      height: layout.attachmentHeight,
      data: {
        parentLocalKey,
        parentStepIndex,
        subStepLocalKey: subStep.localKey,
        slackNotification: subStep.slackNotification,
        isValid: isSlackConfigValid(subStep.slackNotification),
      },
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
    const subIssueId = issueUpdateNodeId(subStep.localKey);
    nodes.push({
      id: subIssueId,
      type: WORKFLOW_NODE_TYPE.ISSUE_UPDATE,
      position: { x: cursorX, y: subAttachY },
      width: layout.reviewStepWidth,
      height: layout.attachmentHeight,
      data: {
        parentLocalKey,
        parentStepIndex,
        subStepLocalKey: subStep.localKey,
        issueUpdate: subStep.issueUpdate,
        isGithub,
        isValid: validateIssueUpdate(subStep.issueUpdate) === null,
      },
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

/**
 * Builds the `@xyflow/svelte` graph for a workflow definition form.
 * @param {{
 *   form: Record<string, any>,
 *   project?: Record<string, any> | null,
 *   context?: Record<string, any>,
 *   layout?: typeof WORKFLOW_GRAPH_LAYOUT,
 * }} params
 */
export function buildWorkflowGraph({
  form,
  project = null,
  context = {},
  layout = WORKFLOW_GRAPH_LAYOUT,
}) {
  const nodes = [];
  const edges = [];
  const steps = Array.isArray(form?.steps) ? form.steps : [];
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
    const nodeId = stepNodeId(step.localKey);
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
      const sNodeId = slackNodeId(step.localKey);
      nodes.push({
        id: sNodeId,
        type: WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.attachmentWidth,
        height: layout.attachmentHeight,
        data: {
          parentLocalKey: step.localKey,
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
      const iuNodeId = issueUpdateNodeId(step.localKey);
      nodes.push({
        id: iuNodeId,
        type: WORKFLOW_NODE_TYPE.ISSUE_UPDATE,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.attachmentWidth,
        height: layout.attachmentHeight,
        data: {
          parentLocalKey: step.localKey,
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
    const branchSpecs = [
      ...(hasVisibleReviewSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.reviewSubWorkflow)
                ? step.reviewSubWorkflow
                : [],
              triggerId: reviewTriggerNodeId(step.localKey),
              triggerType: WORKFLOW_NODE_TYPE.REVIEW_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.REVIEW_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.REVIEW_SEQUENCE,
              stepIdFn: /** @param {string} subKey */ (subKey) =>
                reviewStepNodeId(step.localKey, subKey),
              badgePrefix: "R",
              isConflictSubWorkflow: false,
              addId: addReviewNodeId(step.localKey),
              addTargetKind: ADD_TARGET_KIND.REVIEW_END,
              addAriaLabel: `Add review sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-review",
            },
          ]
        : []),
      ...(hasVisibleConflictSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.conflictSubWorkflow)
                ? step.conflictSubWorkflow
                : [],
              triggerId: conflictTriggerNodeId(step.localKey),
              triggerType: WORKFLOW_NODE_TYPE.CONFLICT_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.CONFLICT_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.CONFLICT_SEQUENCE,
              stepIdFn: /** @param {string} subKey */ (subKey) =>
                conflictStepNodeId(step.localKey, subKey),
              badgePrefix: "C",
              isConflictSubWorkflow: true,
              isMergedSubWorkflow: false,
              addId: addConflictNodeId(step.localKey),
              addTargetKind: ADD_TARGET_KIND.CONFLICT_END,
              addAriaLabel: `Add conflict sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-conflict",
            },
          ]
        : []),
      ...(hasVisibleMergedSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.mergedSubWorkflow)
                ? step.mergedSubWorkflow
                : [],
              triggerId: mergedTriggerNodeId(step.localKey),
              triggerType: WORKFLOW_NODE_TYPE.MERGED_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.MERGED_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.MERGED_SEQUENCE,
              stepIdFn: /** @param {string} subKey */ (subKey) =>
                mergedStepNodeId(step.localKey, subKey),
              badgePrefix: "G",
              isConflictSubWorkflow: false,
              isMergedSubWorkflow: true,
              addId: addMergedNodeId(step.localKey),
              addTargetKind: ADD_TARGET_KIND.MERGED_END,
              addAriaLabel: `Add merged sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-merged",
            },
          ]
        : []),
      ...(hasVisibleActionFailureSubWorkflow(step)
        ? [
            {
              subSteps: Array.isArray(step.actionFailureSubWorkflow?.steps)
                ? step.actionFailureSubWorkflow.steps
                : [],
              triggerId: actionFailureTriggerNodeId(step.localKey),
              triggerType: WORKFLOW_NODE_TYPE.ACTION_FAILURE_TRIGGER,
              branchEdgeType: WORKFLOW_EDGE_TYPE.ACTION_FAILURE_BRANCH,
              sequenceEdgeType: WORKFLOW_EDGE_TYPE.ACTION_FAILURE_SEQUENCE,
              stepIdFn: /** @param {string} subKey */ (subKey) =>
                actionFailureStepNodeId(step.localKey, subKey),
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
              addId: addActionFailureNodeId(step.localKey),
              addTargetKind: ADD_TARGET_KIND.ACTION_FAILURE_END,
              addAriaLabel: `Add GitHub Action failure sub-workflow step to ${summary.title}`,
              addTestId: "workflow-add-node-action-failure",
            },
          ]
        : []),
    ];

    for (const spec of branchSpecs) {
      const subSteps = spec.subSteps;
      nodes.push({
        id: spec.triggerId,
        type: spec.triggerType,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.reviewTriggerWidth,
        height: layout.reviewTriggerHeight,
        data: {
          parentLocalKey: step.localKey,
          parentStepIndex: i,
          subStepCount: subSteps.length,
          ...(spec.extraTriggerData ?? {}),
        },
      });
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
        const subId = spec.stepIdFn(subStep.localKey);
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
            parentLocalKey: step.localKey,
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

        let subBottomY = sideCursorY + layout.reviewStepHeight;
        let subAttachY = subBottomY + layout.branchVerticalGap;

        if (subStep.slackNotification) {
          const subSlackId = slackNodeId(subStep.localKey);
          nodes.push({
            id: subSlackId,
            type: WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION,
            position: { x: branchCursorX, y: subAttachY },
            width: layout.reviewStepWidth,
            height: layout.attachmentHeight,
            data: {
              parentLocalKey: step.localKey,
              parentStepIndex: i,
              subStepLocalKey: subStep.localKey,
              slackNotification: subStep.slackNotification,
              isValid: isSlackConfigValid(subStep.slackNotification),
            },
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
          const subIssueId = issueUpdateNodeId(subStep.localKey);
          nodes.push({
            id: subIssueId,
            type: WORKFLOW_NODE_TYPE.ISSUE_UPDATE,
            position: { x: branchCursorX, y: subAttachY },
            width: layout.reviewStepWidth,
            height: layout.attachmentHeight,
            data: {
              parentLocalKey: step.localKey,
              parentStepIndex: i,
              subStepLocalKey: subStep.localKey,
              issueUpdate: subStep.issueUpdate,
              isGithub,
              isValid: validateIssueUpdate(subStep.issueUpdate) === null,
            },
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
            parentLocalKey: step.localKey,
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
      const manualSteps = Array.isArray(manualWf.steps) ? manualWf.steps : [];
      const manualName = String(manualWf.name ?? "").trim();
      const triggerId = manualTriggerNodeId(step.localKey, manualWf.localKey);
      nodes.push({
        id: triggerId,
        type: WORKFLOW_NODE_TYPE.MANUAL_TRIGGER,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.reviewTriggerWidth,
        height: layout.reviewTriggerHeight,
        data: {
          parentLocalKey: step.localKey,
          parentStepIndex: i,
          manualLocalKey: manualWf.localKey,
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
        const subId = manualStepNodeId(
          step.localKey,
          manualWf.localKey,
          subStep.localKey,
        );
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
            parentLocalKey: step.localKey,
            manualLocalKey: manualWf.localKey,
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

        let subBottomY = sideCursorY + layout.reviewStepHeight;
        let subAttachY = subBottomY + layout.branchVerticalGap;

        if (subStep.slackNotification) {
          const subSlackId = slackNodeId(subStep.localKey);
          nodes.push({
            id: subSlackId,
            type: WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION,
            position: { x: manualCursorX, y: subAttachY },
            width: layout.reviewStepWidth,
            height: layout.attachmentHeight,
            data: {
              parentLocalKey: step.localKey,
              parentStepIndex: i,
              manualLocalKey: manualWf.localKey,
              subStepLocalKey: subStep.localKey,
              slackNotification: subStep.slackNotification,
              isValid: isSlackConfigValid(subStep.slackNotification),
            },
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
          const subIssueId = issueUpdateNodeId(subStep.localKey);
          nodes.push({
            id: subIssueId,
            type: WORKFLOW_NODE_TYPE.ISSUE_UPDATE,
            position: { x: manualCursorX, y: subAttachY },
            width: layout.reviewStepWidth,
            height: layout.attachmentHeight,
            data: {
              parentLocalKey: step.localKey,
              parentStepIndex: i,
              manualLocalKey: manualWf.localKey,
              subStepLocalKey: subStep.localKey,
              issueUpdate: subStep.issueUpdate,
              isGithub,
              isValid: validateIssueUpdate(subStep.issueUpdate) === null,
            },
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

        manualRowBottomY = Math.max(manualRowBottomY, subBottomY);
        prevManualNodeId = subId;
        manualCursorX += layout.reviewStepWidth + layout.branchHorizontalGap;
      }

      const manualAddId = addManualNodeId(step.localKey, manualWf.localKey);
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
            parentLocalKey: step.localKey,
            manualLocalKey: manualWf.localKey,
          },
          ariaLabel: `Add manual sub-workflow step to ${manualName || "Manual Sub-Workflow"}`,
          testId: "workflow-add-node-manual",
          stepLocalKey: manualWf.localKey,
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
      const triggerId = failureTriggerNodeId(step.localKey);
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
          parentLocalKey: step.localKey,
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
        const subId = failureStepNodeId(step.localKey, subStep.localKey);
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
            parentLocalKey: step.localKey,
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
          parentLocalKey: step.localKey,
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

      const failureAddId = addFailureNodeId(step.localKey);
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
            parentLocalKey: step.localKey,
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
    const stepAddId = addStepNodeId(step.localKey);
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
          stepLocalKey: step.localKey,
          stepIndex: i,
        },
        ariaLabel: `Add element to ${summary.title}`,
        testId: "workflow-add-node-step",
        stepLocalKey: step.localKey,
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

/**
 * Builds the list of valid workflow step options (including detected JS steps).
 * @param {{
 *   includeCreatePr: boolean,
 *   includePrSubWorkflowSteps?: boolean,
 *   mergedOnly?: boolean,
 *   project?: Record<string, any> | null,
 *   context?: Record<string, any>,
 *   kind?: string,
 * }} params
 */
function buildStepOptions({
  includeCreatePr,
  includePrSubWorkflowSteps = true,
  mergedOnly = false,
  project = null,
  context = {},
  kind = includeCreatePr ? ADD_ELEMENT_KIND.STEP : ADD_ELEMENT_KIND.REVIEW_STEP,
}) {
  return buildStepAddOptions({
    includeCreatePr,
    includePrSubWorkflowSteps,
    mergedOnly,
    project,
    context,
    kind,
  });
}

/**
 * Computes valid addable options for a given plus-button target.
 * @param {{
 *   target: Record<string, any> | null | undefined,
 *   form: Record<string, any>,
 *   project?: Record<string, any> | null,
 *   context?: Record<string, any>,
 * }} params
 */
export function getAddableOptionsForTarget({
  target,
  form,
  project = null,
  context = {},
}) {
  if (!target) {
    return {
      title: "Add Element",
      description: "",
      stepOptions: [],
      attachmentOptions: [],
    };
  }

  const steps = Array.isArray(form?.steps) ? form.steps : [];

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
    /** @type {Array<Record<string, any>>} */
    const manualList = Array.isArray(parentStep?.manualSubWorkflows)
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
    const attachmentOptions = [];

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

/**
 * Applies a confirmed option from the Add Dialog to the workflow steps array.
 * Returns the updated steps array and the node ID to select next.
 * @param {{
 *   steps: Array<Record<string, any>>,
 *   target: Record<string, any>,
 *   option: Record<string, any>,
 *   context?: Record<string, any>,
 * }} params
 * @returns {{ steps: Array<Record<string, any>>, selectedNodeId: string | null }}
 */
export function applyAddOption({ steps = [], target, option, context = {} }) {
  const safeSteps = Array.isArray(steps) ? [...steps] : [];
  if (!target || !option) {
    return { steps: safeSteps, selectedNodeId: null };
  }

  if (option.kind === ADD_ELEMENT_KIND.STEP) {
    const newStep = createWorkflowStep(option.stepType, context);
    if (target.kind === ADD_TARGET_KIND.STEP) {
      const idx = safeSteps.findIndex(
        (s) => s.localKey === target.stepLocalKey,
      );
      if (idx >= 0) {
        safeSteps.splice(idx + 1, 0, newStep);
        return {
          steps: safeSteps,
          selectedNodeId: stepNodeId(newStep.localKey),
        };
      }
    }
    safeSteps.push(newStep);
    return { steps: safeSteps, selectedNodeId: stepNodeId(newStep.localKey) };
  }

  if (option.kind === ADD_ELEMENT_KIND.REVIEW_STEP) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE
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
      selectedNodeId: reviewStepNodeId(parent.localKey, newSubStep.localKey),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.CONFLICT_STEP) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE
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
      selectedNodeId: conflictStepNodeId(parent.localKey, newSubStep.localKey),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.MERGED_STEP) {
    if (!MERGED_SUB_WORKFLOW_ALLOWED_STEP_TYPES.has(option.stepType)) {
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
      selectedNodeId: mergedStepNodeId(parent.localKey, newSubStep.localKey),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.ACTION_FAILURE_STEP) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE
    ) {
      return { steps: safeSteps, selectedNodeId: null };
    }
    const parentIdx = safeSteps.findIndex(
      (s) => s.localKey === target.parentLocalKey,
    );
    if (parentIdx < 0) return { steps: safeSteps, selectedNodeId: null };
    const parent = safeSteps[parentIdx];
    const currentAf =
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
        parent.localKey,
        newSubStep.localKey,
      ),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.MANUAL_STEP) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE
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
        parent.localKey,
        manualList[manualIdx].localKey,
        newSubStep.localKey,
      ),
    };
  }

  if (option.kind === ADD_ELEMENT_KIND.FAILURE_STEP) {
    if (
      option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      option.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION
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
      selectedNodeId: failureStepNodeId(parent.localKey, newSubStep.localKey),
    };
  }

  if (target.kind === ADD_TARGET_KIND.STEP) {
    const idx = safeSteps.findIndex((s) => s.localKey === target.stepLocalKey);
    if (idx < 0) return { steps: safeSteps, selectedNodeId: null };
    const step = safeSteps[idx];

    if (option.kind === ADD_ELEMENT_KIND.SLACK_NOTIFICATION) {
      safeSteps[idx] = {
        ...step,
        slackNotification: makeSlackNotification(),
      };
      return { steps: safeSteps, selectedNodeId: slackNodeId(step.localKey) };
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
        selectedNodeId: issueUpdateNodeId(step.localKey),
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
        selectedNodeId: reviewTriggerNodeId(step.localKey),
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
        selectedNodeId: conflictTriggerNodeId(step.localKey),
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
        selectedNodeId: mergedTriggerNodeId(step.localKey),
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
        selectedNodeId: actionFailureTriggerNodeId(step.localKey),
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
        selectedNodeId: manualTriggerNodeId(step.localKey, newManual.localKey),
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
        selectedNodeId: failureTriggerNodeId(step.localKey),
      };
    }
  }

  return { steps: safeSteps, selectedNodeId: null };
}

/**
 * Resolves a selectedNodeId to its underlying entity in `form`.
 * @param {Record<string, any>} form
 * @param {string | null | undefined} selectedNodeId
 */
export function resolveSelectedNode(form, selectedNodeId) {
  if (!selectedNodeId) return null;
  if (selectedNodeId === WORKTREE_NODE_ID) {
    return { kind: SELECTED_NODE_KIND.WORKTREE, nodeId: WORKTREE_NODE_ID };
  }

  const steps = Array.isArray(form?.steps) ? form.steps : [];

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (selectedNodeId === stepNodeId(step.localKey)) {
      return {
        kind: SELECTED_NODE_KIND.STEP,
        nodeId: selectedNodeId,
        step,
        index: i,
      };
    }
    if (
      step.slackNotification &&
      selectedNodeId === slackNodeId(step.localKey)
    ) {
      return {
        kind: SELECTED_NODE_KIND.SLACK,
        nodeId: selectedNodeId,
        step,
        index: i,
        subStepIndex: null,
      };
    }
    if (
      step.issueUpdate &&
      selectedNodeId === issueUpdateNodeId(step.localKey)
    ) {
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
      selectedNodeId === reviewTriggerNodeId(step.localKey)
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
      if (
        selectedNodeId === reviewStepNodeId(step.localKey, subStep.localKey)
      ) {
        return {
          kind: SELECTED_NODE_KIND.REVIEW_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (
        subStep.slackNotification &&
        selectedNodeId === slackNodeId(subStep.localKey)
      ) {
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
      if (
        subStep.issueUpdate &&
        selectedNodeId === issueUpdateNodeId(subStep.localKey)
      ) {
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
      selectedNodeId === conflictTriggerNodeId(step.localKey)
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
      if (
        selectedNodeId === conflictStepNodeId(step.localKey, subStep.localKey)
      ) {
        return {
          kind: SELECTED_NODE_KIND.CONFLICT_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (
        subStep.slackNotification &&
        selectedNodeId === slackNodeId(subStep.localKey)
      ) {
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
      if (
        subStep.issueUpdate &&
        selectedNodeId === issueUpdateNodeId(subStep.localKey)
      ) {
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
      selectedNodeId === mergedTriggerNodeId(step.localKey)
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
      if (
        selectedNodeId === mergedStepNodeId(step.localKey, subStep.localKey)
      ) {
        return {
          kind: SELECTED_NODE_KIND.MERGED_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (
        subStep.slackNotification &&
        selectedNodeId === slackNodeId(subStep.localKey)
      ) {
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
      if (
        subStep.issueUpdate &&
        selectedNodeId === issueUpdateNodeId(subStep.localKey)
      ) {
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
      selectedNodeId === actionFailureTriggerNodeId(step.localKey)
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
      if (
        selectedNodeId ===
        actionFailureStepNodeId(step.localKey, subStep.localKey)
      ) {
        return {
          kind: SELECTED_NODE_KIND.ACTION_FAILURE_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (
        subStep.slackNotification &&
        selectedNodeId === slackNodeId(subStep.localKey)
      ) {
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
      if (
        subStep.issueUpdate &&
        selectedNodeId === issueUpdateNodeId(subStep.localKey)
      ) {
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
      if (
        selectedNodeId === manualTriggerNodeId(step.localKey, manualWf.localKey)
      ) {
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
        if (
          selectedNodeId ===
          manualStepNodeId(step.localKey, manualWf.localKey, subStep.localKey)
        ) {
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
          selectedNodeId === slackNodeId(subStep.localKey)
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
          selectedNodeId === issueUpdateNodeId(subStep.localKey)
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
      selectedNodeId === failureTriggerNodeId(step.localKey)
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
      if (
        selectedNodeId === failureStepNodeId(step.localKey, subStep.localKey)
      ) {
        return {
          kind: SELECTED_NODE_KIND.FAILURE_STEP,
          nodeId: selectedNodeId,
          parentStep: step,
          parentIndex: i,
          step: subStep,
          index: j,
        };
      }
      if (
        subStep.slackNotification &&
        selectedNodeId === slackNodeId(subStep.localKey)
      ) {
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
      if (
        subStep.issueUpdate &&
        selectedNodeId === issueUpdateNodeId(subStep.localKey)
      ) {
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
 * @param {Record<string, any> | null | undefined} selected
 * @param {{ project?: Record<string, any> | null, context?: Record<string, any> }} [opts]
 */
export function getSelectedNodeTitle(
  selected,
  { project = null, context = {} } = {},
) {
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

/**
 * Pure step-list mutation helpers for workflow editing.
 * @param {Array<Record<string, any>>} steps
 * @param {number} index
 * @param {Record<string, any>} patch
 */
export function updateStepInList(steps, index, patch) {
  return steps.map((s, i) => (i === index ? { ...s, ...patch } : s));
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} index
 */
export function removeStepFromList(steps, index) {
  return steps.filter((_, i) => i !== index);
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {Record<string, any>} patch
 */
export function updateReviewStepInList(steps, parentIndex, subIndex, patch) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.reviewSubWorkflow)
      ? s.reviewSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, reviewSubWorkflow: nextSub };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {number} delta
 */
export function moveReviewStepInList(steps, parentIndex, subIndex, delta) {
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 */
export function removeReviewStepFromList(steps, parentIndex, subIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.reviewSubWorkflow)
      ? s.reviewSubWorkflow
      : [];
    return {
      ...s,
      reviewSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 */
export function removeReviewSubWorkflowInList(steps, parentIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      reviewSubWorkflow: [],
      reviewSubWorkflowEnabled: false,
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {Record<string, any>} patch
 */
export function updateConflictStepInList(steps, parentIndex, subIndex, patch) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.conflictSubWorkflow)
      ? s.conflictSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, conflictSubWorkflow: nextSub };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {number} delta
 */
export function moveConflictStepInList(steps, parentIndex, subIndex, delta) {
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 */
export function removeConflictStepFromList(steps, parentIndex, subIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.conflictSubWorkflow)
      ? s.conflictSubWorkflow
      : [];
    return {
      ...s,
      conflictSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 */
export function removeConflictSubWorkflowInList(steps, parentIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      conflictSubWorkflow: [],
      conflictSubWorkflowEnabled: false,
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {Record<string, any>} patch
 */
export function updateMergedStepInList(steps, parentIndex, subIndex, patch) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.mergedSubWorkflow)
      ? s.mergedSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, mergedSubWorkflow: nextSub };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {number} delta
 */
export function moveMergedStepInList(steps, parentIndex, subIndex, delta) {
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 */
export function removeMergedStepFromList(steps, parentIndex, subIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.mergedSubWorkflow)
      ? s.mergedSubWorkflow
      : [];
    return {
      ...s,
      mergedSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 */
export function removeMergedSubWorkflowInList(steps, parentIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      mergedSubWorkflow: [],
      mergedSubWorkflowEnabled: false,
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {Record<string, any>} patch
 */
export function updateActionFailureSubWorkflowInList(
  steps,
  parentIndex,
  patch,
) {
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {Record<string, any>} patch
 */
export function updateActionFailureStepInList(
  steps,
  parentIndex,
  subIndex,
  patch,
) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const current =
      s.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow();
    /** @type {Array<Record<string, any>>} */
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {number} delta
 */
export function moveActionFailureStepInList(
  steps,
  parentIndex,
  subIndex,
  delta,
) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const current =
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 */
export function removeActionFailureStepFromList(steps, parentIndex, subIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    const current =
      s.actionFailureSubWorkflow ?? makeActionFailureSubWorkflow();
    /** @type {Array<Record<string, any>>} */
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 */
export function removeActionFailureSubWorkflowInList(steps, parentIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    return {
      ...s,
      actionFailureSubWorkflow: null,
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} manualIndex
 * @param {Record<string, any>} patch
 */
export function updateManualSubWorkflowInList(
  steps,
  parentIndex,
  manualIndex,
  patch,
) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} manualIndex
 */
export function removeManualSubWorkflowInList(steps, parentIndex, manualIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.filter((_, m) => m !== manualIndex),
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} manualIndex
 * @param {number} subIndex
 * @param {Record<string, any>} patch
 */
export function updateManualStepInList(
  steps,
  parentIndex,
  manualIndex,
  subIndex,
  patch,
) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.map((mw, m) => {
        if (m !== manualIndex) return mw;
        /** @type {Array<Record<string, any>>} */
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} manualIndex
 * @param {number} subIndex
 * @param {number} delta
 */
export function moveManualStepInList(
  steps,
  parentIndex,
  manualIndex,
  subIndex,
  delta,
) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} manualIndex
 * @param {number} subIndex
 */
export function removeManualStepFromList(
  steps,
  parentIndex,
  manualIndex,
  subIndex,
) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const manualList = Array.isArray(s.manualSubWorkflows)
      ? s.manualSubWorkflows
      : [];
    return {
      ...s,
      manualSubWorkflows: manualList.map((mw, m) => {
        if (m !== manualIndex) return mw;
        /** @type {Array<Record<string, any>>} */
        const subSteps = Array.isArray(mw.steps) ? mw.steps : [];
        return {
          ...mw,
          steps: subSteps.filter((_, j) => j !== subIndex),
        };
      }),
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {Record<string, any>} patch
 */
export function updateFailureStepInList(steps, parentIndex, subIndex, patch) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.failureSubWorkflow)
      ? s.failureSubWorkflow
      : [];
    const nextSub = subSteps.map((sub, j) =>
      j === subIndex ? { ...sub, ...patch } : sub,
    );
    return { ...s, failureSubWorkflow: nextSub };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 * @param {number} delta
 */
export function moveFailureStepInList(steps, parentIndex, subIndex, delta) {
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

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 * @param {number} subIndex
 */
export function removeFailureStepFromList(steps, parentIndex, subIndex) {
  return steps.map((s, i) => {
    if (i !== parentIndex) return s;
    /** @type {Array<Record<string, any>>} */
    const subSteps = Array.isArray(s.failureSubWorkflow)
      ? s.failureSubWorkflow
      : [];
    return {
      ...s,
      failureSubWorkflow: subSteps.filter((_, j) => j !== subIndex),
    };
  });
}

/**
 * @param {Array<Record<string, any>>} steps
 * @param {number} parentIndex
 */
export function removeFailureSubWorkflowInList(steps, parentIndex) {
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
 * @param {Array<Record<string, any>>} steps
 * @param {Record<string, any> | null | undefined} selected
 * @param {Record<string, any>} patch
 */
export function updateSelectedNodeStepInList(steps, selected, patch) {
  if (!selected) return steps;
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
  if (selected.subStepIndex !== null && selected.subStepIndex !== undefined) {
    if (selected.manualIndex !== null && selected.manualIndex !== undefined) {
      return updateManualStepInList(
        steps,
        selected.parentIndex,
        selected.manualIndex,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isFailureSubWorkflow) {
      return updateFailureStepInList(
        steps,
        selected.parentIndex,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isConflictSubWorkflow) {
      return updateConflictStepInList(
        steps,
        selected.parentIndex,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isMergedSubWorkflow) {
      return updateMergedStepInList(
        steps,
        selected.parentIndex,
        selected.subStepIndex,
        patch,
      );
    }
    if (selected.isActionFailureSubWorkflow) {
      return updateActionFailureStepInList(
        steps,
        selected.parentIndex,
        selected.subStepIndex,
        patch,
      );
    }
    return updateReviewStepInList(
      steps,
      selected.parentIndex,
      selected.subStepIndex,
      patch,
    );
  }
  return updateStepInList(steps, selected.index, patch);
}

/**
 * Moves whichever main, review, conflict, manual, or failure sub-workflow step a resolved selected node targets.
 * @param {Array<Record<string, any>>} steps
 * @param {Record<string, any> | null | undefined} selected
 * @param {number} delta
 */
export function moveSelectedNodeStepInList(steps, selected, delta) {
  if (!selected) return steps;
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
  return moveStepInList(steps, selected.index, delta);
}

/**
 * Removes whichever main, review, conflict, manual, or failure sub-workflow step a resolved selected node targets.
 * @param {Array<Record<string, any>>} steps
 * @param {Record<string, any> | null | undefined} selected
 */
export function removeSelectedNodeStepFromList(steps, selected) {
  if (!selected) return steps;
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
  return removeStepFromList(steps, selected.index);
}
