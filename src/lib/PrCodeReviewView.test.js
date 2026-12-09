import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import PrCodeReviewView from "./PrCodeReviewView.svelte";

const SAMPLE_DIFF = [
  "diff --git a/src/auth.js b/src/auth.js",
  "index 1111111..2222222 100644",
  "--- a/src/auth.js",
  "+++ b/src/auth.js",
  "@@ -1,3 +1,4 @@",
  " export function login() {",
  "-  return false;",
  "+  const ok = true;",
  "+  return ok;",
  " }",
  "diff --git a/README.md b/README.md",
  "index 3333333..4444444 100644",
  "--- a/README.md",
  "+++ b/README.md",
  "@@ -1 +1,2 @@",
  " # Demo",
  "+Updated readme",
].join("\n");

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PrCodeReviewView", () => {
  const baseTask = {
    id: 10,
    issue_key: "SF-10",
    issue_summary: "Fallback title",
    pr_url: "https://github.com/acme/web/pull/42",
  };
  const basePrDetails = {
    number: 42,
    title: "Add fullscreen code review",
    url: "https://github.com/acme/web/pull/42",
    head_ref: "feat/sf-69",
    base_ref: "main",
  };

  it("shows loading state, renders header metadata, file tree, syntax-highlighted diff, and closes on Return", async () => {
    let resolveDiff;
    const loadPrDiff = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveDiff = resolve;
        }),
    );
    const onClose = vi.fn();

    render(PrCodeReviewView, {
      props: {
        open: true,
        task: baseTask,
        prDetails: basePrDetails,
        onClose,
        loadPrDiff,
      },
    });

    expect(loadPrDiff).toHaveBeenCalledWith(10, "main", "feat/sf-69");
    expect(screen.getByTestId("code-review-loading")).toBeTruthy();

    resolveDiff(SAMPLE_DIFF);
    await vi.waitFor(() => {
      expect(screen.queryByTestId("code-review-loading")).toBeNull();
    });

    // Header: PR title, GitHub link, Return button
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Add fullscreen code review",
      }),
    ).toBeTruthy();
    const ghLink = screen.getByTestId("code-review-github-link");
    expect(ghLink.getAttribute("href")).toBe(
      "https://github.com/acme/web/pull/42",
    );
    expect(ghLink.getAttribute("rel")).toBe("noopener noreferrer");

    // File tree shows both files and auto-selects first parsed file (src/auth.js)
    const fileButtons = screen.getAllByTestId("code-review-tree-file");
    expect(fileButtons).toHaveLength(2);
    expect(
      screen.getByTestId("code-review-selected-file-header").textContent,
    ).toContain("src/auth.js");

    // Added & removed lines rendered with syntax highlighting tokens
    const diffLines = screen.getAllByTestId("code-review-diff-line");
    const addLines = diffLines.filter(
      (el) => el.getAttribute("data-line-type") === "add",
    );
    const delLines = diffLines.filter(
      (el) => el.getAttribute("data-line-type") === "del",
    );
    expect(addLines).toHaveLength(2);
    expect(delLines).toHaveLength(1);
    expect(addLines[0].innerHTML).toContain("sh__token--keyword");
    expect(addLines[0].className).toContain("bg-status-success-subtle");
    expect(delLines[0].className).toContain("bg-status-danger-subtle");

    // Click second file in tree (README.md) -> central diff switches
    const readmeBtn = fileButtons.find(
      (btn) => btn.getAttribute("data-file-path") === "README.md",
    );
    await fireEvent.click(readmeBtn);
    await tick();
    expect(
      screen.getByTestId("code-review-selected-file-header").textContent,
    ).toContain("README.md");
    expect(screen.getByTestId("code-review-diff-pane").textContent).toContain(
      "Updated readme",
    );

    // Read-only: no comment or review submission controls
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /submit review|comment/i }),
    ).toBeNull();

    // Return button closes the fullscreen view
    await fireEvent.click(screen.getByTestId("code-review-return-button"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows error state and retries loading diff", async () => {
    const loadPrDiff = vi
      .fn()
      .mockRejectedValueOnce(new Error("Base branch 'main' not found"))
      .mockResolvedValueOnce(SAMPLE_DIFF);

    render(PrCodeReviewView, {
      props: {
        open: true,
        task: baseTask,
        prDetails: basePrDetails,
        onClose: vi.fn(),
        loadPrDiff,
      },
    });

    await vi.waitFor(() => {
      expect(screen.getByTestId("code-review-error")).toBeTruthy();
    });
    expect(screen.getByTestId("code-review-error").textContent).toContain(
      "Base branch 'main' not found",
    );

    await fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => {
      expect(screen.getByTestId("code-review-file-tree")).toBeTruthy();
    });
  });

  it("shows empty state when git diff returns no changed files", async () => {
    const loadPrDiff = vi.fn().mockResolvedValue("");

    render(PrCodeReviewView, {
      props: {
        open: true,
        task: baseTask,
        prDetails: basePrDetails,
        onClose: vi.fn(),
        loadPrDiff,
      },
    });

    await vi.waitFor(() => {
      expect(screen.getByTestId("code-review-empty")).toBeTruthy();
    });
    expect(screen.getByTestId("code-review-empty").textContent).toContain(
      "No changed files",
    );
  });
});
