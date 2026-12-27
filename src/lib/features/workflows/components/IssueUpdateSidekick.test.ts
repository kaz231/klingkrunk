import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";

const apiMocks = vi.hoisted(() => ({
  listProjectIssueStatuses: vi.fn(),
}));

vi.mock("$lib/features/projects", () => ({
  listProjectIssueStatuses: apiMocks.listProjectIssueStatuses,
}));

import {
  GITHUB_NATIVE_ISSUE_STATUSES,
  makeIssueUpdateStep,
} from "../stepSchema.js";
import type { WorkflowProjectLike } from "../types.js";
import IssueUpdateSidekick from "./IssueUpdateSidekick.svelte";
import IssueUpdateStepFields from "./IssueUpdateStepFields.svelte";

const githubProject: WorkflowProjectLike = {
  id: 1,
  name: "Repo",
  issue_source: "github",
};

const jiraProject: WorkflowProjectLike = {
  id: 2,
  name: "Jira Repo",
  issue_source: "jira",
};

async function flushUi() {
  await Promise.resolve();
  await Promise.resolve();
  await tick();
}

beforeEach(() => {
  apiMocks.listProjectIssueStatuses.mockResolvedValue([
    "To Do",
    "In Progress",
    "Done",
  ]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("IssueUpdateSidekick", () => {
  it("renders all five GitHub statuses with display labels and emits updates", async () => {
    const onUpdate = vi.fn();

    render(IssueUpdateSidekick, {
      props: {
        localKey: 1,
        issueUpdate: {
          status: "",
          assignToMe: false,
          skipIfFailed: false,
          statusCondition: "",
        },
        project: githubProject,
        onAttach: vi.fn(),
        onUpdate,
        onRemove: vi.fn(),
      },
    });
    await flushUi();

    expect(apiMocks.listProjectIssueStatuses).not.toHaveBeenCalled();

    const select = screen.getByLabelText("Target Status") as HTMLSelectElement;
    const options = Array.from(select.querySelectorAll("option")).map(
      (opt) => ({
        value: opt.value,
        label: opt.textContent,
      }),
    );

    expect(options).toEqual([
      { value: "", label: "Select status..." },
      ...GITHUB_NATIVE_ISSUE_STATUSES,
    ]);
    expect(options.slice(1)).toEqual([
      { value: "Backlog", label: "Backlog" },
      { value: "Todo", label: "Todo" },
      { value: "In progress", label: "In progress" },
      { value: "In review", label: "In review" },
      { value: "Done", label: "Done" },
    ]);

    await fireEvent.change(select, { target: { value: "In review" } });
    expect(onUpdate).toHaveBeenCalledWith({ status: "In review" });
  });

  it("keeps existing and differently-cased GitHub statuses selected without duplicates", async () => {
    const { rerender } = render(IssueUpdateSidekick, {
      props: {
        localKey: 2,
        issueUpdate: {
          status: "Done",
          assignToMe: false,
          skipIfFailed: false,
          statusCondition: "",
        },
        project: githubProject,
        onAttach: vi.fn(),
        onUpdate: vi.fn(),
        onRemove: vi.fn(),
      },
    });
    await flushUi();

    let select = screen.getByLabelText("Target Status") as HTMLSelectElement;
    expect(select.value).toBe("Done");
    expect(select.querySelectorAll("option")).toHaveLength(6);

    await rerender({
      localKey: 2,
      issueUpdate: {
        status: "IN PROGRESS",
        assignToMe: false,
        skipIfFailed: false,
        statusCondition: "",
      },
      project: githubProject,
      onAttach: vi.fn(),
      onUpdate: vi.fn(),
      onRemove: vi.fn(),
    });
    await flushUi();

    select = screen.getByLabelText("Target Status") as HTMLSelectElement;
    expect(select.value).toBe("In progress");
    expect(select.querySelectorAll("option")).toHaveLength(6);
  });

  it("loads Jira statuses for Jira projects", async () => {
    render(IssueUpdateSidekick, {
      props: {
        localKey: 3,
        issueUpdate: {
          status: "In Progress",
          assignToMe: false,
          skipIfFailed: false,
          statusCondition: "",
        },
        project: jiraProject,
        onAttach: vi.fn(),
        onUpdate: vi.fn(),
        onRemove: vi.fn(),
      },
    });
    await flushUi();

    expect(apiMocks.listProjectIssueStatuses).toHaveBeenCalledWith(2);
    const select = screen.getByLabelText("Target Status") as HTMLSelectElement;
    const options = Array.from(select.querySelectorAll("option")).map(
      (opt) => ({
        value: opt.value,
        label: opt.textContent,
      }),
    );
    expect(options).toEqual([
      { value: "", label: "Select status..." },
      { value: "To Do", label: "To Do" },
      { value: "In Progress", label: "In Progress" },
      { value: "Done", label: "Done" },
    ]);
    expect(select.value).toBe("In Progress");
  });

  it("renders standalone IssueUpdateStepFields with label, GitHub statuses, and previous-step condition", async () => {
    const onUpdate = vi.fn();
    const step = makeIssueUpdateStep(
      "Move issue",
      {
        status: "In review",
        assign_to_me: false,
        skip_if_failed: true,
        status_condition: "completed",
      },
      { localKey: 9 },
    );

    render(IssueUpdateStepFields, {
      props: {
        step,
        project: githubProject,
        onUpdate,
      },
    });
    await flushUi();

    const labelInput = screen.getByLabelText(/Label/);
    await fireEvent.input(labelInput, { target: { value: "Update status" } });
    expect(onUpdate).toHaveBeenCalledWith({ label: "Update status" });

    const statusSelect = screen.getByLabelText(
      "Target Status",
    ) as HTMLSelectElement;
    expect(statusSelect.value).toBe("In review");
    await fireEvent.change(statusSelect, { target: { value: "Done" } });
    expect(onUpdate).toHaveBeenCalledWith({ status: "Done" });

    const condSelect = screen.getByLabelText(
      "Previous Step Status Condition",
    ) as HTMLSelectElement;
    expect(condSelect.value).toBe("completed");
  });
});
