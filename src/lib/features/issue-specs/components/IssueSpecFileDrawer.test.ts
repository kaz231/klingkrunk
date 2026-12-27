import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import IssueSpecFileDrawer from "./IssueSpecFileDrawer.svelte";

describe("IssueSpecFileDrawer", () => {
  afterEach(() => {
    cleanup();
  });

  it("loads and renders relative file path and read-only file content, and handles VS Code and Finder actions", async () => {
    const readFileFn = vi.fn().mockResolvedValue({
      relative_path: "src/lib/hello.js",
      content: "export const greeting = 'hello';\n",
    });
    const openInVscodeFn = vi.fn().mockResolvedValue(undefined);
    const revealInFinderFn = vi.fn().mockResolvedValue(undefined);
    const checkVscodeAvailableFn = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();

    render(IssueSpecFileDrawer, {
      props: {
        open: true,
        filePath: "./src/lib/hello.js",
        projectPath: "/Users/dev/klingkrunk",
        onClose,
        readFileFn,
        openInVscodeFn,
        revealInFinderFn,
        checkVscodeAvailableFn,
      },
    });

    await waitFor(() => {
      expect(readFileFn).toHaveBeenCalledWith(
        "/Users/dev/klingkrunk",
        "./src/lib/hello.js",
      );
      expect(screen.getByTestId("file-preview-path").textContent?.trim()).toBe(
        "src/lib/hello.js",
      );
      expect(screen.getByTestId("file-preview-content").textContent).toBe(
        "export const greeting = 'hello';\n",
      );
    });

    const vscodeBtn = await screen.findByTestId("file-preview-open-vscode");
    await fireEvent.click(vscodeBtn);
    expect(openInVscodeFn).toHaveBeenCalledWith(
      "/Users/dev/klingkrunk",
      "src/lib/hello.js",
    );

    await fireEvent.click(screen.getByTestId("file-preview-reveal-finder"));
    expect(revealInFinderFn).toHaveBeenCalledWith(
      "/Users/dev/klingkrunk",
      "src/lib/hello.js",
    );

    await fireEvent.click(
      screen.getByRole("button", { name: "Close file preview" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("hides the VS Code action when is_vscode_available returns false", async () => {
    const readFileFn = vi.fn().mockResolvedValue({
      relative_path: "README.md",
      content: "# Hello",
    });
    const checkVscodeAvailableFn = vi.fn().mockResolvedValue(false);
    const revealInFinderFn = vi.fn().mockResolvedValue(undefined);

    render(IssueSpecFileDrawer, {
      props: {
        open: true,
        filePath: "README.md",
        projectPath: "/Users/dev/klingkrunk",
        readFileFn,
        revealInFinderFn,
        checkVscodeAvailableFn,
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId("file-preview-content").textContent).toBe(
        "# Hello",
      );
    });
    expect(screen.queryByTestId("file-preview-open-vscode")).toBeNull();
    expect(screen.getByTestId("file-preview-reveal-finder")).toBeTruthy();
  });

  it("shows an error alert when reading the file fails or opening in VS Code / Finder fails", async () => {
    const readFileFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("File does not exist: missing.js"))
      .mockResolvedValueOnce({
        relative_path: "src/app.js",
        content: "const a = 1;",
      });
    const openInVscodeFn = vi
      .fn()
      .mockRejectedValue(new Error("VS Code CLI failed"));
    const revealInFinderFn = vi
      .fn()
      .mockRejectedValue(new Error("Finder unavailable"));
    const checkVscodeAvailableFn = vi.fn().mockResolvedValue(true);

    const { rerender } = render(IssueSpecFileDrawer, {
      props: {
        open: true,
        filePath: "missing.js",
        projectPath: "/Users/dev/klingkrunk",
        readFileFn,
        openInVscodeFn,
        revealInFinderFn,
        checkVscodeAvailableFn,
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId("file-preview-error").textContent).toContain(
        "File does not exist: missing.js",
      );
    });

    await rerender({
      open: true,
      filePath: "src/app.js",
      projectPath: "/Users/dev/klingkrunk",
      readFileFn,
      openInVscodeFn,
      revealInFinderFn,
      checkVscodeAvailableFn,
    });

    await waitFor(() => {
      expect(screen.getByTestId("file-preview-content").textContent).toBe(
        "const a = 1;",
      );
    });
    expect(screen.queryByTestId("file-preview-error")).toBeNull();

    await fireEvent.click(screen.getByTestId("file-preview-open-vscode"));
    await waitFor(() => {
      expect(screen.getByTestId("file-preview-error").textContent).toContain(
        "VS Code CLI failed",
      );
    });

    await fireEvent.click(screen.getByTestId("file-preview-reveal-finder"));
    await waitFor(() => {
      expect(screen.getByTestId("file-preview-error").textContent).toContain(
        "Finder unavailable",
      );
    });
  });

  it("displays optional target lines and highlights matching code lines without altering textContent", async () => {
    const fileContent =
      "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n";
    const readFileFn = vi.fn().mockResolvedValue({
      relative_path: "src/app.js",
      content: fileContent,
    });
    const checkVscodeAvailableFn = vi.fn().mockResolvedValue(false);

    render(IssueSpecFileDrawer, {
      props: {
        open: true,
        filePath: "src/app.js",
        fileLines: "2-3",
        projectPath: "/Users/dev/klingkrunk",
        readFileFn,
        checkVscodeAvailableFn,
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId("file-preview-lines").textContent?.trim()).toBe(
        "L2-3",
      );
      const contentEl = screen.getByTestId("file-preview-content");
      expect(contentEl.textContent).toBe(fileContent);
      const highlighted = contentEl.querySelectorAll(
        ".file-preview-line--highlighted",
      );
      expect(highlighted).toHaveLength(2);
      expect(highlighted[0].textContent).toContain("const b = 2;");
      expect(highlighted[1].textContent).toContain("const c = 3;");
    });
  });
});
