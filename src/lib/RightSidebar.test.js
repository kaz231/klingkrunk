import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import RightSidebar from "./RightSidebar.svelte";

function makeUnifiedDiff(fileSpecs) {
  return fileSpecs
    .map(({ path, lineCount }) => {
      const lines = [
        `diff --git a/${path} b/${path}`,
        "new file mode 100644",
        "--- /dev/null",
        `+++ b/${path}`,
        `@@ -0,0 +1,${lineCount} @@`,
      ];
      for (let i = 0; i < lineCount; i += 1) {
        lines.push(`+${path}-line-${i}`);
      }
      return lines.join("\n");
    })
    .join("\n");
}

function makeEmptyDiff(paths) {
  return paths
    .map(
      (path) =>
        `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 0000000..e69de29`,
    )
    .join("\n");
}

function countDomNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  let count = 0;
  while (walker.nextNode()) {
    count += 1;
  }
  return count;
}

function countFileCards(container) {
  return container.querySelectorAll('span[title^="src/"]').length;
}

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RightSidebar", () => {
  it("renders duplicate PR check names without throwing and handles closing/rerendering cleanly", async () => {
    const baseProps = {
      open: true,
      mode: "pr",
      task: {
        id: 1,
        issue_key: "SF-1",
        issue_summary: "Test task",
      },
      prDetails: {
        state: "open",
        number: 42,
        title: "Test PR",
        url: "https://github.com/org/repo/pull/42",
        checks_status: "failed",
        checks: [
          {
            name: "CI / test",
            status: "passed",
            raw_status: "completed",
            conclusion: "success",
            details_url: null,
          },
          {
            name: "CI / test",
            status: "failed",
            raw_status: "completed",
            conclusion: "failure",
            details_url: "https://github.com/org/repo/actions/runs/2",
          },
        ],
        review_status: "none",
        approvals_count: 0,
        reviews: [],
        comments_count: 0,
        comments: [],
      },
    };

    const { rerender } = render(RightSidebar, { props: baseProps });

    expect(screen.getAllByText("CI / test")).toHaveLength(2);
    expect(screen.getByText("success")).toBeTruthy();
    expect(screen.getByText("failure")).toBeTruthy();

    await rerender({ ...baseProps, open: false });
    await rerender({
      ...baseProps,
      open: true,
      prDetails: {
        ...baseProps.prDetails,
        checks: [
          ...baseProps.prDetails.checks,
          {
            name: "CI / test",
            status: "running",
            raw_status: "in_progress",
            conclusion: null,
            details_url: null,
          },
        ],
      },
    });

    expect(screen.getAllByText("CI / test")).toHaveLength(3);
    expect(screen.getByText("in_progress")).toBeTruthy();
  });

  it("resets collapsedFiles when task.id or step.step_key changes, but preserves it on step.logs updates", async () => {
    const diff = makeUnifiedDiff([
      { path: "src/alpha.js", lineCount: 3 },
      { path: "src/beta.js", lineCount: 3 },
    ]);

    const baseProps = {
      open: true,
      mode: "review",
      task: { id: 1, issue_key: "SF-1", issue_summary: "Task 1" },
      step: {
        step_key: "workflow_step_1",
        title: "Step 1",
        status: "in_progress",
        logs: "line 1\n",
      },
      telemetry: { diff_snapshot: diff },
    };

    const { rerender } = render(RightSidebar, { props: baseProps });

    expect(screen.getByText("src/alpha.js-line-0")).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: /src\/alpha\.js/ }),
    );
    expect(screen.queryByText("src/alpha.js-line-0")).toBeNull();

    // Updating step.logs on the same (task.id, step.step_key) preserves collapse state.
    await rerender({
      ...baseProps,
      step: { ...baseProps.step, logs: "line 1\nline 2\n" },
    });
    expect(screen.queryByText("src/alpha.js-line-0")).toBeNull();

    // Changing step.step_key resets collapsedFiles.
    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_2", title: "Step 2" },
    });
    expect(screen.getByText("src/alpha.js-line-0")).toBeTruthy();

    // Collapse again, then change task.id while keeping step_key identical -> resets.
    await fireEvent.click(
      screen.getByRole("button", { name: /src\/alpha\.js/ }),
    );
    expect(screen.queryByText("src/alpha.js-line-0")).toBeNull();

    await rerender({
      ...baseProps,
      task: { id: 2, issue_key: "SF-2", issue_summary: "Task 2" },
      step: { ...baseProps.step, step_key: "workflow_step_2", title: "Step 2" },
    });
    expect(screen.getByText("src/alpha.js-line-0")).toBeTruthy();
  });

  it("windows 2,200-line diffs below 2,000 DOM nodes, expands incrementally, frees budget on collapse, and resets on target change", async () => {
    const diff = makeUnifiedDiff([
      { path: "src/huge-1.js", lineCount: 1100 },
      { path: "src/huge-2.js", lineCount: 1100 },
    ]);

    const baseProps = {
      open: true,
      mode: "review",
      task: { id: 1, issue_key: "SF-1", issue_summary: "Large diff" },
      step: {
        step_key: "workflow_step_1",
        title: "Code",
        status: "completed",
        logs: "",
      },
      telemetry: { diff_snapshot: diff },
    };

    const { container, rerender } = render(RightSidebar, { props: baseProps });

    expect(screen.getByText("2 files changed")).toBeTruthy();
    expect(screen.getByText("+2200")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /src\/huge-1\.js/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /src\/huge-2\.js/ }),
    ).toBeTruthy();

    // Mounted DOM elements & total DOM nodes are strictly bounded below 2,000.
    expect(container.querySelectorAll("*").length).toBeLessThan(2000);
    expect(countDomNodes(container)).toBeLessThan(2000);
    expect(screen.getByText(/Showing 100 of 2200 diff lines/)).toBeTruthy();
    expect(screen.queryByText("src/huge-2.js-line-0")).toBeNull();

    // Collapsing file 1 immediately frees the 100-line budget for file 2.
    await fireEvent.click(
      screen.getByRole("button", { name: /src\/huge-1\.js/ }),
    );
    expect(screen.getByText("src/huge-2.js-line-0")).toBeTruthy();

    // Expand file 1 again and test incremental expansion ("Show next 200 lines").
    await fireEvent.click(
      screen.getByRole("button", { name: /src\/huge-1\.js/ }),
    );
    expect(screen.getByText("src/huge-1.js-line-99")).toBeTruthy();
    expect(screen.queryByText("src/huge-1.js-line-100")).toBeNull();

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );
    expect(screen.getByText("src/huge-1.js-line-299")).toBeTruthy();

    // Resetting step_key resets the window back to 100 lines.
    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_2" },
    });
    expect(screen.getByText(/Showing 100 of 2200 diff lines/)).toBeTruthy();
    expect(screen.queryByText("src/huge-1.js-line-299")).toBeNull();

    // "Show all" renders the final line and removes the pagination bar.
    await fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("src/huge-2.js-line-1099")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("keeps element and total DOM node counts strictly below 2,000 for many-file diffs (60x50 and 60x5)", async () => {
    const diff60x50 = makeUnifiedDiff(
      Array.from({ length: 60 }, (_, i) => ({
        path: `src/many-${i}.js`,
        lineCount: 50,
      })),
    );
    const diff60x5 = makeUnifiedDiff(
      Array.from({ length: 60 }, (_, i) => ({
        path: `src/small-${i}.js`,
        lineCount: 5,
      })),
    );

    const baseProps = {
      open: true,
      mode: "review",
      task: { id: 1, issue_key: "SF-10", issue_summary: "Many files" },
      step: {
        step_key: "workflow_step_1",
        title: "Code",
        status: "completed",
        logs: "",
      },
      telemetry: { diff_snapshot: diff60x50 },
    };

    const { container, rerender } = render(RightSidebar, { props: baseProps });

    expect(screen.getByText("60 files changed")).toBeTruthy();
    expect(screen.getByText("+3000")).toBeTruthy();
    expect(container.querySelectorAll("*").length).toBeLessThan(2000);
    expect(countDomNodes(container)).toBeLessThan(2000);
    expect(
      screen.getByText(/Showing 100 of 3000 diff lines.*45 more files/),
    ).toBeTruthy();

    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_2" },
      telemetry: { diff_snapshot: diff60x5 },
    });

    expect(screen.getByText("60 files changed")).toBeTruthy();
    expect(screen.getByText("+300")).toBeTruthy();
    expect(container.querySelectorAll("*").length).toBeLessThan(2000);
    expect(countDomNodes(container)).toBeLessThan(2000);
    expect(
      screen.getByText(/Showing 75 of 300 diff lines.*45 more files/),
    ).toBeTruthy();
  });

  it("advances diffFileLimit across small and empty files so 'Show next N lines' reveals the promised lines and 'Show all' handles growth", async () => {
    // 1) 120 x 1-line files: clicking "Show next 105 lines" reveals all remaining 105 lines.
    const diff120x1 = makeUnifiedDiff(
      Array.from({ length: 120 }, (_, i) => ({
        path: `src/one-${i}.js`,
        lineCount: 1,
      })),
    );
    const baseProps = {
      open: true,
      mode: "review",
      task: { id: 1, issue_key: "SF-11", issue_summary: "Small files" },
      step: {
        step_key: "workflow_step_1",
        title: "Code",
        status: "completed",
        logs: "",
      },
      telemetry: { diff_snapshot: diff120x1 },
    };

    const { rerender } = render(RightSidebar, { props: baseProps });
    expect(
      screen.getByText(/Showing 15 of 120 diff lines.*105 more files/),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 105 lines" }),
    );
    expect(screen.getByText("src/one-119.js-line-0")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();

    // 2) 20x1 + 50x0 (empty) + 20x1: clicking "Show next 25 lines" skips empty files to reveal 25 lines.
    const emptyFilesDiff = [
      makeUnifiedDiff(
        Array.from({ length: 20 }, (_, i) => ({
          path: `src/pre-${i}.js`,
          lineCount: 1,
        })),
      ),
      ...Array.from(
        { length: 50 },
        (_, i) =>
          `diff --git a/src/empty-${i}.txt b/src/empty-${i}.txt\nnew file mode 100644\nindex 0000000..e69de29`,
      ),
      makeUnifiedDiff(
        Array.from({ length: 20 }, (_, i) => ({
          path: `src/post-${i}.js`,
          lineCount: 1,
        })),
      ),
    ].join("\n");

    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_2" },
      telemetry: { diff_snapshot: emptyFilesDiff },
    });
    expect(
      screen.getByText(/Showing 15 of 40 diff lines.*75 more files/),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 25 lines" }),
    );
    expect(screen.getByText("src/post-19.js-line-0")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();

    // 3) 250 x 1-line files: "Show next 200 lines" reveals exactly +200 lines (15 -> 215).
    const diff250x1 = makeUnifiedDiff(
      Array.from({ length: 250 }, (_, i) => ({
        path: `src/batch-${i}.js`,
        lineCount: 1,
      })),
    );
    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_3" },
      telemetry: { diff_snapshot: diff250x1 },
    });
    expect(
      screen.getByText(/Showing 15 of 250 diff lines.*235 more files/),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );
    expect(
      screen.getByText(/Showing 215 of 250 diff lines.*35 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/batch-214.js-line-0")).toBeTruthy();

    // 4) "Show all" stays expanded when telemetry.diff_snapshot appends more files on the same step.
    await fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("src/batch-249.js-line-0")).toBeTruthy();
    const diff255x1 = makeUnifiedDiff(
      Array.from({ length: 255 }, (_, i) => ({
        path: `src/batch-${i}.js`,
        lineCount: 1,
      })),
    );
    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_3" },
      telemetry: { diff_snapshot: diff255x1 },
    });
    expect(screen.getByText("src/batch-254.js-line-0")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("does not explode diffFileLimit or DOM nodes when clicking 'Show next 200 lines' on mixed large-then-many-small/empty diffs", async () => {
    // 1) 500 lines in file 0 + 250 x 1-line files (Click 1 & Click 2).
    const mixedSmallDiff = makeUnifiedDiff([
      { path: "src/big-0.js", lineCount: 500 },
      ...Array.from({ length: 250 }, (_, i) => ({
        path: `src/tiny-${i + 1}.js`,
        lineCount: 1,
      })),
    ]);

    const baseProps = {
      open: true,
      mode: "review",
      task: { id: 1, issue_key: "SF-12", issue_summary: "Mixed diff" },
      step: {
        step_key: "workflow_step_1",
        title: "Code",
        status: "completed",
        logs: "",
      },
      telemetry: { diff_snapshot: mixedSmallDiff },
    };

    const { container, rerender } = render(RightSidebar, { props: baseProps });

    expect(
      screen.getByText(/Showing 100 of 750 diff lines.*236 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-99")).toBeTruthy();
    expect(screen.getByText("src/tiny-14.js")).toBeTruthy();
    expect(screen.queryByText("src/big-0.js-line-100")).toBeNull();
    expect(screen.queryByText("src/tiny-15.js")).toBeNull();
    expect(countFileCards(container)).toBe(15);
    expect(container.querySelectorAll("*").length).toBeLessThan(800);
    expect(countDomNodes(container)).toBeLessThan(2000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 300 of 750 diff lines.*216 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-299")).toBeTruthy();
    expect(screen.getByText("src/tiny-34.js")).toBeTruthy();
    expect(screen.queryByText("src/big-0.js-line-300")).toBeNull();
    expect(screen.queryByText("src/tiny-35.js")).toBeNull();
    expect(countFileCards(container)).toBe(35);
    expect(container.querySelectorAll("*").length).toBeLessThan(2000);
    expect(countDomNodes(container)).toBeLessThan(5000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 500 of 750 diff lines.*196 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-499")).toBeTruthy();
    expect(screen.getByText("src/tiny-54.js")).toBeTruthy();
    expect(screen.queryByText("src/tiny-1.js-line-0")).toBeNull();
    expect(screen.queryByText("src/tiny-55.js")).toBeNull();
    expect(countFileCards(container)).toBe(55);
    expect(container.querySelectorAll("*").length).toBeLessThan(3300);
    expect(countDomNodes(container)).toBeLessThan(8000);

    // 2) 500 lines in file 0 + 500 empty (0-line) files + 200 x 1-line files (Click 1 & Click 2).
    const empty500 = makeEmptyDiff(
      Array.from({ length: 500 }, (_, i) => `src/empty-${i + 1}.txt`),
    );
    const trailing200 = makeUnifiedDiff(
      Array.from({ length: 200 }, (_, i) => ({
        path: `src/tiny-${i + 1}.js`,
        lineCount: 1,
      })),
    );
    const mixedEmptyDiff = [
      makeUnifiedDiff([{ path: "src/big-0.js", lineCount: 500 }]),
      empty500,
      trailing200,
    ].join("\n");

    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_2" },
      telemetry: { diff_snapshot: mixedEmptyDiff },
    });

    expect(
      screen.getByText(/Showing 100 of 700 diff lines.*686 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-99")).toBeTruthy();
    expect(screen.getByText("src/empty-14.txt")).toBeTruthy();
    expect(screen.queryByText("src/empty-15.txt")).toBeNull();
    expect(countFileCards(container)).toBe(15);
    expect(container.querySelectorAll("*").length).toBeLessThan(800);
    expect(countDomNodes(container)).toBeLessThan(2000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 300 of 700 diff lines.*666 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-299")).toBeTruthy();
    expect(screen.getByText("src/empty-34.txt")).toBeTruthy();
    expect(screen.queryByText("src/empty-35.txt")).toBeNull();
    expect(countFileCards(container)).toBe(35);
    expect(container.querySelectorAll("*").length).toBeLessThan(2000);
    expect(countDomNodes(container)).toBeLessThan(5000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 500 of 700 diff lines.*646 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-499")).toBeTruthy();
    expect(screen.getByText("src/empty-54.txt")).toBeTruthy();
    expect(screen.queryByText("src/empty-55.txt")).toBeNull();
    expect(screen.queryByText("src/tiny-1.js")).toBeNull();
    expect(countFileCards(container)).toBe(55);
    expect(container.querySelectorAll("*").length).toBeLessThan(3200);
    expect(countDomNodes(container)).toBeLessThan(7800);

    // 3) 300 lines in file 0 + 500 empty (0-line) files + 200 x 1-line files (Click 1).
    const diff300Empty = [
      makeUnifiedDiff([{ path: "src/big-0.js", lineCount: 300 }]),
      empty500,
      trailing200,
    ].join("\n");

    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_3" },
      telemetry: { diff_snapshot: diff300Empty },
    });

    expect(
      screen.getByText(/Showing 100 of 500 diff lines.*686 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-99")).toBeTruthy();
    expect(screen.queryByText("src/empty-15.txt")).toBeNull();
    expect(countFileCards(container)).toBe(15);
    expect(container.querySelectorAll("*").length).toBeLessThan(800);
    expect(countDomNodes(container)).toBeLessThan(2000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 300 of 500 diff lines.*666 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-299")).toBeTruthy();
    expect(screen.getByText("src/empty-34.txt")).toBeTruthy();
    expect(screen.queryByText("src/empty-35.txt")).toBeNull();
    expect(screen.queryByText("src/tiny-1.js")).toBeNull();
    expect(countFileCards(container)).toBe(35);
    expect(container.querySelectorAll("*").length).toBeLessThan(2000);
    expect(countDomNodes(container)).toBeLessThan(5000);

    // 4) 350 lines in file 0 + 500 empty (0-line) files + 200 x 1-line files (Click 1).
    const diff350Empty = [
      makeUnifiedDiff([{ path: "src/big-0.js", lineCount: 350 }]),
      empty500,
      trailing200,
    ].join("\n");

    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_4" },
      telemetry: { diff_snapshot: diff350Empty },
    });

    expect(
      screen.getByText(/Showing 100 of 550 diff lines.*686 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-99")).toBeTruthy();
    expect(screen.queryByText("src/empty-15.txt")).toBeNull();
    expect(countFileCards(container)).toBe(15);
    expect(container.querySelectorAll("*").length).toBeLessThan(800);
    expect(countDomNodes(container)).toBeLessThan(2000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 300 of 550 diff lines.*666 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/big-0.js-line-299")).toBeTruthy();
    expect(screen.getByText("src/empty-34.txt")).toBeTruthy();
    expect(screen.queryByText("src/big-0.js-line-300")).toBeNull();
    expect(screen.queryByText("src/empty-35.txt")).toBeNull();
    expect(screen.queryByText("src/tiny-1.js")).toBeNull();
    expect(countFileCards(container)).toBe(35);
    expect(container.querySelectorAll("*").length).toBeLessThan(2000);
    expect(countDomNodes(container)).toBeLessThan(5000);
  });

  it("handles partial hiddenLines (< 200), collapsed leading files, and collapsed files beyond diffFileLimit when paginating mixed diffs", async () => {
    // 1) 150 lines in file 0 + 250 x 1-line files (partial hiddenLines < 200).
    const partialDiff = makeUnifiedDiff([
      { path: "src/med-0.js", lineCount: 150 },
      ...Array.from({ length: 250 }, (_, i) => ({
        path: `src/small-${i + 1}.js`,
        lineCount: 1,
      })),
    ]);

    const baseProps = {
      open: true,
      mode: "review",
      task: { id: 1, issue_key: "SF-13", issue_summary: "Boundary pagination" },
      step: {
        step_key: "workflow_step_1",
        title: "Code",
        status: "completed",
        logs: "",
      },
      telemetry: { diff_snapshot: partialDiff },
    };

    const { container, rerender } = render(RightSidebar, { props: baseProps });

    expect(
      screen.getByText(/Showing 100 of 400 diff lines.*236 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/med-0.js-line-99")).toBeTruthy();
    expect(screen.getByText("src/small-14.js")).toBeTruthy();
    expect(screen.queryByText("src/med-0.js-line-100")).toBeNull();
    expect(screen.queryByText("src/small-15.js")).toBeNull();
    expect(countFileCards(container)).toBe(15);
    expect(container.querySelectorAll("*").length).toBeLessThan(800);
    expect(countDomNodes(container)).toBeLessThan(2000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 300 of 400 diff lines.*100 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/med-0.js-line-149")).toBeTruthy();
    expect(screen.getByText("src/small-150.js-line-0")).toBeTruthy();
    expect(screen.queryByText("src/small-151.js")).toBeNull();
    expect(countFileCards(container)).toBe(151);
    expect(container.querySelectorAll("*").length).toBeLessThan(3200);
    expect(countDomNodes(container)).toBeLessThan(8200);

    // 2) File 0 collapsed on 500 + 250x1, then Click 1.
    const mixedSmallDiff = makeUnifiedDiff([
      { path: "src/big-0.js", lineCount: 500 },
      ...Array.from({ length: 250 }, (_, i) => ({
        path: `src/tiny-${i + 1}.js`,
        lineCount: 1,
      })),
    ]);

    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_2" },
      telemetry: { diff_snapshot: mixedSmallDiff },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: /src\/big-0\.js/ }),
    );

    expect(
      screen.getByText(/Showing 14 of 750 diff lines.*236 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/tiny-14.js-line-0")).toBeTruthy();
    expect(screen.queryByText("src/big-0.js-line-0")).toBeNull();
    expect(screen.queryByText("src/tiny-15.js")).toBeNull();
    expect(countFileCards(container)).toBe(15);
    expect(container.querySelectorAll("*").length).toBeLessThan(500);
    expect(countDomNodes(container)).toBeLessThan(1000);

    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 200 lines" }),
    );

    expect(
      screen.getByText(/Showing 214 of 750 diff lines.*36 more files/),
    ).toBeTruthy();
    expect(screen.getByText("src/tiny-214.js-line-0")).toBeTruthy();
    expect(screen.queryByText("src/big-0.js-line-0")).toBeNull();
    expect(screen.queryByText("src/tiny-215.js")).toBeNull();
    expect(countFileCards(container)).toBe(215);
    expect(container.querySelectorAll("*").length).toBeLessThan(3500);
    expect(countDomNodes(container)).toBeLessThan(9000);

    // 3) Collapsed file beyond diffFileLimit after mode switch (review -> logs -> review).
    const beyondLimitDiff = makeUnifiedDiff(
      Array.from({ length: 25 }, (_, i) => ({
        path: `src/f-${i}.js`,
        lineCount: i === 20 ? 30 : 2,
      })),
    );

    await rerender({
      ...baseProps,
      step: { ...baseProps.step, step_key: "workflow_step_3", logs: "ok\n" },
      telemetry: { diff_snapshot: beyondLimitDiff },
    });

    expect(
      screen.getByText(/Showing 30 of 78 diff lines.*10 more files/),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Show next 48 lines" }),
    );
    expect(countFileCards(container)).toBe(25);
    expect(screen.getByText("src/f-20.js-line-0")).toBeTruthy();

    await fireEvent.click(
      screen.getByRole("button", { name: /src\/f-20\.js/ }),
    );
    expect(screen.queryByText("src/f-20.js-line-0")).toBeNull();

    await rerender({
      ...baseProps,
      mode: "logs",
      step: { ...baseProps.step, step_key: "workflow_step_3", logs: "ok\n" },
      telemetry: { diff_snapshot: beyondLimitDiff },
    });
    await rerender({
      ...baseProps,
      mode: "review",
      step: { ...baseProps.step, step_key: "workflow_step_3", logs: "ok\n" },
      telemetry: { diff_snapshot: beyondLimitDiff },
    });

    expect(countFileCards(container)).toBe(15);
    expect(
      screen.getByText(/Showing 30 of 78 diff lines.*10 more files/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Show next 18 lines" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Show next 48 lines" }),
    ).toBeNull();
  });

  it("coalesces logContainer auto-scroll via requestAnimationFrame and cancels on close and unmount", async () => {
    let nextId = 1;
    const rafQueue = new Map();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        const id = nextId;
        nextId += 1;
        rafQueue.set(id, cb);
        return id;
      });
    const cafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        rafQueue.delete(id);
      });

    const baseProps = {
      open: true,
      mode: "logs",
      task: { id: 1, issue_key: "SF-1", issue_summary: "Logs" },
      step: {
        step_key: "workflow_step_1",
        title: "Build",
        status: "in_progress",
        logs: "line-0\n",
      },
    };

    const { container, rerender, unmount } = render(RightSidebar, {
      props: baseProps,
    });

    const logContainer = container.querySelector("pre")?.parentElement;
    expect(logContainer).toBeTruthy();
    Object.defineProperty(logContainer, "scrollHeight", {
      configurable: true,
      get: () => 600,
    });
    logContainer.scrollTop = 0;

    // Rapidly push 10 log updates before the frame fires.
    for (let i = 1; i <= 10; i += 1) {
      await rerender({
        ...baseProps,
        step: { ...baseProps.step, logs: `line-0\nline-${i}\n` },
      });
    }

    expect(rafSpy).toHaveBeenCalledTimes(1);
    expect(logContainer.scrollTop).toBe(0);

    // Flush the single queued rAF -> scrolls once to bottom.
    for (const [id, cb] of Array.from(rafQueue.entries())) {
      rafQueue.delete(id);
      cb(16);
    }
    await tick();
    expect(logContainer.scrollTop).toBe(600);

    // Schedule another scroll, then close sidebar before rAF runs -> cancels rAF.
    await rerender({
      ...baseProps,
      step: { ...baseProps.step, logs: "line-0\nline-11\n" },
    });
    expect(rafQueue.size).toBe(1);

    await rerender({ ...baseProps, open: false });
    expect(cafSpy).toHaveBeenCalledTimes(1);
    expect(rafQueue.size).toBe(0);

    // Re-open, schedule another scroll, then unmount -> cancels rAF.
    await rerender({
      ...baseProps,
      open: true,
      step: { ...baseProps.step, logs: "line-0\nline-12\n" },
    });
    expect(rafQueue.size).toBe(1);

    unmount();
    expect(cafSpy).toHaveBeenCalledTimes(2);
    expect(rafQueue.size).toBe(0);
  });
});
