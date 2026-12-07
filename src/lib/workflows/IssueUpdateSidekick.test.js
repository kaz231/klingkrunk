import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";

const apiMocks = vi.hoisted(() => ({
  listProjectIssueStatuses: vi.fn(),
}));

vi.mock("../api/index.js", () => ({
  listProjectIssueStatuses: apiMocks.listProjectIssueStatuses,
}));

import IssueUpdateSidekick from "./IssueUpdateSidekick.svelte";
import { GITHUB_NATIVE_ISSUE_STATUSES } from "./stepSchema.js";

const githubProject = {
  id: 1,
  name: "Repo",
  issue_source: "github",
};

const jiraProject = {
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
  it("renders all six GitHub statuses with display labels and emits updates", async () => {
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

    const select = screen.getByLabelText("Target Status");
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
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
      { value: "reopened", label: "Reopened" },
      { value: "completed", label: "Completed" },
      { value: "not_planned", label: "Not planned" },
      { value: "duplicate", label: "Duplicate" },
    ]);

    await fireEvent.change(select, { target: { value: "not_planned" } });
    expect(onUpdate).toHaveBeenCalledWith({ status: "not_planned" });
  });

  it("keeps existing open/closed and uppercase GitHub statuses selected without duplicates", async () => {
    const { rerender } = render(IssueUpdateSidekick, {
      props: {
        localKey: 2,
        issueUpdate: {
          status: "closed",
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

    let select = screen.getByLabelText("Target Status");
    expect(select.value).toBe("closed");
    expect(select.querySelectorAll("option")).toHaveLength(7);

    await rerender({
      localKey: 2,
      issueUpdate: {
        status: "REOPENED",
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

    select = screen.getByLabelText("Target Status");
    expect(select.value).toBe("reopened");
    expect(select.querySelectorAll("option")).toHaveLength(7);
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
    const select = screen.getByLabelText("Target Status");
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
});
