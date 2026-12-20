import { describe, expect, it } from "vitest";
import { parseProjectFileReference } from "./markdownFileLinks.js";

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
});
