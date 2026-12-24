// @ts-check
import { WORKFLOW_STEP_TYPE } from "./steps/shared.js";

export const DEFAULT_STEP_KEY_PREFIX = "step";

export const BLACKBOARD_NAMESPACE = Object.freeze({
  WORKFLOW: "workflow",
  TASK: "task",
  STEPS: "steps",
});

export const SUB_WORKFLOW_TRIGGER_KIND = Object.freeze({
  REVIEW: "review",
  CONFLICT: "conflict",
  MERGED: "merged",
  ACTION_FAILURE: "action_failure",
  MANUAL: "manual",
  FAILURE: "failure",
});

/** @type {Record<string, { key: string, description: string, fields: readonly { key: string, description: string }[] }>} */
const SUB_WORKFLOW_EVENT_CONFIGS = Object.freeze({
  [SUB_WORKFLOW_TRIGGER_KIND.REVIEW]: Object.freeze({
    key: "code_review_event",
    description: "PR review event",
    fields: Object.freeze([
      Object.freeze({
        key: "output",
        description: "Formatted review comments",
      }),
    ]),
  }),
  [SUB_WORKFLOW_TRIGGER_KIND.CONFLICT]: Object.freeze({
    key: "pr_conflict_event",
    description: "PR conflict event",
    fields: Object.freeze([
      Object.freeze({
        key: "target_branch",
        description: "Target base branch",
      }),
      Object.freeze({
        key: "status",
        description: "Conflict details and files",
      }),
    ]),
  }),
  [SUB_WORKFLOW_TRIGGER_KIND.MERGED]: Object.freeze({
    key: "pr_merged_event",
    description: "PR merged event",
    fields: Object.freeze([
      Object.freeze({
        key: "source_branch",
        description: "Source head branch",
      }),
      Object.freeze({
        key: "target_branch",
        description: "Target base branch",
      }),
      Object.freeze({
        key: "pr_title",
        description: "Pull request title",
      }),
    ]),
  }),
  [SUB_WORKFLOW_TRIGGER_KIND.ACTION_FAILURE]: Object.freeze({
    key: "pr_action_failure_event",
    description: "GitHub Action failure event",
    fields: Object.freeze([
      Object.freeze({
        key: "workflow",
        description: "GitHub Actions workflow name",
      }),
      Object.freeze({
        key: "status",
        description: "Run status (failed or cancelled)",
      }),
      Object.freeze({
        key: "step",
        description: "Failed or cancelled step name",
      }),
      Object.freeze({
        key: "logs",
        description: "Failure logs from GitHub Action",
      }),
    ]),
  }),
  [SUB_WORKFLOW_TRIGGER_KIND.MANUAL]: Object.freeze({
    key: "manual_event",
    description: "Manual trigger event",
    fields: Object.freeze([
      Object.freeze({
        key: "prompt",
        description: "Manual input prompt",
      }),
    ]),
  }),
  [SUB_WORKFLOW_TRIGGER_KIND.FAILURE]: Object.freeze({
    key: "failure_event",
    description: "Failure trigger event",
    fields: Object.freeze([
      Object.freeze({
        key: "output",
        description: "Failure output log",
      }),
    ]),
  }),
});

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   path: string,
 *   description?: string,
 *   isLeaf: boolean,
 *   children?: BlackboardTreeNode[],
 * }} BlackboardTreeNode
 */

const WORKFLOW_FIELDS = Object.freeze([
  Object.freeze({ key: "project", description: "Project name" }),
  Object.freeze({ key: "repository", description: "Repository (owner/repo)" }),
  Object.freeze({ key: "branch", description: "Current git branch" }),
  Object.freeze({ key: "pr_url", description: "Pull request URL" }),
]);

const TASK_FIELDS = Object.freeze([
  Object.freeze({ key: "key", description: "Issue key" }),
  Object.freeze({ key: "key.lowercase", description: "Lowercase issue key" }),
  Object.freeze({ key: "title", description: "Issue title" }),
  Object.freeze({ key: "description", description: "Issue description" }),
  Object.freeze({ key: "url", description: "Issue URL" }),
  Object.freeze({
    key: "additional_context",
    description: "Additional task context",
  }),
]);

