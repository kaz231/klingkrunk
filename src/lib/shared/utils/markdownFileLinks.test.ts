import { describe, expect, it } from "vitest";
import {
  createProjectFileResolver,
  normalizeFileLineRange,
  parseProjectFileReference,
  splitFileReferenceAndLines,
} from "./markdownFileLinks.js";

describe("parseProjectFileReference", () => {
  it("normalizes valid relative file paths, dot-slash prefixes, and line anchors", () => {
    expect(parseProjectFileReference("src/lib/markdown.js")).toBe(
      "src/lib/markdown.js",
    );
    expect(parseProjectFileReference("./src/App.svelte")).toBe(
      "src/App.svelte",
    );
    expect(parseProjectFileReference("././src/App.svelte#L12-L34")).toBe(
      "src/App.svelte",
    );
    expect(parseProjectFileReference("src-tauri/src/lib.rs:42:8")).toBe(
      "src-tauri/src/lib.rs",
    );
    expect(parseProjectFileReference("package.json")).toBe("package.json");
    expect(parseProjectFileReference("Makefile")).toBe("Makefile");
    expect(parseProjectFileReference("Dockerfile.dev")).toBe("Dockerfile.dev");
    expect(parseProjectFileReference(".gitignore")).toBe(".gitignore");
  });

  it("supports optional allowExtensionlessWithSlash and ignoreProperNouns flags", () => {
    expect(parseProjectFileReference("scripts/build")).toBeNull();
    expect(
      parseProjectFileReference("scripts/build", {
        allowExtensionlessWithSlash: true,
      }),
    ).toBe("scripts/build");

    expect(parseProjectFileReference("Node.js")).toBe("Node.js");
    expect(
      parseProjectFileReference("Node.js", { ignoreProperNouns: true }),
    ).toBeNull();
  });

  it("rejects empty inputs, URLs, absolute paths, traversal, directories, and emails", () => {
    expect(parseProjectFileReference(null)).toBeNull();
    expect(parseProjectFileReference(undefined)).toBeNull();
    expect(parseProjectFileReference("   ")).toBeNull();
    expect(parseProjectFileReference("src/a b.js")).toBeNull();
    expect(parseProjectFileReference("src/a\0b.js")).toBeNull();
    expect(parseProjectFileReference("src\\a.js")).toBeNull();
    expect(parseProjectFileReference("https://example.com/a.js")).toBeNull();
    expect(parseProjectFileReference("mailto:dev@example.com")).toBeNull();
    expect(parseProjectFileReference("javascript:alert(1)")).toBeNull();
    expect(parseProjectFileReference("/etc/passwd")).toBeNull();
    expect(parseProjectFileReference("~/notes.md")).toBeNull();
    expect(parseProjectFileReference("#section")).toBeNull();
    expect(parseProjectFileReference("?query=1")).toBeNull();
    expect(parseProjectFileReference("../outside.txt")).toBeNull();
    expect(parseProjectFileReference("src/../outside.txt")).toBeNull();
    expect(parseProjectFileReference("src/./file.js")).toBeNull();
    expect(parseProjectFileReference("src/lib/")).toBeNull();
    expect(parseProjectFileReference("dev@example.com")).toBeNull();
    expect(parseProjectFileReference("unknown.xyz")).toBeNull();
  });

  it("normalizes line ranges and splits path/line anchors", () => {
    expect(normalizeFileLineRange("L12-L34")).toBe("12-34");
    expect(normalizeFileLineRange("#L42")).toBe("42");
    expect(normalizeFileLineRange(15)).toBe("15");
    expect(normalizeFileLineRange("null")).toBeNull();

    expect(splitFileReferenceAndLines("draft.rs:10-25")).toEqual({
      pathWithoutLine: "draft.rs",
      lines: "10-25",
    });
    expect(splitFileReferenceAndLines("src/App.svelte#L12-L34")).toEqual({
      pathWithoutLine: "src/App.svelte",
      lines: "12-34",
    });
  });

  it("resolves unambiguous filenames, paths, and optional lines from mentionedFiles", () => {
    const resolve = createProjectFileResolver([
      {
        name: "draft.rs",
        path: "./src-tauri/src/domains/issues/draft.rs",
        lines: "42-58",
      },
      { name: "mod.rs", path: "src-tauri/src/domains/issues/mod.rs" },
      { name: "mod.rs", path: "src-tauri/src/domains/projects/mod.rs" },
      { name: "build.zig", path: "native/build.zig", lines: "12" },
    ]);

    expect(resolve("draft.rs")).toEqual({
      path: "src-tauri/src/domains/issues/draft.rs",
      lines: "42-58",
    });
    expect(resolve("draft.rs:90")).toEqual({
      path: "src-tauri/src/domains/issues/draft.rs",
      lines: "90",
    });
    expect(resolve("src-tauri/src/domains/issues/draft.rs")).toEqual({
      path: "src-tauri/src/domains/issues/draft.rs",
      lines: "42-58",
    });
    expect(resolve("build.zig")).toEqual({
      path: "native/build.zig",
      lines: "12",
    });

    // Ambiguous filename across two paths must not resolve as bare filename
    expect(resolve("mod.rs")).toBeNull();
    expect(resolve("src-tauri/src/domains/projects/mod.rs")).toEqual({
      path: "src-tauri/src/domains/projects/mod.rs",
      lines: null,
    });

    // Falls back to heuristic relative path parsing when not in mentionedFiles
    expect(resolve("src/lib/markdown.js:5")).toEqual({
      path: "src/lib/markdown.js",
      lines: "5",
    });
  });
});
