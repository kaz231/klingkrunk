import type { IssueHosting } from "$lib/shared/utils/issueHosting.js";
import type { GeneratedIssueDraft, SubtaskDraft } from "./types.js";

export const PENDING_SPEC_TASK_STATUS = Object.freeze({
  DESCRIBING: "describing",
  GENERATING: "generating",
  WAITING_FOR_APPROVAL: "waiting_for_approval",
  REGENERATING: "regenerating",
} as const);

export type PendingSpecTaskStatus =
  (typeof PENDING_SPEC_TASK_STATUS)[keyof typeof PENDING_SPEC_TASK_STATUS];

export const PENDING_SPEC_TASK_STATUS_LABEL = Object.freeze({
  [PENDING_SPEC_TASK_STATUS.DESCRIBING]: "Describing",
  [PENDING_SPEC_TASK_STATUS.GENERATING]: "Generating",
  [PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL]: "Waiting for approval",
  [PENDING_SPEC_TASK_STATUS.REGENERATING]: "Regenerating",
} as const);

export interface ProgressLogEntry {
  request_id?: string;
  message: string;
  kind?: string;
}

export interface SpecTabEditIssue {
  key: string;
  number?: number | null;
  repo?: string | null;
  url?: string | null;
  hosting?: IssueHosting | null;
  currentTitle: string;
  currentDescription: string;
}

export interface SpecTabDraftState {
  userDescription: string;
  reviewDraftFirst: boolean;
  generating: boolean;
  activeRequestId: string | null;
  progressLog: ProgressLogEntry[];
  showProgressDetails: boolean;
  draft: GeneratedIssueDraft | null;
  draftTitle: string;
  draftDescription: string;
  draftSubtasks: SubtaskDraft[];
  regenFeedback: string;
  creating: boolean;
  errorMsg: string;
  epoch: number;
  editIssue: SpecTabEditIssue | null;
}

export interface PendingSpecTaskItem {
  tabId: string;
  projectId: number;
  specId: number;
  specTitle: string;
  projectName: string;
  status: PendingSpecTaskStatus;
  statusLabel: string;
}

export interface BuildPendingSpecTasksParams {
  issueTabs?:
    | readonly {
        id: string;
        projectId: number;
        specId: number;
        title?: string | null;
      }[]
    | null;
  issueTabDrafts?: Record<string, Partial<SpecTabDraftState>> | null;
  projects?: readonly { id: number; name?: string | null }[] | null;
  issueSpecs?:
    | readonly {
        id: number;
        title?: string | null;
        project_name?: string | null;
      }[]
    | null;
}

/**
 * Create a clean initial draft state for an issue spec tab or runner.
 */
export function createSpecTabDraftState(
  overrides: Partial<SpecTabDraftState> = {},
): SpecTabDraftState {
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
 */
export function resolvePendingSpecTaskStatus(
  draftState: Partial<SpecTabDraftState> | null | undefined,
): PendingSpecTaskStatus {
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
 */
export function formatPendingSpecTaskStatusLabel(
  status: string | null | undefined,
): string {
  if (status && status in PENDING_SPEC_TASK_STATUS_LABEL) {
    return PENDING_SPEC_TASK_STATUS_LABEL[status as PendingSpecTaskStatus];
  }
  return PENDING_SPEC_TASK_STATUS_LABEL[PENDING_SPEC_TASK_STATUS.DESCRIBING];
}

/**
 * Build the list of pending spec tasks across all projects from open issue tabs
 * and their preserved draft states.
 */
export function buildPendingSpecTasks({
  issueTabs = [],
  issueTabDrafts = {},
  projects = [],
  issueSpecs = [],
}: BuildPendingSpecTasksParams = {}): PendingSpecTaskItem[] {
  if (!Array.isArray(issueTabs) || issueTabs.length === 0) {
    return [];
  }

  const projectsById = new Map<number, { id: number; name?: string | null }>();
  if (Array.isArray(projects)) {
    for (const project of projects) {
      if (project && project.id != null) {
        projectsById.set(project.id, project);
      }
    }
  }

  const specsById = new Map<
    number,
    { id: number; title?: string | null; project_name?: string | null }
  >();
  if (Array.isArray(issueSpecs)) {
    for (const spec of issueSpecs) {
      if (spec && spec.id != null) {
        specsById.set(spec.id, spec);
      }
    }
  }

  const items: PendingSpecTaskItem[] = [];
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
