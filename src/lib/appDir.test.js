import { describe, it, expect } from "vitest";
import { APP_DIR_NAME, appDir } from "./appDir.js";

describe("appDir", () => {
  it("exports APP_DIR_NAME as .sfapp", () => {
    expect(APP_DIR_NAME).toBe(".sfapp");
  });

  it("returns base ~/.sfapp for omitted, undefined, null, empty, whitespace, or separator-only inputs", () => {
    expect(appDir()).toBe("~/.sfapp");
    expect(appDir(undefined)).toBe("~/.sfapp");
    expect(appDir(null)).toBe("~/.sfapp");
    expect(appDir("")).toBe("~/.sfapp");
    expect(appDir("   ")).toBe("~/.sfapp");
    expect(appDir("\t\n")).toBe("~/.sfapp");
    expect(appDir("/")).toBe("~/.sfapp");
    expect(appDir("\\")).toBe("~/.sfapp");
    expect(appDir("///\\\\\\")).toBe("~/.sfapp");
    expect(appDir(" / \\ ")).toBe("~/.sfapp");
  });

  it("normalizes leading, trailing, repeated, and mixed path separators", () => {
    expect(appDir("/worktrees/")).toBe("~/.sfapp/worktrees");
    expect(appDir("\\worktrees\\")).toBe("~/.sfapp/worktrees");
    expect(appDir("///worktrees\\\\my-proj//sf-1///")).toBe(
      "~/.sfapp/worktrees/my-proj/sf-1",
    );
  });

  it("drops whitespace-only segments while preserving internal spaces inside segments", () => {
    expect(appDir("worktrees/   /sf-1")).toBe("~/.sfapp/worktrees/sf-1");
    expect(appDir("worktrees/My Project/sf-1")).toBe(
      "~/.sfapp/worktrees/My Project/sf-1",
    );
  });

  it("preserves nested subpaths cleanly", () => {
    expect(appDir("a/b/c/d.txt")).toBe("~/.sfapp/a/b/c/d.txt");
  });
});
