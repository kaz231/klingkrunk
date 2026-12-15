import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import ActionFailureTriggerNodeConfig from "./ActionFailureTriggerNodeConfig.svelte";

describe("ActionFailureTriggerNodeConfig", () => {
  it("renders github workflows as checkboxes, defaults auto-retry to false, and forwards toggles and button actions", async () => {
    const onUpdate = vi.fn();
    const onRemoveSubWorkflow = vi.fn();
    const onAddActionFailureStep = vi.fn();

    const { getByRole, getByTestId, getByText } = render(
      ActionFailureTriggerNodeConfig,
      {
        props: {
          actionFailureSubWorkflow: {
            watchedWorkflows: [],
            autoRetry: false,
            steps: [],
          },
          githubWorkflows: [
            {
              name: "CI",
              filename: "ci.yml",
              relative_path: ".github/workflows/ci.yml",
            },
            {
              name: "Lint",
              filename: "lint.yaml",
              relative_path: ".github/workflows/lint.yaml",
            },
          ],
          subStepCount: 0,
          onUpdate,
          onRemoveSubWorkflow,
          onAddActionFailureStep,
        },
      },
    );

    const ciCheckbox = /** @type {HTMLInputElement} */ (
      getByRole("checkbox", { name: /CI/i })
    );
    const lintCheckbox = /** @type {HTMLInputElement} */ (
      getByRole("checkbox", { name: /Lint/i })
    );
    expect(ciCheckbox.checked).toBe(false);
    expect(lintCheckbox.checked).toBe(false);

    await fireEvent.click(ciCheckbox);
    expect(onUpdate).toHaveBeenCalledWith({
      watchedWorkflows: [".github/workflows/ci.yml"],
    });

    const autoRetrySwitch = getByTestId("action-failure-auto-retry-toggle");
    expect(autoRetrySwitch.getAttribute("aria-checked")).toBe("false");
    await fireEvent.click(autoRetrySwitch);
    expect(onUpdate).toHaveBeenCalledWith({ autoRetry: true });

    await fireEvent.click(getByText("+ Add Action Failure Step"));
    expect(onAddActionFailureStep).toHaveBeenCalledTimes(1);

    await fireEvent.click(getByText("Remove Sub-Workflow"));
    expect(onRemoveSubWorkflow).toHaveBeenCalledTimes(1);
  });

  it("shows an empty state when no .github/workflows files exist and labels missing watched workflows", async () => {
    const { getByTestId, getByText, rerender } = render(
      ActionFailureTriggerNodeConfig,
      {
        props: {
          actionFailureSubWorkflow: {
            watchedWorkflows: [],
            autoRetry: false,
            steps: [],
          },
          githubWorkflows: [],
          subStepCount: 0,
          onUpdate: vi.fn(),
          onRemoveSubWorkflow: vi.fn(),
          onAddActionFailureStep: vi.fn(),
        },
      },
    );

    expect(getByTestId("no-github-workflows-message")).toBeTruthy();

    await rerender({
      actionFailureSubWorkflow: {
        watchedWorkflows: [".github/workflows/removed.yml"],
        autoRetry: true,
        steps: [],
      },
      githubWorkflows: [],
      subStepCount: 1,
      onUpdate: vi.fn(),
      onRemoveSubWorkflow: vi.fn(),
      onAddActionFailureStep: vi.fn(),
    });
    expect(
      getByText(".github/workflows/removed.yml (not found in repo)"),
    ).toBeTruthy();
  });
});
