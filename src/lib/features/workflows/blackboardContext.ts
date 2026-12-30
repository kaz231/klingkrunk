import { WORKFLOW_STEP_TYPE } from "./steps/shared.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowStepLike,
} from "./types.js";

export const DEFAULT_STEP_KEY_PREFIX = "step";

export const BLACKBOARD_NAMESPACE = Object.freeze({
  WORKFLOW: "workflow",
  TASK: "task",
  STEPS: "steps",
} as const);

export type BlackboardNamespace =
  (typeof BLACKBOARD_NAMESPACE)[keyof typeof BLACKBOARD_NAMESPACE];

export const SUB_WORKFLOW_TRIGGER_KIND = Object.freeze({
  REVIEW: "review",
  CONFLICT: "conflict",
  MERGED: "merged",
  READY_FOR_REVIEW: "ready_for_review",
  ACTION_FAILURE: "action_failure",
  MANUAL: "manual",
  FAILURE: "failure",
} as const);

export type SubWorkflowTriggerKind =
  (typeof SUB_WORKFLOW_TRIGGER_KIND)[keyof typeof SUB_WORKFLOW_TRIGGER_KIND];

interface BlackboardFieldDescriptor {
  readonly key: string;
  readonly description: string;
}

interface SubWorkflowEventConfig {
  readonly key: string;
  readonly description: string;
  readonly fields: readonly BlackboardFieldDescriptor[];
}

const SUB_WORKFLOW_EVENT_CONFIGS: Readonly<
  Record<string, SubWorkflowEventConfig>
