import { describe, expect, it } from "vitest";
import {
  PROJECT_SUBVIEW,
  createProjectNavState,
  navigateProjectBack,
  openProjectDetailNav,
  openProjectWorkflowsNav,
  resolveProjectNav,
} from "./appViews.js";

describe("project navigation helpers", () => {
  const projects = [
    { id: 1, name: "klingkrunk" },
    { id: 2, name: "beta-lib" },
  ];

  it("starts on the projects list view", () => {
    const state = createProjectNavState();
    expect(state).toEqual({
      view: PROJECT_SUBVIEW.LIST,
      projectId: null,
      returnTo: PROJECT_SUBVIEW.LIST,
    });
    expect(resolveProjectNav(state, projects)).toEqual({
      view: PROJECT_SUBVIEW.LIST,
      project: null,
      workflowsBackLabel: "Projects",
    });
  });

  it("opens project detail and navigates back to projects list", () => {
    const detail = openProjectDetailNav(2);
    expect(resolveProjectNav(detail, projects)).toEqual({
      view: PROJECT_SUBVIEW.DETAIL,
      project: projects[1],
      workflowsBackLabel: "Projects",
    });

    expect(navigateProjectBack(detail)).toEqual(createProjectNavState());
  });

  it("opens workflows directly from projects list and returns to list", () => {
    const wf = openProjectWorkflowsNav(1);
    expect(resolveProjectNav(wf, projects)).toEqual({
      view: PROJECT_SUBVIEW.WORKFLOWS,
      project: projects[0],
      workflowsBackLabel: "Projects",
    });

    expect(navigateProjectBack(wf)).toEqual(createProjectNavState());
  });

  it("opens workflows from project detail and returns to project detail", () => {
    const wf = openProjectWorkflowsNav(1, PROJECT_SUBVIEW.DETAIL);
    expect(resolveProjectNav(wf, projects)).toEqual({
      view: PROJECT_SUBVIEW.WORKFLOWS,
      project: projects[0],
      workflowsBackLabel: "klingkrunk",
    });

    const back = navigateProjectBack(wf);
    expect(back).toEqual(openProjectDetailNav(1));
    expect(navigateProjectBack(back)).toEqual(createProjectNavState());
  });

  it("falls back to Project label if project name is blank", () => {
    const wf = openProjectWorkflowsNav(3, PROJECT_SUBVIEW.DETAIL);
    expect(resolveProjectNav(wf, [{ id: 3, name: "   " }])).toEqual({
      view: PROJECT_SUBVIEW.WORKFLOWS,
      project: { id: 3, name: "   " },
      workflowsBackLabel: "Project",
    });
  });

  it("falls back to projects list when selected project no longer exists", () => {
    const detail = openProjectDetailNav(999);
    expect(resolveProjectNav(detail, projects)).toEqual({
      view: PROJECT_SUBVIEW.LIST,
      project: null,
      workflowsBackLabel: "Projects",
    });
  });

  it("falls back to projects list for unknown subviews or missing projects array", () => {
    expect(
      resolveProjectNav(
        { view: "unknown", projectId: 1, returnTo: PROJECT_SUBVIEW.LIST },
        projects,
      ),
    ).toEqual({
      view: PROJECT_SUBVIEW.LIST,
      project: null,
      workflowsBackLabel: "Projects",
    });

    expect(resolveProjectNav(openProjectDetailNav(1), null)).toEqual({
      view: PROJECT_SUBVIEW.LIST,
      project: null,
      workflowsBackLabel: "Projects",
    });
  });
});
