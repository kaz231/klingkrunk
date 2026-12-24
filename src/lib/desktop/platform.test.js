import { describe, expect, it } from "vitest";
import { isMacPlatform } from "./platform.js";

describe("platform helpers", () => {
  it("detects macOS from userAgentData.platform, platform, or userAgent", () => {
    expect(isMacPlatform({ userAgentData: { platform: "macOS" } })).toBe(true);
    expect(isMacPlatform({ platform: "MacIntel" })).toBe(true);
    expect(
      isMacPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" }),
    ).toBe(true);
    expect(isMacPlatform({ platform: "Linux x86_64" })).toBe(false);
    expect(isMacPlatform({ platform: "Win32" })).toBe(false);
    expect(isMacPlatform(null)).toBe(false);
  });
});
