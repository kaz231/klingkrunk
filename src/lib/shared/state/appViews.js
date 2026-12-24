// @ts-check

export const APP_VIEW = Object.freeze({
  TASK: "task",
  PROJECTS: "projects",
  ORCHESTRATOR: "orchestrator",
  ISSUE_SPECS: "issue-specs",
  PERSONAS: "personas",
  ISSUES: "issues",
  GITHUB_ISSUES: "github-issues",
});

export const PROJECT_SUBVIEW = Object.freeze({
  LIST: "list",
  DETAIL: "detail",
  WORKFLOWS: "workflows",
});

export const PROJECT_TAB_KIND = Object.freeze({
  TERMINAL: "terminal",
  ISSUE_SPEC: "issue_spec",
  NEW_ISSUE_SPEC: "new_issue_spec",
});

export const DEFAULT_PROJECTS_BACK_LABEL = "Projects";
const FALLBACK_PROJECT_BACK_LABEL = "Project";

/**
 * @typedef {Object} ProjectNavState
 * @property {string} view
 * @property {number | null} projectId
 * @property {string} returnTo
 */

/**
 * @returns {ProjectNavState}
 */
export function createProjectNavState() {
  return {
    view: PROJECT_SUBVIEW.LIST,
    projectId: null,
    returnTo: PROJECT_SUBVIEW.LIST,
  };
}

/**
 * @param {number} projectId
 * @returns {ProjectNavState}
 */
export function openProjectDetailNav(projectId) {
  return {
    view: PROJECT_SUBVIEW.DETAIL,
    projectId,
    returnTo: PROJECT_SUBVIEW.LIST,
  };
}

/**
 * @param {number} projectId
 * @param {string} [returnTo]
 * @returns {ProjectNavState}
 */
export function openProjectWorkflowsNav(
  projectId,
  returnTo = PROJECT_SUBVIEW.LIST,
) {
  return {
    view: PROJECT_SUBVIEW.WORKFLOWS,
    projectId,
    returnTo:
      returnTo === PROJECT_SUBVIEW.DETAIL
        ? PROJECT_SUBVIEW.DETAIL
        : PROJECT_SUBVIEW.LIST,
  };
}

/**
 * @param {ProjectNavState | null | undefined} navState
 * @returns {ProjectNavState}
 */
export function navigateProjectBack(navState) {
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
 *
 * @template {{ id: number, name?: string }} T
 * @param {ProjectNavState | null | undefined} navState
 * @param {T[]} projects
 * @returns {{ view: string, project: T | null, workflowsBackLabel: string }}
 */
export function resolveProjectNav(navState, projects) {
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
