// @ts-check
import { formatAgentLabel } from "../codingAgents.js";
import {
  ISSUE_HOSTING,
  isGithubHosting,
  isJiraHosting,
} from "../issueHosting.js";
import { BADGE_VARIANT } from "../ui/components/Badge.svelte";
import {
  createWorkflowStep,
  formatJsCommandPreview,
  formatJsInstallPreview,
  getJsAddButtons,
  GITHUB_MCP_TOOLS,
  makeIssueUpdate,
  makeSlackNotification,
  moveStepInList,
  validateIssueUpdate,
} from "./stepSchema.js";

export const WORKTREE_NODE_ID = "worktree";
export const ADD_MAIN_NODE_ID = "add:main";

export const WORKFLOW_NODE_TYPE = Object.freeze({
  WORKTREE: "workflow_worktree",
  STEP: "workflow_step",
  SLACK_NOTIFICATION: "workflow_slack",
  ISSUE_UPDATE: "workflow_issue_update",
  REVIEW_TRIGGER: "workflow_review_trigger",
  ADD_NODE: "workflow_add",
});

export const WORKFLOW_EDGE_TYPE = Object.freeze({
  SEQUENCE: "sequence",
  ATTACHMENT: "attachment",
  REVIEW_BRANCH: "review_branch",
  REVIEW_SEQUENCE: "review_sequence",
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

export const WORKFLOW_STEP_TYPE = Object.freeze({
  SCRIPT: "script",
  AI_AGENT: "ai_agent",
  GITHUB_MCP: "github_mcp",
  COMMIT_PUSH: "commit_push",
  CREATE_PULL_REQUEST: "create_pull_request",
  JS_SCRIPT: "js_script",
  JS_INSTALL: "js_install",
});

export const SELECTED_NODE_KIND = Object.freeze({
  WORKTREE: "worktree",
  STEP: "step",
  SLACK: "slack",
  ISSUE_UPDATE: "issue_update",
  REVIEW_TRIGGER: "review_trigger",
  REVIEW_STEP: "review_step",
});

export const WORKFLOW_ADD_ORIENTATION = Object.freeze({
  HORIZONTAL: "horizontal",
  VERTICAL: "vertical",
});

export const ADD_TARGET_KIND = Object.freeze({
  MAIN_END: "main_end",
  STEP: "step",
  REVIEW_END: "review_end",
});

export const ADD_ELEMENT_KIND = Object.freeze({
  STEP: "step",
  REVIEW_STEP: "review_step",
  SLACK_NOTIFICATION: "slack_notification",
  ISSUE_UPDATE: "issue_update",
  REVIEW_SUB_WORKFLOW: "review_sub_workflow",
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

const MAIN_STEP_CATALOG = Object.freeze([
  Object.freeze({
    stepType: WORKFLOW_STEP_TYPE.SCRIPT,
    label: "Script",
    description: "Run a shell command in the task worktree.",
    badgeVariant: BADGE_VARIANT.NEUTRAL,
  }),
  Object.freeze({
    stepType: WORKFLOW_STEP_TYPE.AI_AGENT,
    label: "AI Agent",
    description: "Run a coding agent prompt against the repository.",
    badgeVariant: BADGE_VARIANT.HIGHLIGHT,
  }),
  Object.freeze({
    stepType: WORKFLOW_STEP_TYPE.GITHUB_MCP,
    label: "GitHub MCP",
    description: "Call a GitHub MCP tool with issue or PR parameters.",
    badgeVariant: BADGE_VARIANT.SUCCESS,
  }),
  Object.freeze({
    stepType: WORKFLOW_STEP_TYPE.COMMIT_PUSH,
    label: "Commit & Push",
    description: "Stage changes, generate a commit message, and push.",
    badgeVariant: BADGE_VARIANT.WARNING,
  }),
  Object.freeze({
    stepType: WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
    label: "Create Pull Request",
    description:
      "Open a GitHub pull request with optional review sub-workflow.",
    badgeVariant: BADGE_VARIANT.INFO,
  }),
]);

/** @type {Set<string>} */
const HORIZONTAL_EDGE_TYPES = new Set([
  WORKFLOW_EDGE_TYPE.ATTACHMENT,
  WORKFLOW_EDGE_TYPE.REVIEW_BRANCH,
  WORKFLOW_EDGE_TYPE.REVIEW_SEQUENCE,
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

/**
 * @param {string} value
 * @param {number} [maxLen]
 */
function truncateText(value, maxLen = 58) {
  const clean = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

/**
 * Checks if a project supports Jira or GitHub issue updates.
 * @param {Record<string, any> | null | undefined} project
 */
export function projectSupportsIssueUpdate(project) {
  const source = project?.issue_source ?? ISSUE_HOSTING.JIRA;
  return isJiraHosting(source) || isGithubHosting(source);
}

/**
 * @param {Record<string, any> | null | undefined} project
 */
export function isProjectGithubHosting(project) {
  return isGithubHosting(project?.issue_source ?? ISSUE_HOSTING.JIRA);
}

/**
 * Checks whether a single step's own fields are valid (matching stepSchema).
 * @param {Record<string, any>} step
 */
export function isStepConfigValid(step) {
  if (!step) return false;
  switch (step.stepType) {
    case WORKFLOW_STEP_TYPE.AI_AGENT:
      return (
        String(step.agent ?? "").trim().length > 0 &&
        String(step.prompt ?? "").trim().length > 0
      );
    case WORKFLOW_STEP_TYPE.GITHUB_MCP:
      return String(step.tool ?? "").trim().length > 0;
    case WORKFLOW_STEP_TYPE.COMMIT_PUSH: {
      const msg = String(step.messageTemplate ?? "");
      return (
        msg.trim().length > 0 &&
        (!msg.includes("{ai_summary}") ||
          String(step.agent ?? "").trim().length > 0)
      );
    }
    case WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST:
      return (
        String(step.agent ?? "").trim().length > 0 &&
        (String(step.templatePath ?? "").trim().length > 0 ||
          String(step.customTemplate ?? "").trim().length > 0)
      );
    case WORKFLOW_STEP_TYPE.JS_SCRIPT:
      return (
        String(step.packageManager ?? "").trim().length > 0 &&
        String(step.script ?? "").trim().length > 0
      );
    case WORKFLOW_STEP_TYPE.JS_INSTALL:
      return String(step.packageManager ?? "").trim().length > 0;
    default:
      return String(step.command ?? "").trim().length > 0;
  }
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
 * Returns compact display metadata for a workflow step node.
 * @param {Record<string, any>} step
 * @param {{ project?: Record<string, any> | null, context?: Record<string, any> }} [opts]
 */
export function summarizeWorkflowStep(
  step,
  { project = null, context = {} } = {},
) {
  const detectedAgents = context?.detectedAgents ?? [];
  const label = String(step?.label ?? "").trim();

  switch (step?.stepType) {
    case WORKFLOW_STEP_TYPE.AI_AGENT: {
      const agentId = String(step.agent ?? "").trim();
      const agentLabel = agentId ? formatAgentLabel(agentId) : "No agent";
      const agentDetected =
        !agentId ||
        detectedAgents.some(
          (/** @type {{ id?: string }} */ a) => a.id === agentId,
        );
      const promptSnippet = truncateText(step.prompt);
      return {
        typeLabel: "AI Agent",
        badgeVariant: BADGE_VARIANT.HIGHLIGHT,
        title: label || "AI Agent",
        subtitle: promptSnippet
          ? `${agentLabel} · ${promptSnippet}`
          : `${agentLabel} · Prompt required`,
        warning: !agentDetected ? "Not detected on this machine" : "",
        isValid: isStepConfigValid(step),
      };
    }
    case WORKFLOW_STEP_TYPE.GITHUB_MCP: {
      const toolInfo = GITHUB_MCP_TOOLS.find((t) => t.id === step.tool);
      const toolLabel = toolInfo?.label ?? (step.tool || "Select tool");
      return {
        typeLabel: "GitHub MCP",
        badgeVariant: BADGE_VARIANT.SUCCESS,
        title: label || toolLabel,
        subtitle: label
          ? toolLabel
          : step.repo
            ? `${step.owner || ""}/${step.repo}`
            : toolLabel,
        warning: !project?.github_connector_id
          ? "No GitHub account assigned to project"
          : "",
        isValid: isStepConfigValid(step),
      };
    }
    case WORKFLOW_STEP_TYPE.COMMIT_PUSH:
      return {
        typeLabel: "Commit & Push",
        badgeVariant: BADGE_VARIANT.WARNING,
        title: label || "Commit & Push",
        subtitle:
          truncateText(step.messageTemplate) || "Commit message required",
        warning: "",
        isValid: isStepConfigValid(step),
      };
    case WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST: {
      const mode = step.draft ? "Draft PR" : "Pull Request";
      const target = String(step.baseBranch ?? "").trim() || "main";
      return {
        typeLabel: "Create Pull Request",
        badgeVariant: BADGE_VARIANT.INFO,
        title: label || "Create Pull Request",
        subtitle: `${mode} → ${target}`,
        warning: !project?.github_connector_id
          ? "No GitHub account assigned to project"
          : "",
        isValid: isStepConfigValid(step),
      };
    }
    case WORKFLOW_STEP_TYPE.JS_SCRIPT: {
      const pm = step.packageManager || "npm";
      return {
        typeLabel: `Run ${pm} script`,
        badgeVariant: BADGE_VARIANT.WARNING,
        title: label || `Run ${pm} script`,
        subtitle: formatJsCommandPreview(step),
        warning: "",
        isValid: isStepConfigValid(step),
        isJs: true,
      };
    }
    case WORKFLOW_STEP_TYPE.JS_INSTALL: {
      const pm = step.packageManager || "npm";
      return {
        typeLabel: `Install ${pm} dependencies`,
        badgeVariant: BADGE_VARIANT.WARNING,
        title: label || `Install ${pm} dependencies`,
        subtitle: formatJsInstallPreview(step),
        warning: "",
        isValid: isStepConfigValid(step),
        isJs: true,
      };
    }
    default:
      return {
        typeLabel: "Script",
        badgeVariant: BADGE_VARIANT.NEUTRAL,
        title: label || "Script Step",
        subtitle: truncateText(step?.command) || "Command required",
        warning: "",
        isValid: isStepConfigValid(step),
      };
  }
}

/**
 * Returns whether a create_pull_request step should show its review sub-workflow branch.
 * @param {Record<string, any>} step
 */
export function hasVisibleReviewSubWorkflow(step) {
  if (!step || step.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST)
    return false;
  return (
    Boolean(step.reviewSubWorkflowEnabled) ||
    (Array.isArray(step.reviewSubWorkflow) && step.reviewSubWorkflow.length > 0)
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

    // 2c. PR Review Sub-Workflow branch
    if (hasVisibleReviewSubWorkflow(step)) {
      const subSteps = Array.isArray(step.reviewSubWorkflow)
        ? step.reviewSubWorkflow
        : [];
      const triggerId = reviewTriggerNodeId(step.localKey);
      nodes.push({
        id: triggerId,
        type: WORKFLOW_NODE_TYPE.REVIEW_TRIGGER,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.reviewTriggerWidth,
        height: layout.reviewTriggerHeight,
        data: {
          parentLocalKey: step.localKey,
          parentStepIndex: i,
          subStepCount: subSteps.length,
        },
      });
      edges.push(
        createEdge({
          source: nodeId,
          target: triggerId,
          type: WORKFLOW_EDGE_TYPE.REVIEW_BRANCH,
        }),
      );

      let prevReviewNodeId = triggerId;
      let reviewCursorX =
        sideStartX + layout.reviewTriggerWidth + layout.branchHorizontalGap;
      let reviewRowBottomY = sideCursorY + layout.reviewTriggerHeight;

      for (let j = 0; j < subSteps.length; j += 1) {
        const subStep = subSteps[j];
        const subId = reviewStepNodeId(step.localKey, subStep.localKey);
        const subSummary = summarizeWorkflowStep(subStep, { project, context });

        nodes.push({
          id: subId,
          type: WORKFLOW_NODE_TYPE.STEP,
          position: { x: reviewCursorX, y: sideCursorY },
          width: layout.reviewStepWidth,
          height: layout.reviewStepHeight,
          data: {
            step: subStep,
            index: j,
            totalSteps: subSteps.length,
            badge: `R${j + 1}`,
            isSubWorkflow: true,
            parentLocalKey: step.localKey,
            summary: subSummary,
          },
        });

        edges.push(
          createEdge({
            source: prevReviewNodeId,
            target: subId,
            type: WORKFLOW_EDGE_TYPE.REVIEW_SEQUENCE,
          }),
        );

        let subBottomY = sideCursorY + layout.reviewStepHeight;
        let subAttachY = subBottomY + layout.branchVerticalGap;

        if (subStep.slackNotification) {
          const subSlackId = slackNodeId(subStep.localKey);
          nodes.push({
            id: subSlackId,
            type: WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION,
            position: { x: reviewCursorX, y: subAttachY },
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
            position: { x: reviewCursorX, y: subAttachY },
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

        reviewRowBottomY = Math.max(reviewRowBottomY, subBottomY);
        prevReviewNodeId = subId;
        reviewCursorX += layout.reviewStepWidth + layout.branchHorizontalGap;
      }

      // Trailing round plus-button node for the review sub-workflow branch
      const reviewAddId = addReviewNodeId(step.localKey);
      const reviewAddY =
        sideCursorY +
        Math.round((layout.reviewTriggerHeight - layout.addNodeSize) / 2);
      nodes.push({
        id: reviewAddId,
        type: WORKFLOW_NODE_TYPE.ADD_NODE,
        position: { x: reviewCursorX, y: reviewAddY },
        width: layout.addNodeSize,
        height: layout.addNodeSize,
        data: {
          target: {
            kind: ADD_TARGET_KIND.REVIEW_END,
            parentLocalKey: step.localKey,
          },
          ariaLabel: `Add review sub-workflow step to ${summary.title}`,
          testId: "workflow-add-node-review",
          orientation: WORKFLOW_ADD_ORIENTATION.HORIZONTAL,
        },
      });
      edges.push(
        createEdge({
          source: prevReviewNodeId,
          target: reviewAddId,
          type: WORKFLOW_EDGE_TYPE.ADD,
          sourceHandle: WORKFLOW_HANDLE.RIGHT,
          targetHandle: WORKFLOW_HANDLE.LEFT,
          dashed: true,
        }),
      );

      rowBottomY = Math.max(rowBottomY, reviewRowBottomY);
      sideCursorY = reviewRowBottomY + layout.branchVerticalGap;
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
 * @param {{ includeCreatePr: boolean, context?: Record<string, any> }} params
 */
function buildStepOptions({ includeCreatePr, context = {} }) {
  const base = MAIN_STEP_CATALOG.filter(
    (item) =>
      includeCreatePr ||
      item.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
  ).map((item) => ({
    id: `step:${item.stepType}`,
    kind: includeCreatePr
      ? ADD_ELEMENT_KIND.STEP
      : ADD_ELEMENT_KIND.REVIEW_STEP,
    stepType: item.stepType,
    label: item.label,
    description: item.description,
    badgeVariant: item.badgeVariant,
    isJs: false,
  }));

  const jsTech = context?.techInfo?.javascript ?? {
    detected: (context?.jsInstallTargets?.length ?? 0) > 0,
    primary_package_manager: context?.primaryJsPm ?? "npm",
    packages: context?.jsPackages ?? [],
  };
  const jsButtons = getJsAddButtons(jsTech);
  const jsOptions = jsButtons.map((btn) => ({
    id: `step:${btn.type}`,
    kind: includeCreatePr
      ? ADD_ELEMENT_KIND.STEP
      : ADD_ELEMENT_KIND.REVIEW_STEP,
    stepType: btn.type,
    label: btn.label,
    description:
      btn.type === WORKFLOW_STEP_TYPE.JS_INSTALL
        ? "Install JavaScript package dependencies."
        : "Run a package.json script in the worktree.",
    badgeVariant: BADGE_VARIANT.WARNING,
    isJs: true,
  }));

  return [...base, ...jsOptions];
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
      stepOptions: buildStepOptions({ includeCreatePr: true, context }),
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
      stepOptions: buildStepOptions({ includeCreatePr: false, context }),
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

    if (projectSupportsIssueUpdate(project) && !step.issueUpdate) {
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

    return {
      title: `Add to ${summary.title}`,
      description:
        "Attach a side node to this step or insert a new workflow step after it.",
      stepOptions: buildStepOptions({ includeCreatePr: true, context }),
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
    if (option.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST) {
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

    if (option.kind === ADD_ELEMENT_KIND.ISSUE_UPDATE) {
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
  }

  return null;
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
