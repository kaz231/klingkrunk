import { describe, expect, it } from "vitest";
import { getTitleBarPlatform, TITLE_BAR_PLATFORM } from "./titleBarHelpers.js";

describe("titleBar helpers", () => {
  it("formats title bar platform identifiers", () => {
    expect(getTitleBarPlatform(true)).toBe(TITLE_BAR_PLATFORM.MACOS);
    expect(getTitleBarPlatform(false)).toBe(TITLE_BAR_PLATFORM.OTHER);
  });
});