const STEP_FIELDS = Object.freeze([
  Object.freeze({ key: "name", description: "Step display name" }),
  Object.freeze({ key: "output", description: "Step output logs" }),
]);

/** @type {Record<string, string>} */
const STEP_TYPE_FALLBACK_NAMES = Object.freeze({
  [WORKFLOW_STEP_TYPE.AI_AGENT]: "AI Agent",
  [WORKFLOW_STEP_TYPE.COMMIT_PUSH]: "Commit & Push",
  [WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST]: "Create Pull Request",
  [WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION]: "Update PR Description",
  [WORKFLOW_STEP_TYPE.GITHUB_MCP]: "GitHub MCP",
  [WORKFLOW_STEP_TYPE.ISSUE_UPDATE]: "Update Issue",
  [WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION]: "Slack Notification",
  [WORKFLOW_STEP_TYPE.JS_INSTALL]: "Install Dependencies",
  [WORKFLOW_STEP_TYPE.JS_SCRIPT]: "JS Script",
  [WORKFLOW_STEP_TYPE.MAKEFILE]: "Makefile",
  [WORKFLOW_STEP_TYPE.SCRIPT]: "Script",
});

/**
 * Sanitizes a step name to lowercase snake_case, matching the backend
 * `workflow_runner::blackboard::sanitize_step_name` rules.
 * @param {string | null | undefined} name
 * @returns {string}
 */
export function sanitizeStepName(name) {
  const raw = String(name ?? "");
  let sanitized = "";
  let prevUnderscore = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (/[a-zA-Z0-9]/.test(ch)) {
      sanitized += ch.toLowerCase();
      prevUnderscore = false;
    } else if (!prevUnderscore && sanitized.length > 0) {
      sanitized += "_";
      prevUnderscore = true;
    }
  }

  while (sanitized.endsWith("_")) {
    sanitized = sanitized.slice(0, -1);
  }

  return sanitized || DEFAULT_STEP_KEY_PREFIX;
}

/**
 * Derives the display name for a workflow step matching backend step title resolution.
 * @param {Record<string, any> | null | undefined} step
 * @returns {string}
 */
export function getStepDisplayName(step) {
  const label = String(step?.label ?? "").trim();
  if (label) return label;
  const command = String(step?.command ?? "").trim();
  if (command) return command;
  const stepType = String(step?.stepType ?? "");
  return STEP_TYPE_FALLBACK_NAMES[stepType] ?? "Step";
}

/**
 * Allocates 1-based blackboard keys (`<sanitized_name>_<counter>`) for an ordered
 * list of main workflow steps, matching `Blackboard::next_step_key`.
 * @param {Array<Record<string, any>>} steps
 * @returns {Array<{ step: Record<string, any>, key: string, name: string }>}
 */
export function allocateStepBlackboardKeys(steps) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  return (Array.isArray(steps) ? steps : []).map((step) => {
    const name = getStepDisplayName(step);
    const prefix = sanitizeStepName(name);
    const next = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, next);
    return {
      step,
      key: `${prefix}_${next}`,
      name,
    };
  });
}

/**
 * Builds a branch node under `steps` for either a workflow step or a triggering event.
 * @param {string} key
 * @param {string} description
 * @param {readonly { key: string, description: string }[]} fields
 * @returns {BlackboardTreeNode}
 */
function buildStepsChildNode(key, description, fields) {
  return {
    id: `steps.${key}`,
    label: key,
    path: `steps.${key}`,
    description,
    isLeaf: false,
    children: fields.map(({ key: fieldKey, description: fieldDesc }) => ({
      id: `steps.${key}.${fieldKey}`,
      label: fieldKey,
      path: `steps.${key}.${fieldKey}`,
      description: fieldDesc,
      isLeaf: true,
    })),
  };
}

