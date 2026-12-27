import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import BlackboardContextDrawer from "./BlackboardContextDrawer.svelte";
import { RIGHT_SIDEBAR_MODE } from "../../rightSidebarConfig.js";

afterEach(() => {
  cleanup();
});

describe("BlackboardContextDrawer", () => {
  const blackboard = {
    workflow: {
      project: "KlingKrunk",
      repository: "acme/web",
      branch: "feat/gh-222",
      pr_url: "https://github.com/acme/web/pull/222",
    },
    task: {
      key: "GH-222",
      title: "Add Context tab",
      description: "Line 1\nLine 2",
      url: "https://github.com/acme/web/issues/222",
      additional_context: "",
    },
    steps: {},
    step_contexts: {
      workflow_step_1: {
        blackboard_key: "implement_1",
        fields: {
          name: "Implement",
          output: "Line A\nLine B",
        },
      },
      conflict_1_step_0: {
        blackboard_key: "pr_conflict_event_1",
        fields: {
          target_branch: "main",
          status: "Conflicting files: src/App.svelte",
        },
      },
    },
  };

  it("renders workflow and task sections for the input task node", () => {
    render(BlackboardContextDrawer, {
      props: {
        mode: RIGHT_SIDEBAR_MODE.JIRA,
        step: null,
        blackboard,
      },
    });

    expect(screen.getByTestId("context-workflow-section")).toBeTruthy();
    expect(screen.getByTestId("context-task-section")).toBeTruthy();
    expect(screen.getByText("KlingKrunk")).toBeTruthy();
    expect(screen.getByText("feat/gh-222")).toBeTruthy();
    expect(screen.getByText("GH-222")).toBeTruthy();
    expect(screen.getByText("{workflow.branch}")).toBeTruthy();
    expect(screen.getByText("{task.additional_context}")).toBeTruthy();
    expect(screen.getByText("Empty")).toBeTruthy();
  });

  it("renders generated blackboard fields and key badge for completed step and event nodes", () => {
    const { rerender } = render(BlackboardContextDrawer, {
      props: {
        mode: RIGHT_SIDEBAR_MODE.LOGS,
        step: {
          step_key: "workflow_step_1",
          step_type: "ai_agent",
          status: "completed",
        },
        blackboard,
      },
    });

    expect(
      screen.getByTestId("context-blackboard-key").textContent?.trim(),
    ).toBe("steps.implement_1");
    expect(screen.getByText("Implement")).toBeTruthy();
    expect(screen.getByText(/Line A/)).toBeTruthy();

    rerender({
      mode: RIGHT_SIDEBAR_MODE.LOGS,
      step: {
        step_key: "conflict_1_step_0",
        step_type: "pr_conflict",
        status: "completed",
      },
      blackboard,
    });

    expect(
      screen.getByTestId("context-blackboard-key").textContent?.trim(),
    ).toBe("steps.pr_conflict_event_1");
    expect(screen.getByText("main")).toBeTruthy();
    expect(screen.getByText("Conflicting files: src/App.svelte")).toBeTruthy();
  });

  it("renders empty state when incomplete, missing, or malformed blackboard JSON is passed", () => {
    const { rerender } = render(BlackboardContextDrawer, {
      props: {
        mode: RIGHT_SIDEBAR_MODE.LOGS,
        step: {
          step_key: "workflow_step_2",
          step_type: "script",
          status: "in_progress",
        },
        blackboard,
      },
    });

    expect(screen.getByTestId("context-empty-state")).toBeTruthy();
    expect(screen.getByText("No context generated yet")).toBeTruthy();

    rerender({
      mode: RIGHT_SIDEBAR_MODE.JIRA,
      step: null,
      blackboard: "{broken json",
    });

    expect(screen.getByTestId("context-empty-state")).toBeTruthy();
    expect(screen.getByText("No blackboard context recorded")).toBeTruthy();
  });
});
