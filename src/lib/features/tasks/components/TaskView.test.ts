import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import TaskView from "./TaskView.svelte";
import type { Task } from "../types.js";
import {
  createTerminalsStore,
  DEFAULT_TAB_ID,
  TERMINALS_CONTEXT_KEY,
} from "$lib/features/terminals";

const sampleTask: Task = {
  id: 1,
  project_id: 10,
  project_name: "KlingKrunk",
  project_path: "/tmp/klingkrunk",
  issue_key: "SF-101",
  issue_summary: "Add terminal tabs",
  issue_description: "Details",
  issue_provider: "github",
  issue_repo: "acme/klingkrunk",
  issue_status: "In Progress",
  issue_priority: null,
  issue_type: null,
  issue_assignee: null,
  issue_url: null,
  worktree_name: "wt-1",
  worktree_path: "/tmp/wt-1",
  additional_context: null,
  pr_url: null,
  archived_at: null,
  updated_at: "2026-11-28T10:00:00Z",
  created_at: "2026-11-28T09:00:00Z",
  has_in_progress_step: false,
};

const sampleSteps = [
  {
    id: 11,
    task_id: 1,
    step_key: "workflow_step_1",
    step_type: "ai_agent",
    title: "Implement feature",
    subtitle: "Done",
    status: "completed",
    logs: "",
    started_at: "2026-11-28T10:00:00Z",
    completed_at: "2026-11-28T10:05:00Z",
    config_json: null,
  },
];

describe("TaskView.svelte", () => {
  afterEach(() => {
    cleanup();
  });

  it("dispatches terminal tab creation, selection, closing, and session resume via terminals context", async () => {
    const terminalsStore = createTerminalsStore();
    const onDelete = vi.fn();

    render(TaskView, {
      props: {
        task: sampleTask,
        steps: sampleSteps,
        telemetryByStep: {
          workflow_step_1: { claude_session_id: "sess-123" },
        },
        onDelete,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    expect(screen.getByText("Execution Timeline")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Open Terminal in Worktree" }),
    ).toBeNull();

    const tablist = screen.getByRole("tablist", { name: "Task tabs" });
    await fireEvent.click(
      within(tablist).getByRole("button", { name: "New terminal tab" }),
    );
    expect(terminalsStore.getTaskTabs(sampleTask.id)).toHaveLength(1);
    expect(screen.queryByText("Execution Timeline")).toBeNull();

    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Overview" }),
    );
    expect(terminalsStore.getActiveTabId(sampleTask.id)).toBe(DEFAULT_TAB_ID);
    expect(screen.getByText("Execution Timeline")).toBeTruthy();

    await fireEvent.click(
      within(tablist).getByRole("button", { name: "New terminal tab" }),
    );
    expect(terminalsStore.getTaskTabs(sampleTask.id)).toHaveLength(2);

    const closeButtons = within(tablist).getAllByRole("button", {
      name: "Close zsh tab",
    });
    await fireEvent.click(closeButtons[0]);
    expect(terminalsStore.getTaskTabs(sampleTask.id)).toHaveLength(1);

    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Overview" }),
    );
    await fireEvent.click(
      screen.getByRole("button", { name: "Claude Session" }),
    );
    const tabs = terminalsStore.getTaskTabs(sampleTask.id);
    expect(tabs).toHaveLength(2);
    expect(tabs[1].title).toBe("Claude Session");
    expect(tabs[1].initialCommand).toBe("claude --resume 'sess-123'");
  });

  it("forwards onOpenProject and onExport from TaskView to TaskHeader", async () => {
    const terminalsStore = createTerminalsStore();
    const onOpenProject = vi.fn();
    const onExport = vi.fn();

    render(TaskView, {
      props: {
        task: sampleTask,
        steps: sampleSteps,
        onOpenProject,
        onExport,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    await fireEvent.click(screen.getByRole("button", { name: "KlingKrunk" }));
    expect(onOpenProject).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenCalledWith(sampleTask.project_id);

    await fireEvent.click(screen.getByTestId("task-actions-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: "Export" }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it("resumes an Antigravity step session in an Antigravity Session terminal tab", async () => {
    const terminalsStore = createTerminalsStore();
    const antigravityStep = {
      ...sampleSteps[0],
      config_json: JSON.stringify({ agent: "antigravity" }),
    };

    render(TaskView, {
      props: {
        task: sampleTask,
        steps: [antigravityStep],
        telemetryByStep: {
          workflow_step_1: { claude_session_id: "conv-agy-42" },
        },
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const agyButton = screen.getByRole("button", {
      name: "Antigravity Session",
    });
    expect(agyButton.getAttribute("title")).toBe(
      "Resume Antigravity session (conv-agy-42)",
    );

    await fireEvent.click(agyButton);
    const tabs = terminalsStore.getTaskTabs(sampleTask.id);
    expect(tabs).toHaveLength(1);
    expect(tabs[0].title).toBe("Antigravity Session");
    expect(tabs[0].initialCommand).toBe("agy --conversation 'conv-agy-42'");
  });
});
