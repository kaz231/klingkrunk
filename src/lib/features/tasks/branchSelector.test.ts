// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  BRANCH_GROUP,
  buildBranchOptions,
  filterBranchOptions,
  formatBranchLoadError,
  normalizeOriginBranchName,
  resolveDefaultBaseBranch,
} from "./branchSelector.js";

describe("branchSelector", () => {
  describe("normalizeOriginBranchName", () => {
    it("adds origin/ prefix once and rejects blank or bare origin/ values", () => {
      expect(normalizeOriginBranchName("main")).toBe("origin/main");
      expect(normalizeOriginBranchName("  develop  ")).toBe("origin/develop");
      expect(normalizeOriginBranchName("origin/release/v1")).toBe(
        "origin/release/v1",
      );
      expect(normalizeOriginBranchName("origin/")).toBe("");
      expect(normalizeOriginBranchName("origin/   ")).toBe("");
      expect(normalizeOriginBranchName("")).toBe("");
      expect(normalizeOriginBranchName(null)).toBe("");
    });
  });

  describe("resolveDefaultBaseBranch", () => {
    it("returns current local branch when git repo is on a branch", () => {
      expect(
        resolveDefaultBaseBranch({
          is_repo: true,
          branch: "  feat/current  ",
          is_detached: false,
        }),
      ).toBe("feat/current");
    });

    it("returns empty string for detached HEAD, non-repo, or missing branch", () => {
      expect(
        resolveDefaultBaseBranch({
          is_repo: true,
          branch: "abc1234",
          is_detached: true,
        }),
      ).toBe("");
      expect(
        resolveDefaultBaseBranch({
          is_repo: false,
          branch: "main",
          is_detached: false,
        }),
      ).toBe("");
      expect(resolveDefaultBaseBranch(null)).toBe("");
    });
  });

  describe("buildBranchOptions", () => {
    it("combines and deduplicates local and origin/ branches preserving order", () => {
      const options = buildBranchOptions({
        localBranches: ["main", "develop", "main", "  ", "feat/ui"],
        remoteBranches: ["main", "origin/develop", "release/v1", "origin/"],
      });

      expect(options).toEqual([
        {
          value: "main",
          label: "main",
          group: BRANCH_GROUP.LOCAL,
          groupLabel: "Local",
        },
        {
          value: "develop",
          label: "develop",
          group: BRANCH_GROUP.LOCAL,
          groupLabel: "Local",
        },
        {
          value: "feat/ui",
          label: "feat/ui",
          group: BRANCH_GROUP.LOCAL,
          groupLabel: "Local",
        },
        {
          value: "origin/main",
          label: "origin/main",
          group: BRANCH_GROUP.ORIGIN,
          groupLabel: "Origin",
        },
        {
          value: "origin/develop",
          label: "origin/develop",
          group: BRANCH_GROUP.ORIGIN,
          groupLabel: "Origin",
        },
        {
          value: "origin/release/v1",
          label: "origin/release/v1",
          group: BRANCH_GROUP.ORIGIN,
          groupLabel: "Origin",
        },
      ]);
    });
  });

  describe("filterBranchOptions", () => {
    const sample = buildBranchOptions({
      localBranches: ["main", "develop", "feat/auth"],
      remoteBranches: ["main", "develop", "release/v2"],
    });

    it("returns all options when query is empty or whitespace", () => {
      expect(filterBranchOptions(sample, "")).toEqual(sample);
      expect(filterBranchOptions(sample, "   ")).toEqual(sample);
    });

    it("filters both local and origin/ branches by branch name", () => {
      expect(filterBranchOptions(sample, "dev").map((o) => o.value)).toEqual([
        "develop",
        "origin/develop",
      ]);
      expect(filterBranchOptions(sample, "AUTH").map((o) => o.value)).toEqual([
        "feat/auth",
      ]);
    });

    it("filters by origin/ prefix case-insensitively", () => {
      expect(
        filterBranchOptions(sample, "origin/").map((o) => o.value),
      ).toEqual(["origin/main", "origin/develop", "origin/release/v2"]);
      expect(
        filterBranchOptions(sample, "ORIGIN/rel").map((o) => o.value),
      ).toEqual(["origin/release/v2"]);
    });

    it("returns empty array when no branch matches or input is invalid", () => {
      expect(filterBranchOptions(sample, "nonexistent")).toEqual([]);
      expect(filterBranchOptions([], "main")).toEqual([]);
    });
  });

  describe("formatBranchLoadError", () => {
    it("formats partial and combined branch load errors", () => {
      expect(formatBranchLoadError()).toBe("");
      expect(formatBranchLoadError({ fetchError: "network timeout" })).toBe(
        "Failed to fetch origin branches: network timeout",
      );
      expect(
        formatBranchLoadError({
          localError: "not a repo",
          fetchError: "ssh denied",
        }),
      ).toBe(
        "Failed to load local branches: not a repo Failed to fetch origin branches: ssh denied",
      );
    });
  });
});
