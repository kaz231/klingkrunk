// @ts-check

export const PENDING_SPEC_TASK_STATUS = Object.freeze({
  DESCRIBING: "describing",
  GENERATING: "generating",
  WAITING_FOR_APPROVAL: "waiting_for_approval",
  REGENERATING: "regenerating",
});

export const PENDING_SPEC_TASK_STATUS_LABEL = Object.freeze({
  [PENDING_SPEC_TASK_STATUS.DESCRIBING]: "Describing",
  [PENDING_SPEC_TASK_STATUS.GENERATING]: "Generating",
  [PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL]: "Waiting for approval",
  [PENDING_SPEC_TASK_STATUS.REGENERATING]: "Regenerating",
});

/**
 * @typedef {(typeof PENDING_SPEC_TASK_STATUS)[keyof typeof PENDING_SPEC_TASK_STATUS]} PendingSpecTaskStatus
 */

/**
 * @typedef {Object} SpecTabDraftState
 * @property {string} userDescription
 * @property {boolean} reviewDraftFirst
 * @property {boolean} generating
 * @property {string | null} activeRequestId
 * @property {Array<{ request_id?: string, message: string, kind?: string }>} progressLog
 * @property {boolean} showProgressDetails
 * @property {{ title: string, description: string, subtasks?: Array<{ title: string, description: string }>, files?: Array<{ name: string, path: string, lines?: string | null }> } | null} draft
 * @property {string} draftTitle
 * @property {string} draftDescription
 * @property {Array<{ title: string, description: string }>} draftSubtasks
 * @property {string} regenFeedback
 * @property {boolean} creating
 * @property {string} errorMsg
 * @property {number} epoch
 * @property {{
 *   key: string,
 *   number?: number | null,
 *   repo?: string | null,
 *   url?: string | null,
 *   hosting: "jira" | "github",
 *   currentTitle: string,
 *   currentDescription: string,
 * } | null} editIssue
 */

/**
 * @typedef {Object} PendingSpecTaskItem
 * @property {string} tabId
 * @property {number} projectId
 * @property {number} specId
 * @property {string} specTitle
 * @property {string} projectName
 * @property {PendingSpecTaskStatus} status
 * @property {string} statusLabel
 */

/**
 * Create a clean initial draft state for an issue spec tab or runner.
 *
 * @param {Partial<SpecTabDraftState>} [overrides]
 * @returns {SpecTabDraftState}
 */
export function createSpecTabDraftState(overrides = {}) {
  return {
    userDescription: "",
    reviewDraftFirst: true,
    generating: false,
    activeRequestId: null,
    progressLog: [],
    showProgressDetails: true,
    draft: null,
    draftTitle: "",
    draftDescription: "",
    draftSubtasks: [],
    regenFeedback: "",
    creating: false,
    errorMsg: "",
    epoch: 0,
    editIssue: null,
    ...overrides,
  };
}

/**
 * Derive the current pending spec task status from its draft state.
 *
 * @param {Partial<SpecTabDraftState> | null | undefined} draftState
 * @returns {PendingSpecTaskStatus}
 */
export function resolvePendingSpecTaskStatus(draftState) {
  if (!draftState || typeof draftState !== "object") {
    return PENDING_SPEC_TASK_STATUS.DESCRIBING;
  }
  if (draftState.generating && draftState.draft) {
    return PENDING_SPEC_TASK_STATUS.REGENERATING;
  }
  if (draftState.generating) {
    return PENDING_SPEC_TASK_STATUS.GENERATING;
  }
  if (draftState.draft) {
    return PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL;
  }
  return PENDING_SPEC_TASK_STATUS.DESCRIBING;
}

/**
 * Return the human-readable label for a pending spec task status.
 *
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function formatPendingSpecTaskStatusLabel(status) {
  if (status && status in PENDING_SPEC_TASK_STATUS_LABEL) {
    return PENDING_SPEC_TASK_STATUS_LABEL[
      /** @type {PendingSpecTaskStatus} */ (status)
    ];
  }
  return PENDING_SPEC_TASK_STATUS_LABEL[PENDING_SPEC_TASK_STATUS.DESCRIBING];
}

/**
 * Build the list of pending spec tasks across all projects from open issue tabs
 * and their preserved draft states.
 *
 * @param {{
 *   issueTabs?: Array<{ id: string, projectId: number, specId: number, title?: string | null }> | null,
 *   issueTabDrafts?: Record<string, Partial<SpecTabDraftState>> | null,
 *   projects?: Array<{ id: number, name?: string | null }> | null,
 *   issueSpecs?: Array<{ id: number, title?: string | null, project_name?: string | null }> | null,
 * }} [params]
 * @returns {PendingSpecTaskItem[]}
 */
export function buildPendingSpecTasks({
  issueTabs = [],
  issueTabDrafts = {},
  projects = [],
  issueSpecs = [],
} = {}) {
  if (!Array.isArray(issueTabs) || issueTabs.length === 0) {
    return [];
  }

  const projectsById = new Map();
  if (Array.isArray(projects)) {
    for (const project of projects) {
      if (project && project.id != null) {
        projectsById.set(project.id, project);
      }
    }
  }

  const specsById = new Map();
  if (Array.isArray(issueSpecs)) {
    for (const spec of issueSpecs) {
      if (spec && spec.id != null) {
        specsById.set(spec.id, spec);
      }
    }
  }

  /** @type {PendingSpecTaskItem[]} */
  const items = [];
  for (const tab of issueTabs) {
    if (!tab || !tab.id || tab.projectId == null) continue;
    const project = projectsById.get(tab.projectId);
    const spec = specsById.get(tab.specId);
    const draftState = issueTabDrafts?.[tab.id] ?? null;
    const status = resolvePendingSpecTaskStatus(draftState);

    const baseSpecTitle =
      (typeof spec?.title === "string" && spec.title.trim()) ||
      (typeof tab.title === "string" && tab.title.trim()) ||
      "Issue Spec";
    const editKey =
      typeof draftState?.editIssue?.key === "string"
        ? draftState.editIssue.key.trim()
        : "";
    const specTitle = editKey ? `Refine ${editKey}` : baseSpecTitle;
    const projectName =
      (typeof project?.name === "string" && project.name.trim()) ||
      (typeof spec?.project_name === "string" && spec.project_name.trim()) ||
      "Untitled project";

    items.push({
      tabId: tab.id,
      projectId: tab.projectId,
      specId: tab.specId,
      specTitle,
      projectName,
      status,
      statusLabel: formatPendingSpecTaskStatusLabel(status),
    });
  }

  return items;
}