/**
 * Builds the expandable blackboard tree for a workflow step editor.
 *
 * - Main workflow steps receive `workflow`, `task`, and all prior `steps` (before `stepIndex`).
 * - Sidekick nodes (e.g. Slack) with `includeCurrentStep: true` also include `stepIndex`.
 * - Sub-workflow steps (`isSubWorkflow: true`) are restricted to `workflow`, `task`,
 *   the parent step namespace (`parentStepIndex`), and the triggering event (`triggerKind`).
 *
 * @param {{
 *   steps?: Array<Record<string, any>>,
 *   stepIndex?: number,
 *   includeCurrentStep?: boolean,
 *   isSubWorkflow?: boolean,
 *   parentStepIndex?: number | null,
 *   triggerKind?: string | null,
 *   namespaces?: readonly string[],
 * }} [options]
 * @returns {BlackboardTreeNode[]}
 */
export function buildBlackboardTree(options = {}) {
  const {
    steps = [],
    stepIndex = 0,
    includeCurrentStep = false,
    isSubWorkflow = false,
    parentStepIndex = null,
    triggerKind = null,
    namespaces = [
      BLACKBOARD_NAMESPACE.WORKFLOW,
      BLACKBOARD_NAMESPACE.TASK,
      BLACKBOARD_NAMESPACE.STEPS,
    ],
  } = options;

  const allowed = new Set(namespaces);
  /** @type {BlackboardTreeNode[]} */
  const roots = [];

  if (allowed.has(BLACKBOARD_NAMESPACE.WORKFLOW)) {
    roots.push({
      id: BLACKBOARD_NAMESPACE.WORKFLOW,
      label: "workflow",
      path: BLACKBOARD_NAMESPACE.WORKFLOW,
      description: "Workflow metadata",
      isLeaf: false,
      children: WORKFLOW_FIELDS.map(({ key, description }) => ({
        id: `workflow.${key}`,
        label: key,
        path: `workflow.${key}`,
        description,
        isLeaf: true,
      })),
    });
  }

  if (allowed.has(BLACKBOARD_NAMESPACE.TASK)) {
    roots.push({
      id: BLACKBOARD_NAMESPACE.TASK,
      label: "task",
      path: BLACKBOARD_NAMESPACE.TASK,
      description: "Task issue fields",
      isLeaf: false,
      children: TASK_FIELDS.map(({ key, description }) => ({
        id: `task.${key}`,
        label: key,
        path: `task.${key}`,
        description,
        isLeaf: true,
      })),
    });
  }

  if (allowed.has(BLACKBOARD_NAMESPACE.STEPS)) {
    const allocated = allocateStepBlackboardKeys(steps);
    /** @type {Array<{ step: Record<string, any>, key: string, name: string }>} */
    let visibleSteps = [];

    if (isSubWorkflow) {
      if (
        typeof parentStepIndex === "number" &&
        parentStepIndex >= 0 &&
        parentStepIndex < allocated.length
      ) {
        visibleSteps = [allocated[parentStepIndex]];
      }
    } else {
      const endIndex = includeCurrentStep
        ? Math.min(stepIndex + 1, allocated.length)
        : Math.max(0, Math.min(stepIndex, allocated.length));
      visibleSteps = allocated.slice(0, endIndex);
    }

    const eventConfig =
      isSubWorkflow && triggerKind
        ? (SUB_WORKFLOW_EVENT_CONFIGS[triggerKind] ?? null)
        : null;

    /** @type {BlackboardTreeNode[]} */
    const stepChildren = visibleSteps.map(({ key, name }) =>
      buildStepsChildNode(key, name, STEP_FIELDS),
    );
    if (eventConfig) {
      stepChildren.push(
        buildStepsChildNode(
          eventConfig.key,
          eventConfig.description,
          eventConfig.fields,
        ),
      );
    }

    if (stepChildren.length > 0) {
      roots.push({
        id: BLACKBOARD_NAMESPACE.STEPS,
        label: "steps",
        path: BLACKBOARD_NAMESPACE.STEPS,
        description: isSubWorkflow
          ? "Parent step and event context"
          : "Previous step outputs",
        isLeaf: false,
        children: stepChildren,
      });
    }
  }

  return roots;
}

