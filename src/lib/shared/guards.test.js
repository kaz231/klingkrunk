import { describe, expect, it } from "vitest";
import { isRecord, parseNonEmptyString } from "./index.js";

describe("shared/guards.js", () => {
  describe("isRecord", () => {
    it("returns true for plain objects and object records", () => {
      expect(isRecord({})).toBe(true);
      expect(isRecord({ a: 1 })).toBe(true);
      expect(isRecord(Object.create(null))).toBe(true);
    });

    it("returns false for null, arrays, primitives, and functions", () => {
      expect(isRecord(null)).toBe(false);
      expect(isRecord(undefined)).toBe(false);
      expect(isRecord([])).toBe(false);
      expect(isRecord([1, 2])).toBe(false);
      expect(isRecord("str")).toBe(false);
      expect(isRecord(42)).toBe(false);
      expect(isRecord(true)).toBe(false);
      expect(isRecord(() => {})).toBe(false);
    });
  });

  describe("parseNonEmptyString", () => {
    it("returns trimmed string for non-empty strings", () => {
      expect(parseNonEmptyString("hello")).toBe("hello");
      expect(parseNonEmptyString("  padded  ")).toBe("padded");
    });

    it("returns null for empty, whitespace-only, or non-string values", () => {
      expect(parseNonEmptyString("")).toBeNull();
      expect(parseNonEmptyString("   \t\n ")).toBeNull();
      expect(parseNonEmptyString(null)).toBeNull();
      expect(parseNonEmptyString(undefined)).toBeNull();
      expect(parseNonEmptyString(123)).toBeNull();
      expect(parseNonEmptyString({})).toBeNull();
    });
  });
});