> = Object.freeze({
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
  [SUB_WORKFLOW_TRIGGER_KIND.READY_FOR_REVIEW]: Object.freeze({
    key: "pr_ready_for_review_event",
    description: "PR ready for review event",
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

export interface BlackboardTreeNode {
  id: string;
  label: string;
  path: string;
  description?: string;
  isLeaf: boolean;
  children?: BlackboardTreeNode[];
}

export interface AllocatedStepBlackboardKey<
  TStep extends WorkflowStepLike = WorkflowStepLike,
> {
  step: TStep;
  key: string;
  name: string;
}

export interface BuildBlackboardTreeOptions {
  steps?: readonly WorkflowStepLike[];
  stepIndex?: number;
  includeCurrentStep?: boolean;
  isSubWorkflow?: boolean;
  parentStepIndex?: number | null;
  triggerKind?: SubWorkflowTriggerKind | string | null;
  namespaces?: readonly string[];
}

const WORKFLOW_FIELDS: readonly BlackboardFieldDescriptor[] = Object.freeze([
  Object.freeze({ key: "project", description: "Project name" }),
  Object.freeze({ key: "repository", description: "Repository (owner/repo)" }),
  Object.freeze({ key: "branch", description: "Current git branch" }),
  Object.freeze({ key: "pr_url", description: "Pull request URL" }),
]);

const TASK_FIELDS: readonly BlackboardFieldDescriptor[] = Object.freeze([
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

const STEP_FIELDS: readonly BlackboardFieldDescriptor[] = Object.freeze([
  Object.freeze({ key: "name", description: "Step display name" }),
  Object.freeze({ key: "output", description: "Step output logs" }),
]);

const STEP_TYPE_FALLBACK_NAMES: Readonly<Record<string, string>> =
  Object.freeze({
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
 */
export function sanitizeStepName(name: string | null | undefined): string {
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
 */
export function getStepDisplayName(
  step: WorkflowStepLike | null | undefined,
): string {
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
 */
export function allocateStepBlackboardKeys<TStep extends WorkflowStepLike>(
  steps: readonly TStep[],
): AllocatedStepBlackboardKey<TStep>[] {
  const counts = new Map<string, number>();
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
 */
function buildStepsChildNode(
  key: string,
  description: string,
  fields: readonly BlackboardFieldDescriptor[],
): BlackboardTreeNode {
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
 */
export function buildBlackboardTree(
  options: BuildBlackboardTreeOptions = {},
): BlackboardTreeNode[] {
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
  const roots: BlackboardTreeNode[] = [];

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
    let visibleSteps: AllocatedStepBlackboardKey[] = [];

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

    const stepChildren: BlackboardTreeNode[] = visibleSteps.map(
      ({ key, name }) => buildStepsChildNode(key, name, STEP_FIELDS),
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

const EVENT_TO_BLACKBOARD_CONFIG: Readonly<
  Record<string, SubWorkflowEventConfig>
> = Object.freeze({
  [WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED]:
    SUB_WORKFLOW_EVENT_CONFIGS[SUB_WORKFLOW_TRIGGER_KIND.REVIEW],
  [WORKFLOW_NODE_EVENT.PR_CONFLICT]:
    SUB_WORKFLOW_EVENT_CONFIGS[SUB_WORKFLOW_TRIGGER_KIND.CONFLICT],
  [WORKFLOW_NODE_EVENT.MERGED]:
    SUB_WORKFLOW_EVENT_CONFIGS[SUB_WORKFLOW_TRIGGER_KIND.MERGED],
  [WORKFLOW_NODE_EVENT.PR_READY_FOR_REVIEW]:
    SUB_WORKFLOW_EVENT_CONFIGS[SUB_WORKFLOW_TRIGGER_KIND.READY_FOR_REVIEW],
  [WORKFLOW_NODE_EVENT.PR_ACTION_FAILED]:
    SUB_WORKFLOW_EVENT_CONFIGS[SUB_WORKFLOW_TRIGGER_KIND.ACTION_FAILURE],
  [WORKFLOW_NODE_EVENT.FAILED]:
    SUB_WORKFLOW_EVENT_CONFIGS[SUB_WORKFLOW_TRIGGER_KIND.FAILURE],
});

export interface BuildGraphBlackboardTreeOptions {
  nodes?: readonly WorkflowGraphNodeDraft[];
  edges?: readonly WorkflowGraphEdgeDraft[];
  targetNodeKey?: string | null;
  includeCurrentStep?: boolean;
}

/**
 * Builds the blackboard context tree for a node inside the unified workflow graph,
 * exposing `workflow`, `task`, all ancestor executable step outputs, and any
 * PR/failure event payloads along incoming paths.
 */
export function buildBlackboardTreeForGraphNode({
  nodes = [],
  edges = [],
  targetNodeKey = null,
  includeCurrentStep = false,
}: BuildGraphBlackboardTreeOptions = {}): BlackboardTreeNode[] {
  const baseRoots = buildBlackboardTree({
    steps: [],
    stepIndex: 0,
    namespaces: [BLACKBOARD_NAMESPACE.WORKFLOW, BLACKBOARD_NAMESPACE.TASK],
  });

  if (!targetNodeKey) {
    return baseRoots;
  }

  const executableNodes = nodes.filter(
    (n) =>
      n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
  );
  const allocated = allocateStepBlackboardKeys(
    executableNodes.map((n) => ({
      stepType: n.nodeType,
      label: n.label || n.step?.label || "",
      command: n.step?.command ?? "",
    })),
  );
  const keyByNodeKey = new Map<string, { key: string; name: string }>();
  executableNodes.forEach((n, idx) => {
    keyByNodeKey.set(n.nodeKey, {
      key: allocated[idx].key,
      name: allocated[idx].name,
    });
  });

  const revEdges = new Map<string, WorkflowGraphEdgeDraft[]>();
  for (const edge of edges) {
    const list = revEdges.get(edge.targetNodeKey) ?? [];
    list.push(edge);
    revEdges.set(edge.targetNodeKey, list);
  }

  const ancestorNodeKeys = new Set<string>();
  const eventConfigs = new Map<string, SubWorkflowEventConfig>();
  const visited = new Set<string>([targetNodeKey]);
  const queue = [targetNodeKey];

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const incoming of revEdges.get(current) ?? []) {
      const evCfg = EVENT_TO_BLACKBOARD_CONFIG[incoming.event];
      if (evCfg) {
        eventConfigs.set(evCfg.key, evCfg);
      }
      if (!visited.has(incoming.sourceNodeKey)) {
        visited.add(incoming.sourceNodeKey);
        ancestorNodeKeys.add(incoming.sourceNodeKey);
        queue.push(incoming.sourceNodeKey);
      }
    }
  }

  if (includeCurrentStep) {
    ancestorNodeKeys.add(targetNodeKey);
  }

  const stepChildren: BlackboardTreeNode[] = [];
  for (const node of executableNodes) {
    if (!ancestorNodeKeys.has(node.nodeKey)) continue;
    const entry = keyByNodeKey.get(node.nodeKey);
    if (!entry) continue;
    stepChildren.push(buildStepsChildNode(entry.key, entry.name, STEP_FIELDS));
  }
  for (const evCfg of eventConfigs.values()) {
    stepChildren.push(
      buildStepsChildNode(evCfg.key, evCfg.description, evCfg.fields),
    );
  }

  if (stepChildren.length > 0) {
    baseRoots.push({
      id: BLACKBOARD_NAMESPACE.STEPS,
      label: "steps",
      path: BLACKBOARD_NAMESPACE.STEPS,
      description: "Previous step and event context",
      isLeaf: false,
      children: stepChildren,
    });
  }

  return baseRoots;
}

/**
 * Collects all valid leaf JSON paths from a blackboard tree.
 */
export function collectLeafPaths(
  nodes: readonly BlackboardTreeNode[],
): Set<string> {
  const paths = new Set<string>();
  function walk(list: readonly BlackboardTreeNode[] | undefined): void {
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
 */
export function formatBlackboardPlaceholder(
  path: string | null | undefined,
): string {
  const trimmed = String(path ?? "").trim();
  return trimmed ? `{${trimmed}}` : "";
}

/**
 * Appends a blackboard placeholder to the end of a field value.
 */
export function appendBlackboardPlaceholder(
  currentValue: string | null | undefined,
  path: string,
): string {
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
 */
export function findUnresolvedPlaceholders(
  text: string | null | undefined,
  tree: readonly BlackboardTreeNode[],
  extraValidTokens: readonly string[] = [],
): string[] {
  const input = String(text ?? "");
  if (!input.includes("{")) return [];

  const validPaths = collectLeafPaths(tree);
  for (const extra of extraValidTokens) {
    if (extra) validPaths.add(extra);
  }

  const unresolved: string[] = [];
  const seen = new Set<string>();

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
 */
export function normalizeBlackboardExamples(
  raw: unknown,
): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return raw as Record<string, string[]>;
}

/**
 * Extracts up to `limit` non-empty string example values for a blackboard path.
 */
export function getBlackboardExamplesForPath(
  examplesByKey: Record<string, unknown> | null | undefined,
  path: string,
  limit: number = MAX_BLACKBOARD_EXAMPLES_PER_KEY,
): string[] {
  const raw = examplesByKey?.[path];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (value): value is string =>
        typeof value === "string" && value.trim().length > 0,
    )
    .slice(0, limit);
}