/**
 * Collects all valid leaf JSON paths from a blackboard tree.
 * @param {readonly BlackboardTreeNode[]} nodes
 * @returns {Set<string>}
 */
export function collectLeafPaths(nodes) {
  /** @type {Set<string>} */
  const paths = new Set();
  /** @param {readonly BlackboardTreeNode[] | undefined} list */
  function walk(list) {
    if (!Array.isArray(list)) return;
    for (const node of list) {
      if (node.isLeaf && node.path) {
        paths.add(node.path);
      }
      if (node.children) {
        walk(node.children);
      }
    }
  }
  walk(nodes);
  return paths;
}

/**
 * Formats a dot-separated blackboard JSON path as a single-brace placeholder.
 * @param {string | null | undefined} path
 * @returns {string}
 */
export function formatBlackboardPlaceholder(path) {
  const trimmed = String(path ?? "").trim();
  return trimmed ? `{${trimmed}}` : "";
}

/**
 * Appends a blackboard placeholder to the end of a field value.
 * @param {string | null | undefined} currentValue
 * @param {string} path
 * @returns {string}
 */
export function appendBlackboardPlaceholder(currentValue, path) {
  const token = formatBlackboardPlaceholder(path);
  const current = String(currentValue ?? "");
  if (!token) return current;
  if (!current) return token;
  if (/[\s\-/]$/.test(current)) {
    return `${current}${token}`;
  }
  return `${current} ${token}`;
}

const PLACEHOLDER_TOKEN_RE = /\{([a-zA-Z0-9_.-]+)\}/g;

/**
 * Finds all single-brace placeholder tokens in `text` that do not match a valid
 * leaf path in `tree` (or `extraValidTokens`).
 * @param {string | null | undefined} text
 * @param {readonly BlackboardTreeNode[]} tree
 * @param {readonly string[]} [extraValidTokens]
 * @returns {string[]}
 */
export function findUnresolvedPlaceholders(text, tree, extraValidTokens = []) {
  const input = String(text ?? "");
  if (!input.includes("{")) return [];

  const validPaths = collectLeafPaths(tree);
  for (const extra of extraValidTokens) {
    if (extra) validPaths.add(extra);
  }

  /** @type {string[]} */
  const unresolved = [];
  /** @type {Set<string>} */
  const seen = new Set();

  PLACEHOLDER_TOKEN_RE.lastIndex = 0;
  let match = PLACEHOLDER_TOKEN_RE.exec(input);
  while (match !== null) {
    const token = match[0];
    const inner = match[1];
    if (!validPaths.has(inner) && !seen.has(token)) {
      seen.add(token);
      unresolved.push(token);
    }
    match = PLACEHOLDER_TOKEN_RE.exec(input);
  }

  return unresolved;
}

export const MAX_BLACKBOARD_EXAMPLES_PER_KEY = 3;

/**
 * Normalizes a raw blackboard examples payload returned by the backend into a
 * plain record mapping dot-separated keys to string arrays.
 * @param {unknown} raw
 * @returns {Record<string, string[]>}
 */
export function normalizeBlackboardExamples(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return /** @type {Record<string, string[]>} */ (raw);
}

/**
 * Extracts up to `limit` non-empty string example values for a blackboard path.
 * @param {Record<string, unknown> | null | undefined} examplesByKey
 * @param {string} path
 * @param {number} [limit]
 * @returns {string[]}
 */
export function getBlackboardExamplesForPath(
  examplesByKey,
  path,
  limit = MAX_BLACKBOARD_EXAMPLES_PER_KEY,
) {
  const raw = examplesByKey?.[path];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((value) => typeof value === "string" && value.trim().length > 0)
    .slice(0, limit);
}
