import { describe, expect, it } from "vitest";
import {
  filterProjects,
  stepSearchResultIndex,
  type SearchableProject,
} from "./projectSearch.js";

const SAMPLE_PROJECTS: SearchableProject[] = [
  { id: 1, name: "alpha-service", path: "/Users/dev/work/alpha-service" },
  { id: 2, name: "beta-api", path: "/Users/dev/work/kling-tools/beta-api" },
  { id: 3, name: "klingkrunk", path: "/Users/dev/Projects/klingkrunk" },
  { id: 4, name: "my-kling-ui", path: "/Users/dev/Projects/my-kling-ui" },
];

describe("filterProjects", () => {
  it("returns all projects when query is empty or whitespace", () => {
    expect(filterProjects(SAMPLE_PROJECTS, "")).toEqual(SAMPLE_PROJECTS);
    expect(filterProjects(SAMPLE_PROJECTS, "   ")).toEqual(SAMPLE_PROJECTS);
    expect(filterProjects(SAMPLE_PROJECTS, undefined)).toEqual(SAMPLE_PROJECTS);
  });

  it("handles empty or invalid project lists gracefully", () => {
    expect(filterProjects([], "kling")).toEqual([]);
    expect(filterProjects(null, "kling")).toEqual([]);
    expect(filterProjects(undefined, "kling")).toEqual([]);
  });

  it("matches case-insensitively and ranks name prefix before name substring before path match", () => {
    expect(filterProjects(SAMPLE_PROJECTS, "  KLING ")).toEqual([
      SAMPLE_PROJECTS[2], // name starts with "kling"
      SAMPLE_PROJECTS[3], // name contains "kling"
      SAMPLE_PROJECTS[1], // path contains "kling"
    ]);
  });

  it("matches by project path segments", () => {
    expect(filterProjects(SAMPLE_PROJECTS, "Projects")).toEqual([
      SAMPLE_PROJECTS[2],
      SAMPLE_PROJECTS[3],
    ]);
  });

  it("returns an empty array when no projects match", () => {
    expect(filterProjects(SAMPLE_PROJECTS, "nonexistent-repo")).toEqual([]);
  });

  it("skips null/invalid items and missing name/path fields safely", () => {
    const partial: Array<SearchableProject | null> = [
      null,
      { id: 10 },
      { id: 11, name: "Docs" },
      { id: 12, path: "/tmp/docs-site" },
    ];
    expect(filterProjects(partial, "docs")).toEqual([
      { id: 11, name: "Docs" },
      { id: 12, path: "/tmp/docs-site" },
    ]);
  });
});

describe("stepSearchResultIndex", () => {
  it("returns -1 when count is zero or negative", () => {
    expect(stepSearchResultIndex(0, 1, 0)).toBe(-1);
    expect(stepSearchResultIndex(-1, -1, 0)).toBe(-1);
  });

  it("selects first on forward step and last on backward step when unset", () => {
    expect(stepSearchResultIndex(-1, 1, 3)).toBe(0);
    expect(stepSearchResultIndex(-1, -1, 3)).toBe(2);
  });

  it("wraps around at list boundaries", () => {
    expect(stepSearchResultIndex(2, 1, 3)).toBe(0);
    expect(stepSearchResultIndex(0, -1, 3)).toBe(2);
    expect(stepSearchResultIndex(1, 1, 3)).toBe(2);
  });
});
