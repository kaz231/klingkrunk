export const APP_VIEW = Object.freeze({
  TASK: "task",
  PROJECTS: "projects",
  ORCHESTRATOR: "orchestrator",
  ISSUE_SPECS: "issue-specs",
  PERSONAS: "personas",
  ISSUES: "issues",
  GITHUB_ISSUES: "github-issues",
} as const);

export type AppView = (typeof APP_VIEW)[keyof typeof APP_VIEW];

export const PROJECT_SUBVIEW = Object.freeze({
  LIST: "list",
  DETAIL: "detail",
  WORKFLOWS: "workflows",
} as const);

export type ProjectSubview =
  (typeof PROJECT_SUBVIEW)[keyof typeof PROJECT_SUBVIEW];

export const PROJECT_TAB_KIND = Object.freeze({
  TERMINAL: "terminal",
  ISSUE_SPEC: "issue_spec",
  NEW_ISSUE_SPEC: "new_issue_spec",
} as const);

export type ProjectTabKind =
  (typeof PROJECT_TAB_KIND)[keyof typeof PROJECT_TAB_KIND];

export const DEFAULT_PROJECTS_BACK_LABEL = "Projects";
const FALLBACK_PROJECT_BACK_LABEL = "Project";

export interface ProjectNavState {
  view: string;
  projectId: number | null;
  returnTo: string;
}

export interface ProjectNavCandidate {
  id: number;
  name?: string;
}

export interface ResolvedProjectNav<T extends ProjectNavCandidate> {
  view: string;
  project: T | null;
  workflowsBackLabel: string;
}

export function createProjectNavState(): ProjectNavState {
  return {
    view: PROJECT_SUBVIEW.LIST,
    projectId: null,
    returnTo: PROJECT_SUBVIEW.LIST,
  };
}

export function openProjectDetailNav(projectId: number): ProjectNavState {
  return {
    view: PROJECT_SUBVIEW.DETAIL,
    projectId,
    returnTo: PROJECT_SUBVIEW.LIST,
  };
}

export function openProjectWorkflowsNav(
  projectId: number,
  returnTo: string = PROJECT_SUBVIEW.LIST,
): ProjectNavState {
  return {
    view: PROJECT_SUBVIEW.WORKFLOWS,
    projectId,
    returnTo:
      returnTo === PROJECT_SUBVIEW.DETAIL
        ? PROJECT_SUBVIEW.DETAIL
        : PROJECT_SUBVIEW.LIST,
  };
}

export function navigateProjectBack(
  navState: ProjectNavState | null | undefined,
): ProjectNavState {
  if (
    navState?.view === PROJECT_SUBVIEW.WORKFLOWS &&
    navState.returnTo === PROJECT_SUBVIEW.DETAIL &&
    navState.projectId != null
  ) {
    return openProjectDetailNav(navState.projectId);
  }
  return createProjectNavState();
}

/**
 * Resolve the active project subview against the current projects list.
 * Falls back to the projects list when the selected project is missing.
 */
export function resolveProjectNav<T extends ProjectNavCandidate>(
  navState: ProjectNavState | null | undefined,
  projects: readonly T[] | null | undefined,
): ResolvedProjectNav<T> {
  const isDetailOrWorkflows =
    navState?.view === PROJECT_SUBVIEW.DETAIL ||
    navState?.view === PROJECT_SUBVIEW.WORKFLOWS;

  if (!isDetailOrWorkflows || navState.projectId == null) {
    return {
      view: PROJECT_SUBVIEW.LIST,
      project: null,
      workflowsBackLabel: DEFAULT_PROJECTS_BACK_LABEL,
    };
  }

  const project = Array.isArray(projects)
    ? (projects.find((p) => p.id === navState.projectId) ?? null)
    : null;
  if (!project) {
    return {
      view: PROJECT_SUBVIEW.LIST,
      project: null,
      workflowsBackLabel: DEFAULT_PROJECTS_BACK_LABEL,
    };
  }

  const workflowsBackLabel =
    navState.view === PROJECT_SUBVIEW.WORKFLOWS &&
    navState.returnTo === PROJECT_SUBVIEW.DETAIL
      ? project.name?.trim() || FALLBACK_PROJECT_BACK_LABEL
      : DEFAULT_PROJECTS_BACK_LABEL;

  return {
    view: navState.view,
    project,
    workflowsBackLabel,
  };
}
