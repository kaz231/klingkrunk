import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueHosting } from "$lib/shared/utils/issueHosting.js";
import type { Project } from "../types.js";

const projectsApiMock = vi.hoisted(() => ({
  addProject: vi.fn(),
  detectProjectTechnologies: vi.fn(),
  getGitInfo: vi.fn(),
  getProjectPullStatus: vi.fn(),
  listProjectLocalBranches: vi.fn(),
  listProjects: vi.fn(),
  openProjectFolder: vi.fn(),
  pullProjectBranch: vi.fn(),
  removeProject: vi.fn(),
  renameProject: vi.fn(),
  setProjectGithubAccount: vi.fn(),
  setProjectIssueSource: vi.fn(),
  setProjectJiraJql: vi.fn(),
  setProjectSlackAccount: vi.fn(),
  switchProjectBranch: vi.fn(),
}));

const systemApiMock = vi.hoisted(() => ({
  openDirectoryDialog: vi.fn(),
}));

vi.mock("../api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api.js")>();
  return {
    ...actual,
    ...projectsApiMock,
  };
});
vi.mock("../../../desktop/system.js", () => systemApiMock);

import { createProjectsStore } from "./projectsStore.svelte.js";

function makeProject(
  overrides: Partial<Project> & Pick<Project, "id" | "name" | "path">,
): Project {
  return {
    github_connector_id: null,
    slack_connector_id: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("projectsStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectsApiMock.listProjects.mockResolvedValue([]);
    projectsApiMock.getGitInfo.mockResolvedValue({
      is_repo: true,
      branch: "main",
      is_detached: false,
    });
    projectsApiMock.listProjectLocalBranches.mockResolvedValue(["main"]);
    projectsApiMock.getProjectPullStatus.mockResolvedValue({
      has_uncommitted_changes: false,
      uncommitted_files: [],
    });
    projectsApiMock.detectProjectTechnologies.mockResolvedValue({
      javascript: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads projects and refreshes git and tech metadata with error resilience", async () => {
    const p1 = makeProject({ id: 1, name: "Alpha", path: "/repos/alpha" });
    const p2 = makeProject({ id: 2, name: "Beta", path: "/repos/beta" });
    projectsApiMock.listProjects.mockResolvedValue([p1, p2]);
    projectsApiMock.getGitInfo
      .mockResolvedValueOnce({
        is_repo: true,
        branch: "main",
        is_detached: false,
      })
      .mockRejectedValueOnce(new Error("git failed"));
    projectsApiMock.detectProjectTechnologies
      .mockResolvedValueOnce({ javascript: { detected: true } })
      .mockRejectedValueOnce(new Error("tech failed"));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const store = createProjectsStore();
    const list = await store.loadProjects();
    expect(list).toEqual([p1, p2]);
    expect(store.projects).toEqual([p1, p2]);

    await store.refreshAllProjectsMeta();
    expect(store.gitInfoByProject[1]).toEqual({
      is_repo: true,
      branch: "main",
      is_detached: false,
    });
    expect(store.gitInfoByProject[2]).toBeUndefined();
    expect(store.techInfoByProject[1]).toEqual({
      javascript: { detected: true },
    });
    expect(store.techInfoByProject[2]).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it("refreshes and clears task git info while skipping archived or worktree-less tasks", async () => {
    const store = createProjectsStore();
    await store.refreshTaskGitInfo(null);
    await store.refreshTaskGitInfo({
      id: 1,
      archived_at: "2026-01-01",
      worktree_path: "/wt/1",
    });
    await store.refreshTaskGitInfo({
      id: 2,
      archived_at: null,
      worktree_path: "",
    });
    expect(projectsApiMock.getGitInfo).not.toHaveBeenCalled();

    await store.refreshTaskGitInfo({
      id: 3,
      archived_at: null,
      worktree_path: "/wt/3",
    });
    expect(projectsApiMock.getGitInfo).toHaveBeenCalledWith("/wt/3");
    expect(store.getTaskGitInfo(3)).toEqual({
      is_repo: true,
      branch: "main",
      is_detached: false,
    });
    expect(store.getTaskGitInfo(999)).toBeNull();

    store.clearTaskGitInfo(3);
    expect(store.getTaskGitInfo(3)).toBeNull();
  });

  it("adds a project, deduplicates existing entries, and handles cancellation or errors", async () => {
    const existing = makeProject({
      id: 1,
      name: "Alpha",
      path: "/repos/alpha",
    });
    const updated = makeProject({
      id: 1,
      name: "Alpha Updated",
      path: "/repos/alpha",
    });
    const store = createProjectsStore();
    store.setProjects([existing]);

    systemApiMock.openDirectoryDialog.mockResolvedValueOnce(null);
    expect(await store.handleAddProject()).toBeNull();
    expect(projectsApiMock.addProject).not.toHaveBeenCalled();

    systemApiMock.openDirectoryDialog.mockResolvedValueOnce("/repos/alpha");
    projectsApiMock.addProject.mockResolvedValueOnce(updated);
    const added = await store.handleAddProject();
    expect(added).toEqual(updated);
    expect(store.projects).toEqual([updated]);
    expect(projectsApiMock.getGitInfo).toHaveBeenCalledWith("/repos/alpha");
    expect(projectsApiMock.detectProjectTechnologies).toHaveBeenCalledWith(
      "/repos/alpha",
    );

    systemApiMock.openDirectoryDialog.mockResolvedValueOnce("/repos/bad");
    projectsApiMock.addProject.mockRejectedValueOnce("Permission denied");
    expect(await store.handleAddProject()).toBeNull();
    expect(store.projectErrorMsg).toBe("Permission denied");
  });

  it("removes projects, clears project tabs on success, and handles removal errors", async () => {
    const onClearProjectTabs = vi.fn();
    const store = createProjectsStore({ onClearProjectTabs });
    store.setProjects([
      makeProject({ id: 1, name: "Alpha", path: "/repos/alpha" }),
      makeProject({ id: 2, name: "Beta", path: "/repos/beta" }),
    ]);

    projectsApiMock.removeProject.mockResolvedValueOnce(undefined);
    expect(await store.handleRemoveProject(1)).toEqual({ ok: true });
    expect(store.projects.map((p) => p.id)).toEqual([2]);
    expect(onClearProjectTabs).toHaveBeenCalledTimes(1);
    expect(onClearProjectTabs).toHaveBeenCalledWith(1, { resetActive: true });

    projectsApiMock.removeProject.mockRejectedValueOnce(new Error("busy"));
    expect(await store.handleRemoveProject(2)).toEqual({
      ok: false,
      error: "busy",
    });
    expect(store.projectErrorMsg).toContain("busy");
    expect(onClearProjectTabs).toHaveBeenCalledTimes(1);
  });

  it("assigns GitHub and Slack accounts, normalizes empty IDs to null, and forwards folder errors", async () => {
    const onGithubAccountsChanged = vi.fn().mockResolvedValue(undefined);
    const onSlackAccountsChanged = vi.fn().mockResolvedValue(undefined);
    const onOpenFolderError = vi.fn();
    const store = createProjectsStore({
      onGithubAccountsChanged,
      onSlackAccountsChanged,
      onOpenFolderError,
    });
    store.setProjects([
      makeProject({
        id: 5,
        name: "Repo",
        path: "/repos/repo",
        github_connector_id: "gh-1",
        slack_connector_id: "sl-1",
      }),
    ]);

    projectsApiMock.setProjectGithubAccount.mockResolvedValueOnce({
      id: 5,
      name: "Repo",
      path: "/repos/repo",
      github_connector_id: null,
      slack_connector_id: "sl-1",
    });
    expect(await store.handleAssignGithubAccount(5, "")).toEqual({ ok: true });
    expect(projectsApiMock.setProjectGithubAccount).toHaveBeenCalledWith(
      5,
      null,
    );
    expect(onGithubAccountsChanged).toHaveBeenCalledTimes(1);
    expect(store.projects[0].github_connector_id).toBeNull();

    projectsApiMock.setProjectSlackAccount.mockResolvedValueOnce({
      id: 5,
      name: "Repo",
      path: "/repos/repo",
      github_connector_id: null,
      slack_connector_id: "sl-2",
    });
    expect(await store.handleAssignSlackAccount(5, "sl-2")).toEqual({
      ok: true,
    });
    expect(projectsApiMock.setProjectSlackAccount).toHaveBeenCalledWith(
      5,
      "sl-2",
    );
    expect(onSlackAccountsChanged).toHaveBeenCalledTimes(1);
    expect(store.projects[0].slack_connector_id).toBe("sl-2");

    projectsApiMock.setProjectGithubAccount.mockRejectedValueOnce(
      new Error("GitHub account disabled"),
    );
    expect(await store.handleAssignGithubAccount(5, "gh-2")).toEqual({
      ok: false,
      error: "GitHub account disabled",
    });
    expect(store.projectErrorMsg).toContain("GitHub account disabled");

    projectsApiMock.setProjectSlackAccount.mockRejectedValueOnce(
      new Error("Slack workspace missing"),
    );
    expect(await store.handleAssignSlackAccount(5, "sl-3")).toEqual({
      ok: false,
      error: "Slack workspace missing",
    });
    expect(store.projectErrorMsg).toContain("Slack workspace missing");

    projectsApiMock.openProjectFolder.mockRejectedValueOnce("Missing folder");
    await store.openFolder("/missing");
    expect(onOpenFolderError).toHaveBeenCalledWith("Missing folder");
  });

  it("ignores post-dispose async resolutions/rejections, callbacks, and synchronous setters", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onOpenFolderError = vi.fn();
    const onGithubAccountsChanged = vi.fn();
    const onSlackAccountsChanged = vi.fn();

    const listResDef = deferred();
    const listRejDef = deferred();
    const projGitResDef = deferred();
    const projGitRejDef = deferred();
    const projTechResDef = deferred();
    const projTechRejDef = deferred();
    const taskGitResDef = deferred();
    const taskGitRejDef = deferred();
    const openFolderResDef = deferred();
    const openFolderRejDef = deferred();
    const addDialogDef = deferred();
    const removeDef = deferred();
    const ghDef = deferred();
    const slDef = deferred();

    projectsApiMock.listProjects
      .mockReturnValueOnce(listResDef.promise)
      .mockReturnValueOnce(listRejDef.promise);
    projectsApiMock.getGitInfo
      .mockReturnValueOnce(projGitResDef.promise)
      .mockReturnValueOnce(projGitRejDef.promise)
      .mockReturnValueOnce(taskGitResDef.promise)
      .mockReturnValueOnce(taskGitRejDef.promise);
    projectsApiMock.detectProjectTechnologies
      .mockReturnValueOnce(projTechResDef.promise)
      .mockReturnValueOnce(projTechRejDef.promise);
    projectsApiMock.openProjectFolder
      .mockReturnValueOnce(openFolderResDef.promise)
      .mockReturnValueOnce(openFolderRejDef.promise);
    systemApiMock.openDirectoryDialog.mockReturnValueOnce(addDialogDef.promise);
    projectsApiMock.removeProject.mockReturnValueOnce(removeDef.promise);
    projectsApiMock.setProjectGithubAccount.mockReturnValueOnce(ghDef.promise);
    projectsApiMock.setProjectSlackAccount.mockReturnValueOnce(slDef.promise);

    const store = createProjectsStore({
      onOpenFolderError,
      onGithubAccountsChanged,
      onSlackAccountsChanged,
    });
    const dispose = store.init();
    expect(store.init()).toBe(dispose);

    const p1 = makeProject({ id: 1, name: "P1", path: "/p1" });
    const p2 = makeProject({ id: 2, name: "P2", path: "/p2" });
    const t1 = { id: 11, archived_at: null, worktree_path: "/wt/11" };
    const t2 = { id: 12, archived_at: null, worktree_path: "/wt/12" };

    const pending = Promise.all([
      store.loadProjects(),
      store.loadProjects(),
      store.refreshProjectGitInfo(p1),
      store.refreshProjectGitInfo(p2),
      store.refreshProjectTechInfo(p1),
      store.refreshProjectTechInfo(p2),
      store.refreshTaskGitInfo(t1),
      store.refreshTaskGitInfo(t2),
      store.openFolder("/ok"),
      store.openFolder("/bad"),
      store.handleAddProject(),
      store.handleRemoveProject(1),
      store.handleAssignGithubAccount(1, "gh-1"),
      store.handleAssignSlackAccount(1, "sl-1"),
    ]);

    dispose();

    // Synchronous mutators after dispose must be no-ops
    store.setProjects([p1]);
    store.setProjectErrorMsg("post-dispose error");
    expect(store.projects).toEqual([]);
    expect(store.projectErrorMsg).toBe("");

    listResDef.resolve([p1]);
    listRejDef.reject(new Error("list aborted"));
    projGitResDef.resolve({
      is_repo: true,
      branch: "main",
      is_detached: false,
    });
    projGitRejDef.reject(new Error("proj git aborted"));
    projTechResDef.resolve({ rust: { detected: true } });
    projTechRejDef.reject(new Error("proj tech aborted"));
    taskGitResDef.resolve({
      is_repo: true,
      branch: "feat",
      is_detached: false,
    });
    taskGitRejDef.reject(new Error("task git aborted"));
    openFolderResDef.resolve(undefined);
    openFolderRejDef.reject(new Error("Finder unavailable"));
    addDialogDef.resolve("/new-proj");
    removeDef.reject(new Error("remove aborted"));
    ghDef.resolve({ ...p1, github_connector_id: "gh-1" });
    slDef.reject(new Error("slack aborted"));

    await pending;

    expect(store.projects).toEqual([]);
    expect(store.projectErrorMsg).toBe("");
    expect(store.gitInfoByProject).toEqual({});
    expect(store.techInfoByProject).toEqual({});
    expect(store.gitInfoByTask).toEqual({});
    expect(projectsApiMock.addProject).not.toHaveBeenCalled();
    expect(onOpenFolderError).not.toHaveBeenCalled();
    expect(onGithubAccountsChanged).not.toHaveBeenCalled();
    expect(onSlackAccountsChanged).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("preserves Cycle 2 state across init() -> dispose() -> init() with out-of-order listProjects", async () => {
    const oldListDef = deferred();
    const newListDef = deferred();
    projectsApiMock.listProjects
      .mockReturnValueOnce(oldListDef.promise)
      .mockReturnValueOnce(newListDef.promise);

    const store = createProjectsStore();
    store.init();
    const pCycle1 = store.loadProjects();
    store.dispose();
    store.init();
    const pCycle2 = store.loadProjects();

    const cycle2Projects = [
      makeProject({ id: 20, name: "Cycle2", path: "/c2" }),
    ];
    newListDef.resolve(cycle2Projects);
    await pCycle2;
    expect(store.projects).toEqual(cycle2Projects);

    oldListDef.resolve([makeProject({ id: 10, name: "Cycle1", path: "/c1" })]);
    await pCycle1;
    expect(store.projects).toEqual(cycle2Projects);

    store.dispose();
  });

  it("prevents out-of-order concurrent overwrites in loadProjects, refreshTaskGitInfo, refreshProjectGitInfo, and refreshProjectTechInfo", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = createProjectsStore();
    store.init();

    // 1) loadProjects
    const lp1 = deferred();
    const lp2 = deferred();
    projectsApiMock.listProjects
      .mockReturnValueOnce(lp1.promise)
      .mockReturnValueOnce(lp2.promise);

    const pLp1 = store.loadProjects();
    const pLp2 = store.loadProjects();
    lp2.resolve([{ id: 2, name: "Newer", path: "/newer" }]);
    await pLp2;
    expect(store.projects.map((p) => p.name)).toEqual(["Newer"]);

    lp1.resolve([{ id: 1, name: "Stale", path: "/stale" }]);
    await pLp1;
    expect(store.projects.map((p) => p.name)).toEqual(["Newer"]);

    // 2) refreshTaskGitInfo
    const tg1 = deferred();
    const tg2 = deferred();
    projectsApiMock.getGitInfo
      .mockReturnValueOnce(tg1.promise)
      .mockReturnValueOnce(tg2.promise);
    const task = { id: 7, archived_at: null, worktree_path: "/wt/7" };

    const pTg1 = store.refreshTaskGitInfo(task);
    const pTg2 = store.refreshTaskGitInfo(task);
    tg2.resolve({ is_repo: true, branch: "feat/new", is_detached: false });
    await pTg2;
    expect(store.getTaskGitInfo(7)?.branch).toBe("feat/new");

    tg1.resolve({ is_repo: true, branch: "feat/stale", is_detached: false });
    await pTg1;
    expect(store.getTaskGitInfo(7)?.branch).toBe("feat/new");

    // 3) refreshProjectGitInfo
    const pg1 = deferred();
    const pg2 = deferred();
    projectsApiMock.getGitInfo
      .mockReturnValueOnce(pg1.promise)
      .mockReturnValueOnce(pg2.promise);
    const proj = makeProject({ id: 3, name: "P3", path: "/p3" });

    const pPg1 = store.refreshProjectGitInfo(proj);
    const pPg2 = store.refreshProjectGitInfo(proj);
    pg2.resolve({ is_repo: true, branch: "main", is_detached: false });
    await pPg2;
    expect(store.gitInfoByProject[3]?.branch).toBe("main");

    pg1.reject(new Error("stale git error"));
    await pPg1;
    expect(store.gitInfoByProject[3]?.branch).toBe("main");

    // 4) refreshProjectTechInfo
    const pt1 = deferred();
    const pt2 = deferred();
    projectsApiMock.detectProjectTechnologies
      .mockReturnValueOnce(pt1.promise)
      .mockReturnValueOnce(pt2.promise);

    const pPt1 = store.refreshProjectTechInfo(proj);
    const pPt2 = store.refreshProjectTechInfo(proj);
    pt2.resolve({ rust: { detected: true } });
    await pPt2;
    expect(store.techInfoByProject[3]).toEqual({ rust: { detected: true } });

    pt1.resolve({ javascript: { detected: true } });
    await pPt1;
    expect(store.techInfoByProject[3]).toEqual({ rust: { detected: true } });

    expect(warnSpy).not.toHaveBeenCalled();
    store.dispose();
  });

  it("prevents out-of-order concurrent overwrites, stale errors, and stale callbacks in handleAssignGithubAccount and handleAssignSlackAccount", async () => {
    const onGithubAccountsChanged = vi.fn().mockResolvedValue(undefined);
    const onSlackAccountsChanged = vi.fn().mockResolvedValue(undefined);
    const store = createProjectsStore({
      onGithubAccountsChanged,
      onSlackAccountsChanged,
    });
    store.init();

    const p200 = makeProject({
      id: 200,
      name: "P200",
      path: "/p200",
    });
    const p201 = makeProject({
      id: 201,
      name: "P201",
      path: "/p201",
    });
    store.setProjects([p200, p201]);

    // 1) Concurrent GitHub assignments on project 200: #2 settles before #1, plus independent project 201
    const gh1 = deferred();
    const gh2 = deferred();
    const ghOther = deferred();
    projectsApiMock.setProjectGithubAccount
      .mockReturnValueOnce(gh1.promise)
      .mockReturnValueOnce(gh2.promise)
      .mockReturnValueOnce(ghOther.promise);

    const pGh1 = store.handleAssignGithubAccount(200, "gh-1");
    const pGh2 = store.handleAssignGithubAccount(200, "gh-2");
    const pGhOther = store.handleAssignGithubAccount(201, "gh-other");

    gh2.resolve({ ...p200, github_connector_id: "gh-2" });
    await pGh2;
    ghOther.resolve({ ...p201, github_connector_id: "gh-other" });
    await pGhOther;

    gh1.resolve({ ...p200, github_connector_id: "gh-1" });
    await pGh1;

    expect(store.projects.find((p) => p.id === 200)?.github_connector_id).toBe(
      "gh-2",
    );
    expect(store.projects.find((p) => p.id === 201)?.github_connector_id).toBe(
      "gh-other",
    );
    // Only #2 on project 200 and #1 on project 201 should trigger onGithubAccountsChanged
    expect(onGithubAccountsChanged).toHaveBeenCalledTimes(2);
    expect(store.projectErrorMsg).toBe("");

    // 2) Stale GitHub error suppression (both API reject and callback reject)
    const ghStaleReject = deferred();
    const ghWinner = deferred();
    projectsApiMock.setProjectGithubAccount
      .mockReturnValueOnce(ghStaleReject.promise)
      .mockReturnValueOnce(ghWinner.promise);

    const pGhErr1 = store.handleAssignGithubAccount(200, "gh-bad");
    const pGhWin = store.handleAssignGithubAccount(200, "gh-3");
    ghWinner.resolve({ ...p200, github_connector_id: "gh-3" });
    await pGhWin;
    ghStaleReject.reject(new Error("stale github assign failed"));
    await pGhErr1;
    expect(store.projectErrorMsg).toBe("");
    expect(store.projects.find((p) => p.id === 200)?.github_connector_id).toBe(
      "gh-3",
    );

    const ghCbRejectDef = deferred();
    onGithubAccountsChanged
      .mockReturnValueOnce(ghCbRejectDef.promise)
      .mockResolvedValueOnce(undefined);
    const ghCb1 = deferred();
    const ghCb2 = deferred();
    projectsApiMock.setProjectGithubAccount
      .mockReturnValueOnce(ghCb1.promise)
      .mockReturnValueOnce(ghCb2.promise);

    const cbCallsBeforeCbTest = onGithubAccountsChanged.mock.calls.length;
    const pGhCb1 = store.handleAssignGithubAccount(200, "gh-4");
    ghCb1.resolve({ ...p200, github_connector_id: "gh-4" });
    await vi.waitFor(() => {
      expect(onGithubAccountsChanged).toHaveBeenCalledTimes(
        cbCallsBeforeCbTest + 1,
      );
    });
    const pGhCb2 = store.handleAssignGithubAccount(200, "gh-5");
    ghCb2.resolve({ ...p200, github_connector_id: "gh-5" });
    await pGhCb2;
    ghCbRejectDef.reject(new Error("stale callback error"));
    await pGhCb1;
    expect(store.projectErrorMsg).toBe("");
    expect(store.projects.find((p) => p.id === 200)?.github_connector_id).toBe(
      "gh-5",
    );

    // 3) Concurrent Slack assignments on project 200: #2 settles before #1, plus independent project 201
    const sl1 = deferred();
    const sl2 = deferred();
    const slOther = deferred();
    projectsApiMock.setProjectSlackAccount
      .mockReturnValueOnce(sl1.promise)
      .mockReturnValueOnce(sl2.promise)
      .mockReturnValueOnce(slOther.promise);

    const pSl1 = store.handleAssignSlackAccount(200, "sl-1");
    const pSl2 = store.handleAssignSlackAccount(200, "sl-2");
    const pSlOther = store.handleAssignSlackAccount(201, "sl-other");

    sl2.resolve({ ...p200, slack_connector_id: "sl-2" });
    await pSl2;
    slOther.resolve({ ...p201, slack_connector_id: "sl-other" });
    await pSlOther;

    sl1.resolve({ ...p200, slack_connector_id: "sl-1" });
    await pSl1;

    expect(store.projects.find((p) => p.id === 200)?.slack_connector_id).toBe(
      "sl-2",
    );
    expect(store.projects.find((p) => p.id === 201)?.slack_connector_id).toBe(
      "sl-other",
    );
    expect(onSlackAccountsChanged).toHaveBeenCalledTimes(2);
    expect(store.projectErrorMsg).toBe("");

    // 4) Stale Slack error suppression + removal invalidation
    const slStaleReject = deferred();
    const slWinner = deferred();
    projectsApiMock.setProjectSlackAccount
      .mockReturnValueOnce(slStaleReject.promise)
      .mockReturnValueOnce(slWinner.promise);

    const pSlErr1 = store.handleAssignSlackAccount(200, "sl-bad");
    const pSlWin = store.handleAssignSlackAccount(200, "sl-3");
    slWinner.resolve({ ...p200, slack_connector_id: "sl-3" });
    await pSlWin;
    slStaleReject.reject(new Error("stale slack assign failed"));
    await pSlErr1;
    expect(store.projectErrorMsg).toBe("");
    expect(store.projects.find((p) => p.id === 200)?.slack_connector_id).toBe(
      "sl-3",
    );

    const ghBeforeRemove = deferred();
    const slBeforeRemove = deferred();
    projectsApiMock.setProjectGithubAccount.mockReturnValueOnce(
      ghBeforeRemove.promise,
    );
    projectsApiMock.setProjectSlackAccount.mockReturnValueOnce(
      slBeforeRemove.promise,
    );
    projectsApiMock.removeProject.mockResolvedValueOnce(undefined);
    const cbCountGhBeforeRemove = onGithubAccountsChanged.mock.calls.length;
    const cbCountSlBeforeRemove = onSlackAccountsChanged.mock.calls.length;

    const pGhRemoved = store.handleAssignGithubAccount(201, "gh-removed");
    const pSlRemoved = store.handleAssignSlackAccount(201, "sl-removed");
    await store.handleRemoveProject(201);
    ghBeforeRemove.resolve({ ...p201, github_connector_id: "gh-removed" });
    slBeforeRemove.reject(new Error("removed project slack error"));
    await Promise.all([pGhRemoved, pSlRemoved]);

    expect(store.projects.map((p) => p.id)).toEqual([200]);
    expect(store.projectErrorMsg).toBe("");
    expect(onGithubAccountsChanged).toHaveBeenCalledTimes(
      cbCountGhBeforeRemove,
    );
    expect(onSlackAccountsChanged).toHaveBeenCalledTimes(cbCountSlBeforeRemove);

    store.dispose();
  });

  it("clearTaskGitInfo invalidates in-flight refreshTaskGitInfo both when empty and when populated", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = createProjectsStore();
    store.init();

    // Case 1: gitInfoByTask[55] is empty when clearTaskGitInfo(55) runs
    const defEmpty = deferred();
    projectsApiMock.getGitInfo.mockReturnValueOnce(defEmpty.promise);
    const t55 = { id: 55, archived_at: null, worktree_path: "/wt/55" };
    const p55 = store.refreshTaskGitInfo(t55);
    store.clearTaskGitInfo(55);
    defEmpty.resolve({
      is_repo: true,
      branch: "feat/archived",
      is_detached: false,
    });
    await p55;
    expect(store.getTaskGitInfo(55)).toBeNull();
    expect(55 in store.gitInfoByTask).toBe(false);

    // Case 2: gitInfoByTask[56] is populated, second refresh in flight, cleared mid-flight
    projectsApiMock.getGitInfo.mockResolvedValueOnce({
      is_repo: true,
      branch: "feat/initial",
      is_detached: false,
    });
    const t56 = { id: 56, archived_at: null, worktree_path: "/wt/56" };
    await store.refreshTaskGitInfo(t56);
    expect(store.getTaskGitInfo(56)?.branch).toBe("feat/initial");

    const defPopulated = deferred();
    projectsApiMock.getGitInfo.mockReturnValueOnce(defPopulated.promise);
    const p56 = store.refreshTaskGitInfo(t56);
    store.clearTaskGitInfo(56);
    expect(store.getTaskGitInfo(56)).toBeNull();

    defPopulated.resolve({
      is_repo: true,
      branch: "feat/stale",
      is_detached: false,
    });
    await p56;
    expect(store.getTaskGitInfo(56)).toBeNull();
    expect(56 in store.gitInfoByTask).toBe(false);

    // Case 3: in-flight rejection after clearTaskGitInfo does not warn
    const defErr = deferred();
    projectsApiMock.getGitInfo.mockReturnValueOnce(defErr.promise);
    const p57 = store.refreshTaskGitInfo({
      id: 57,
      archived_at: null,
      worktree_path: "/wt/57",
    });
    store.clearTaskGitInfo(57);
    defErr.reject(new Error("worktree removed"));
    await p57;
    expect(store.getTaskGitInfo(57)).toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();

    // Case 4: subsequent refresh after clearTaskGitInfo still works normally
    projectsApiMock.getGitInfo.mockResolvedValueOnce({
      is_repo: true,
      branch: "feat/fresh",
      is_detached: false,
    });
    await store.refreshTaskGitInfo(t55);
    expect(store.getTaskGitInfo(55)?.branch).toBe("feat/fresh");

    store.dispose();
  });

  it("preserves sibling connector fields when concurrent handleAssignGithubAccount and handleAssignSlackAccount settle out-of-order on the same project", async () => {
    const onGithubAccountsChanged = vi.fn().mockResolvedValue(undefined);
    const onSlackAccountsChanged = vi.fn().mockResolvedValue(undefined);
    const store = createProjectsStore({
      onGithubAccountsChanged,
      onSlackAccountsChanged,
    });
    store.init();

    const p200 = makeProject({
      id: 200,
      name: "P200",
      path: "/p200",
    });
    store.setProjects([p200]);

    // Case 1: Slack commits later state (gh-1 + sl-1) and resolves first; GitHub resolves second with stale slack_connector_id: null
    const ghDef = deferred();
    const slDef = deferred();
    projectsApiMock.setProjectGithubAccount.mockReturnValueOnce(ghDef.promise);
    projectsApiMock.setProjectSlackAccount.mockReturnValueOnce(slDef.promise);

    const pGh = store.handleAssignGithubAccount(200, "gh-1");
    const pSl = store.handleAssignSlackAccount(200, "sl-1");

    slDef.resolve({
      ...p200,
      github_connector_id: "gh-1",
      slack_connector_id: "sl-1",
    });
    await pSl;
    expect(store.projects.find((p) => p.id === 200)?.slack_connector_id).toBe(
      "sl-1",
    );

    ghDef.resolve({
      ...p200,
      github_connector_id: "gh-1",
      slack_connector_id: null,
    });
    await pGh;

    expect(store.projects.find((p) => p.id === 200)).toEqual({
      ...p200,
      github_connector_id: "gh-1",
      slack_connector_id: "sl-1",
    });

    // Case 2: Reverse order — GitHub unassigns (null) and resolves first; Slack resolves second with stale github_connector_id: "gh-1"
    const ghUnassignDef = deferred();
    const slUpdateDef = deferred();
    projectsApiMock.setProjectGithubAccount.mockReturnValueOnce(
      ghUnassignDef.promise,
    );
    projectsApiMock.setProjectSlackAccount.mockReturnValueOnce(
      slUpdateDef.promise,
    );

    const pGh2 = store.handleAssignGithubAccount(200, null);
    const pSl2 = store.handleAssignSlackAccount(200, "sl-2");

    ghUnassignDef.resolve({
      ...p200,
      github_connector_id: null,
      slack_connector_id: "sl-1",
    });
    await pGh2;

    slUpdateDef.resolve({
      ...p200,
      github_connector_id: "gh-1",
      slack_connector_id: "sl-2",
    });
    await pSl2;

    expect(store.projects.find((p) => p.id === 200)).toEqual({
      ...p200,
      github_connector_id: null,
      slack_connector_id: "sl-2",
    });

    store.dispose();
  });

  it("handleSetIssueSource updates project issue_source, ignores stale responses, and propagates errors", async () => {
    const store = createProjectsStore();
    store.init();

    const p1 = makeProject({
      id: 1,
      name: "P1",
      path: "/p1",
      issue_source: "jira",
      github_connector_id: "gh-1",
    });
    store.setProjects([p1]);

    const firstDef = deferred();
    const secondDef = deferred();
    projectsApiMock.setProjectIssueSource
      .mockReturnValueOnce(firstDef.promise)
      .mockReturnValueOnce(secondDef.promise);

    const req1 = store.handleSetIssueSource(1, "github");
    const req2 = store.handleSetIssueSource(1, "jira");

    secondDef.resolve({ ...p1, issue_source: "jira" });
    await req2;
    firstDef.resolve({ ...p1, issue_source: "github" });
    expect(await req1).toBeNull();
    expect(store.projects[0].issue_source).toBe("jira");

    projectsApiMock.setProjectIssueSource.mockResolvedValueOnce({
      ...p1,
      issue_source: "github",
    });
    await store.handleSetIssueSource(1, "github");
    expect(store.projects[0].issue_source).toBe("github");

    projectsApiMock.setProjectIssueSource.mockRejectedValueOnce(
      new Error("Invalid issue source"),
    );
    await expect(
      store.handleSetIssueSource(1, "invalid" as IssueHosting),
    ).rejects.toThrow("Invalid issue source");
    expect(store.projects[0].issue_source).toBe("github");
    expect(store.projectErrorMsg).toBe("");

    store.dispose();
  });

  it("refreshes local branches and pull status, switches branches, pulls, and refreshes gitInfoByProject", async () => {
    const store = createProjectsStore();
    store.init();

    const p1 = makeProject({ id: 1, name: "P1", path: "/repos/p1" });
    store.setProjects([p1]);

    projectsApiMock.listProjectLocalBranches.mockResolvedValueOnce([
      "main",
      "feature/ui",
    ]);
    projectsApiMock.getProjectPullStatus.mockResolvedValueOnce({
      has_uncommitted_changes: true,
      uncommitted_files: ["README.md"],
    });

    await store.refreshProjectGitControls(p1);
    expect(store.localBranchesByProject[1]).toEqual(["main", "feature/ui"]);
    expect(store.pullStatusByProject[1]).toEqual({
      has_uncommitted_changes: true,
      uncommitted_files: ["README.md"],
    });

    // Switch branch refreshes gitInfoByProject, local branches, and pull status
    projectsApiMock.switchProjectBranch.mockResolvedValueOnce(undefined);
    projectsApiMock.getGitInfo.mockResolvedValueOnce({
      is_repo: true,
      branch: "feature/ui",
      is_detached: false,
    });
    projectsApiMock.listProjectLocalBranches.mockResolvedValueOnce([
      "main",
      "feature/ui",
    ]);
    projectsApiMock.getProjectPullStatus.mockResolvedValueOnce({
      has_uncommitted_changes: false,
      uncommitted_files: [],
    });

    await store.switchProjectBranch(p1, "feature/ui");
    expect(projectsApiMock.switchProjectBranch).toHaveBeenCalledWith(
      1,
      "feature/ui",
    );
    expect(store.gitInfoByProject[1]).toEqual({
      is_repo: true,
      branch: "feature/ui",
      is_detached: false,
    });
    expect(store.pullStatusByProject[1]).toEqual({
      has_uncommitted_changes: false,
      uncommitted_files: [],
    });

    // Pull branch refreshes gitInfoByProject, local branches, and pull status
    projectsApiMock.pullProjectBranch.mockResolvedValueOnce(
      "Already up to date.",
    );
    projectsApiMock.getGitInfo.mockResolvedValueOnce({
      is_repo: true,
      branch: "feature/ui",
      is_detached: false,
    });
    const out = await store.pullProjectBranch(p1);
    expect(out).toBe("Already up to date.");
    expect(projectsApiMock.pullProjectBranch).toHaveBeenCalledWith(1);
    expect(projectsApiMock.getGitInfo).toHaveBeenCalledTimes(2);

    // Errors propagate to caller without mutating gitInfoByProject
    projectsApiMock.switchProjectBranch.mockRejectedValueOnce(
      new Error("Switch failed"),
    );
    await expect(store.switchProjectBranch(p1, "broken")).rejects.toThrow(
      "Switch failed",
    );

    projectsApiMock.pullProjectBranch.mockRejectedValueOnce(
      new Error("Pull conflict"),
    );
    projectsApiMock.getProjectPullStatus.mockResolvedValueOnce({
      has_uncommitted_changes: true,
      uncommitted_files: ["README.md"],
    });
    await expect(store.pullProjectBranch(p1)).rejects.toThrow("Pull conflict");
    expect(store.pullStatusByProject[1]).toEqual({
      has_uncommitted_changes: true,
      uncommitted_files: ["README.md"],
    });

    store.dispose();
  });

  it("ignores stale branch/pull-status responses when newer requests or removal occur", async () => {
    const store = createProjectsStore();
    store.init();
    const p1 = makeProject({ id: 1, name: "P1", path: "/repos/p1" });
    store.setProjects([p1]);

    const branches1 = deferred();
    const branches2 = deferred();
    projectsApiMock.listProjectLocalBranches
      .mockReturnValueOnce(branches1.promise)
      .mockReturnValueOnce(branches2.promise);

    const req1 = store.refreshProjectLocalBranches(p1);
    const req2 = store.refreshProjectLocalBranches(p1);
    branches2.resolve(["main", "fresh"]);
    await req2;
    branches1.resolve(["main", "stale"]);
    await req1;
    expect(store.localBranchesByProject[1]).toEqual(["main", "fresh"]);

    // Removing project clears cached branches and pull status
    projectsApiMock.removeProject.mockResolvedValueOnce(undefined);
    await store.handleRemoveProject(1);
    expect(store.localBranchesByProject[1]).toBeUndefined();
    expect(store.pullStatusByProject[1]).toBeUndefined();
    expect(store.checkingPullStatusByProject[1]).toBeUndefined();

    store.dispose();
  });

  it("tracks checkingPullStatusByProject while refreshing and surfaces IPC errors as fetch_error status", async () => {
    const store = createProjectsStore();
    store.init();
    const p1 = makeProject({ id: 1, name: "P1", path: "/repos/p1" });
    store.setProjects([p1]);

    const pending = deferred();
    projectsApiMock.getProjectPullStatus.mockReturnValueOnce(pending.promise);

    const req = store.refreshProjectPullStatus(p1);
    expect(store.checkingPullStatusByProject[1]).toBe(true);

    pending.resolve({
      has_uncommitted_changes: false,
      uncommitted_files: [],
      behind_count: 2,
      sync_error_kind: null,
      sync_error: null,
    });
    await req;
    expect(store.checkingPullStatusByProject[1]).toBeUndefined();
    expect(store.pullStatusByProject[1]?.behind_count).toBe(2);

    projectsApiMock.getProjectPullStatus.mockRejectedValueOnce(
      new Error("Repository unavailable"),
    );
    await store.refreshProjectPullStatus(p1);
    expect(store.checkingPullStatusByProject[1]).toBeUndefined();
    expect(store.pullStatusByProject[1]).toEqual({
      has_uncommitted_changes: false,
      uncommitted_files: [],
      behind_count: 0,
      sync_error_kind: "fetch_error",
      sync_error: "Repository unavailable",
    });

    store.dispose();
  });

  it("updates and clears project jira_jql while ignoring stale responses", async () => {
    const store = createProjectsStore();
    store.init();
    const p1 = makeProject({
      id: 1,
      name: "P1",
      path: "/repos/p1",
      jira_jql: null,
    });
    store.setProjects([p1]);

    const first = deferred();
    const second = deferred();
    projectsApiMock.setProjectJiraJql
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockRejectedValueOnce(new Error("Save JQL failed"));

    const req1 = store.handleSetJiraJql(1, "project = OLD");
    const req2 = store.handleSetJiraJql(
      1,
      "project = SF ORDER BY updated DESC",
    );
    second.resolve({
      ...p1,
      jira_jql: "project = SF ORDER BY updated DESC",
    });
    await req2;
    first.resolve({ ...p1, jira_jql: "project = OLD" });
    await req1;

    expect(store.projects[0].jira_jql).toBe(
      "project = SF ORDER BY updated DESC",
    );

    await expect(store.handleSetJiraJql(1, "bad")).rejects.toThrow(
      "Save JQL failed",
    );
    expect(store.projects[0].jira_jql).toBe(
      "project = SF ORDER BY updated DESC",
    );

    store.dispose();
  });

  it("renames a project immediately, ignores stale responses, and preserves existing name on error", async () => {
    const onProjectRenamed = vi.fn();
    const store = createProjectsStore({ onProjectRenamed });
    store.init();
    const p1 = makeProject({
      id: 1,
      name: "klingkrunk",
      path: "/repos/klingkrunk",
      updated_at: "2026-11-28T10:00:00Z",
    });
    const p2 = makeProject({
      id: 2,
      name: "other",
      path: "/repos/other",
      updated_at: "2026-11-28T10:00:00Z",
    });
    store.setProjects([p1, p2]);

    const first = deferred();
    const second = deferred();
    projectsApiMock.renameProject
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockRejectedValueOnce(new Error("Project name cannot be empty"));

    const req1 = store.handleRenameProject(1, "Stale Name");
    const req2 = store.handleRenameProject(1, "  My Custom App  ");
    expect(projectsApiMock.renameProject).toHaveBeenNthCalledWith(
      1,
      1,
      "Stale Name",
    );
    expect(projectsApiMock.renameProject).toHaveBeenNthCalledWith(
      2,
      1,
      "My Custom App",
    );

    const updated = {
      ...p1,
      name: "My Custom App",
      updated_at: "2026-11-29T12:00:00Z",
    };
    second.resolve(updated);
    const result = await req2;
    first.resolve({ ...p1, name: "Stale Name" });
    expect(await req1).toBeNull();

    expect(result).toEqual(updated);
    expect(store.projects[0]).toEqual(updated);
    expect(store.projects[1]).toEqual(p2);
    expect(onProjectRenamed).toHaveBeenCalledTimes(1);
    expect(onProjectRenamed).toHaveBeenCalledWith(updated);

    await expect(store.handleRenameProject(1, "   ")).rejects.toThrow(
      "Project name cannot be empty",
    );
    expect(store.projects[0].name).toBe("My Custom App");
    expect(store.projects[0].path).toBe("/repos/klingkrunk");
    expect(onProjectRenamed).toHaveBeenCalledTimes(1);

    store.dispose();
  });
});
