import { describe, expect, it } from "vitest";
import {
  getRecentSidebarProjects,
  MAX_SIDEBAR_PROJECTS,
  type SidebarProjectCandidate,
  type SidebarProjectTaskLike,
  type SidebarProjectTaskStepLike,
} from "./sidebarProjects.js";

interface TestProject extends SidebarProjectCandidate {
  name: string;
  path: string;
  updated_at: string;
}

function makeProject(
  id: number,
  overrides: Partial<TestProject> = {},
): TestProject {
  return {
    id,
    name: `project-${id}`,
    path: `/repos/project-${id}`,
    created_at: `2026-11-0${id}T10:00:00Z`,
    updated_at: `2026-11-0${id}T10:00:00Z`,
    ...overrides,
  };
}

describe("getRecentSidebarProjects", () => {
  it("limits results to 5 projects by default without mutating the input array", () => {
    const projects = [1, 2, 3, 4, 5, 6, 7].map((id) =>
      makeProject(id, { created_at: `2026-11-${10 + id}T10:00:00Z` }),
    );
    const snapshot = [...projects];

    const result = getRecentSidebarProjects(projects, []);

    expect(MAX_SIDEBAR_PROJECTS).toBe(5);
    expect(result.map((p) => p.id)).toEqual([7, 6, 5, 4, 3]);
    expect(projects).toEqual(snapshot);
  });

  it("sorts projects descending by latest workflow execution date before created_at", () => {
    const p1 = makeProject(1, { created_at: "2026-11-01T10:00:00Z" });
    const p2 = makeProject(2, { created_at: "2026-11-20T10:00:00Z" }); // newest created_at, no executions
    const p3 = makeProject(3, { created_at: "2026-11-02T10:00:00Z" });
    const p4 = makeProject(4, { created_at: "2026-11-03T10:00:00Z" });

    const tasks: Array<SidebarProjectTaskLike & { archived_at?: string }> = [
      {
        id: 101,
        project_id: 1,
        created_at: "2026-11-10T08:00:00Z",
        latest_execution_at: "2026-11-15T12:00:00Z",
      },
      {
        id: 102,
        project_id: 3,
        created_at: "2026-11-12T09:00:00Z",
        latest_execution_at: "2026-11-12T09:30:00Z",
        archived_at: "2026-11-25T00:00:00Z",
      },
      {
        id: 103,
        project_id: 4,
        created_at: "2026-11-18T14:00:00Z",
        latest_execution_at: null,
      },
    ];

    const result = getRecentSidebarProjects([p1, p2, p3, p4], tasks);

    // p4 (Nov 18) -> p1 (Nov 15) -> p3 (Nov 12, archived task still counts) -> p2 (no execution, Nov 20 created)
    expect(result.map((p) => p.id)).toEqual([4, 1, 3, 2]);
  });

  it("uses loaded stepsByTask timestamps when newer than task.latest_execution_at", () => {
    const p1 = makeProject(1, { created_at: "2026-11-01T10:00:00Z" });
    const p2 = makeProject(2, { created_at: "2026-11-02T10:00:00Z" });

    const tasks: SidebarProjectTaskLike[] = [
      {
        id: 1,
        project_id: 1,
        created_at: "2026-11-10T10:00:00Z",
        latest_execution_at: "2026-11-10T10:05:00Z",
      },
      {
        id: 2,
        project_id: 2,
        created_at: "2026-11-11T10:00:00Z",
        latest_execution_at: "2026-11-11T10:05:00Z",
      },
    ];
    const stepsByTask: Record<number, SidebarProjectTaskStepLike[]> = {
      1: [
        {
          started_at: "2026-11-12T08:00:00Z",
          completed_at: null,
          created_at: "2026-11-10T10:00:00Z",
        },
      ],
    };

    const result = getRecentSidebarProjects([p1, p2], tasks, stepsByTask);
    expect(result.map((p) => p.id)).toEqual([1, 2]);
  });

  it("picks the maximum execution timestamp across multiple tasks for the same project", () => {
    const p1 = makeProject(1, { created_at: "2026-11-01T10:00:00Z" });
    const p2 = makeProject(2, { created_at: "2026-11-02T10:00:00Z" });

    const tasks: SidebarProjectTaskLike[] = [
      {
        id: 1,
        project_id: 1,
        created_at: "2026-11-05T10:00:00Z",
        latest_execution_at: "2026-11-05T10:05:00Z",
      },
      {
        id: 2,
        project_id: 2,
        created_at: "2026-11-10T10:00:00Z",
        latest_execution_at: "2026-11-10T10:05:00Z",
      },
      {
        id: 3,
        project_id: 1,
        created_at: "2026-11-15T10:00:00Z",
        latest_execution_at: "2026-11-15T10:20:00Z",
      },
    ];

    const result = getRecentSidebarProjects([p1, p2], tasks);
    expect(result.map((p) => p.id)).toEqual([1, 2]);
  });

  it("breaks equal execution dates by created_at descending, then id descending", () => {
    const p1 = makeProject(1, { created_at: "2026-11-01T10:00:00Z" });
    const p2 = makeProject(2, { created_at: "2026-11-05T10:00:00Z" });
    const p3 = makeProject(3, { created_at: "2026-11-05T10:00:00Z" });

    const tasks: SidebarProjectTaskLike[] = [
      { id: 1, project_id: 1, created_at: "2026-11-20T10:00:00Z" },
      { id: 2, project_id: 2, created_at: "2026-11-20T10:00:00Z" },
      { id: 3, project_id: 3, created_at: "2026-11-20T10:00:00Z" },
    ];

    const result = getRecentSidebarProjects([p1, p2, p3], tasks);
    expect(result.map((p) => p.id)).toEqual([3, 2, 1]);
  });

  it("handles missing or invalid dates and empty inputs gracefully", () => {
    expect(getRecentSidebarProjects(null, [])).toEqual([]);
    expect(getRecentSidebarProjects([], [])).toEqual([]);
    expect(getRecentSidebarProjects([makeProject(1)], [], {}, 0)).toEqual([]);

    const pInvalid = makeProject(1, { created_at: "not-a-date" });
    const pValid = makeProject(2, { created_at: "2026-11-01T10:00:00Z" });
    const tasks: SidebarProjectTaskLike[] = [
      { id: 1, project_id: 1, created_at: "bad", updated_at: "" },
    ];

    const result = getRecentSidebarProjects([pInvalid, pValid], tasks);
    expect(result.map((p) => p.id)).toEqual([2, 1]);
  });

  it("falls back to task.updated_at when task.created_at is omitted", () => {
    const p1 = makeProject(1, { created_at: "2026-11-01T10:00:00Z" });
    const p2 = makeProject(2, { created_at: "2026-11-05T10:00:00Z" });

    const tasks: SidebarProjectTaskLike[] = [
      { id: 1, project_id: 1, updated_at: "2026-11-20T10:00:00Z" },
    ];

    const result = getRecentSidebarProjects([p1, p2], tasks);
    expect(result.map((p) => p.id)).toEqual([1, 2]);
  });
});
