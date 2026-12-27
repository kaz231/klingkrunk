import { describe, expect, it } from "vitest";
import { ProjectName } from "./projectName.js";

describe("ProjectName", () => {
  describe("parse", () => {
    it("trims surrounding whitespace and returns non-empty names", () => {
      expect(ProjectName.parse("  KlingKrunk Studio \n")).toBe(
        "KlingKrunk Studio",
      );
      expect(ProjectName.parse("klingkrunk")).toBe("klingkrunk");
    });

    it("returns null for empty, whitespace-only, or non-string inputs", () => {
      expect(ProjectName.parse("")).toBeNull();
      expect(ProjectName.parse("   \t\n  ")).toBeNull();
      expect(ProjectName.parse(null)).toBeNull();
      expect(ProjectName.parse(undefined)).toBeNull();
      expect(ProjectName.parse(123)).toBeNull();
    });
  });

  describe("normalize", () => {
    it("returns trimmed string or empty string for invalid inputs", () => {
      expect(ProjectName.normalize("  My App  ")).toBe("My App");
      expect(ProjectName.normalize("   ")).toBe("");
      expect(ProjectName.normalize(null)).toBe("");
    });
  });

  describe("syncItems", () => {
    it("updates project_name only for matching project_id items", () => {
      const items = [
        { id: 1, project_id: 10, project_name: "old-name" },
        { id: 2, project_id: 20, project_name: "other" },
        { id: 3, project_id: 10, project_name: "old-name" },
      ];

      const updated = ProjectName.syncItems(items, {
        id: 10,
        name: "  New Name  ",
      });

      expect(updated).not.toBe(items);
      expect(updated).toEqual([
        { id: 1, project_id: 10, project_name: "New Name" },
        { id: 2, project_id: 20, project_name: "other" },
        { id: 3, project_id: 10, project_name: "New Name" },
      ]);
      expect(updated[1]).toBe(items[1]);
    });

    it("returns the original array reference when nothing changes or project is invalid", () => {
      const items = [{ id: 1, project_id: 10, project_name: "Same Name" }];

      expect(
        ProjectName.syncItems(items, { id: 10, name: "  Same Name  " }),
      ).toBe(items);
      expect(ProjectName.syncItems(items, { id: 99, name: "Other" })).toBe(
        items,
      );
      expect(ProjectName.syncItems(items, { id: 10, name: "   " })).toBe(items);
      expect(ProjectName.syncItems(items, null)).toBe(items);
    });
  });
});
