import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import Sidebar, {
  type SidebarOrchestratorItem,
  type SidebarProjectItem,
  type SidebarTaskItem,
} from "./Sidebar.svelte";
import { APP_VIEW } from "$lib/shared/state/appViews.js";

function makeProject(
  id: number,
  overrides: Partial<SidebarProjectItem> = {},
): SidebarProjectItem {
  return {
    id,
    name: `project-${id}`,
    path: `/repos/project-${id}`,
    created_at: `2026-11-0${id}T10:00:00Z`,
    ...overrides,
  };
}

function makeTask(
  id: number,
  overrides: Partial<SidebarTaskItem> = {},
): SidebarTaskItem {
  return {
    id,
    project_id: 1,
    project_name: "project-1",
    issue_key: `SF-${id}`,
    issue_summary: `Task ${id}`,
    worktree_name: `feat-sf-${id}`,
    archived_at: null,
    created_at: "2026-11-28T10:00:00Z",
    updated_at: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

describe("Sidebar", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows simple empty text when no active tasks exist even if archived tasks are present", () => {
    const archivedTask = makeTask(1, { archived_at: "2026-11-28T12:00:00Z" });
    render(Sidebar, {
      props: {
        tasks: [archivedTask],
        projects: [],
      },
    });

    expect(screen.getByTestId("active-tasks-count").textContent?.trim()).toBe(
      "0",
    );
    expect(screen.getByText("No tasks are executed right now")).toBeTruthy();
    expect(screen.queryByText("No tasks yet")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archived/ })).toBeNull();
    expect(screen.queryByTestId("archived-task-item")).toBeNull();
  });

  it("renders only active tasks and hides Atlassian Issues and GitHub Issues links", () => {
    const active = makeTask(1, {
      issue_key: "SF-101",
      issue_summary: "Active",
    });
    const archived = makeTask(2, {
      issue_key: "SF-102",
      issue_summary: "Archived",
      archived_at: "2026-11-28T12:00:00Z",
    });

    render(Sidebar, {
      props: {
        tasks: [active, archived],
        selectedTaskId: 1,
        activeView: APP_VIEW.TASK,
      },
    });

    expect(screen.getByTestId("active-tasks-count").textContent?.trim()).toBe(
      "1",
    );
    expect(screen.getAllByTestId("task-item")).toHaveLength(1);
    expect(screen.getByText("SF-101")).toBeTruthy();
    expect(screen.queryByText("SF-102")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archived/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Atlassian Issues" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "GitHub Issues" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Issue Specs/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Personas/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
  });

  it("renders Personas between Issue Specs and Settings, highlights it when active, and fires onSelectPersonas", async () => {
    const onSelectPersonas = vi.fn();

    render(Sidebar, {
      props: {
        activeView: APP_VIEW.PERSONAS,
        personasCount: 3,
        onSelectPersonas,
      },
    });

    const buttons = screen.getAllByRole("button");
    const labels = buttons.map((b) => b.textContent?.trim() ?? "");
    const issueSpecsIdx = labels.findIndex((t) => t.startsWith("Issue Specs"));
    const personasIdx = labels.findIndex((t) => t.startsWith("Personas"));
    const settingsIdx = labels.findIndex((t) => t === "Settings");

    expect(issueSpecsIdx).toBeGreaterThanOrEqual(0);
    expect(personasIdx).toBe(issueSpecsIdx + 1);
    expect(settingsIdx).toBe(personasIdx + 1);

    const personasBtn = screen.getByRole("button", { name: /^Personas/ });
    expect(personasBtn.getAttribute("aria-current")).toBe("page");
    expect(personasBtn.className).toContain("bg-accent-subtle");
    expect(personasBtn.textContent).toContain("3");
    expect(
      screen
        .getByRole("button", { name: /^Issue Specs/ })
        .getAttribute("aria-current"),
    ).toBeNull();

    await fireEvent.click(personasBtn);
    expect(onSelectPersonas).toHaveBeenCalledTimes(1);
  });

  it("renders up to 5 recent projects sorted by latest workflow execution then created_at and wires actions", async () => {
    const projects = [1, 2, 3, 4, 5, 6].map((id) =>
      makeProject(id, {
        name: `repo-${id}`,
        created_at: `2026-11-${10 + id}T10:00:00Z`,
      }),
    );
    const tasks = [
      makeTask(10, {
        project_id: 2,
        project_name: "repo-2",
        created_at: "2026-11-25T10:00:00Z",
        latest_execution_at: "2026-11-26T10:00:00Z",
        archived_at: "2026-11-27T00:00:00Z",
      }),
      makeTask(11, {
        project_id: 1,
        project_name: "repo-1",
        created_at: "2026-11-24T10:00:00Z",
        latest_execution_at: "2026-11-24T12:00:00Z",
      }),
    ];

    const onSelectProject = vi.fn();
    const onSelectProjects = vi.fn();
    const onAddProject = vi.fn();

    render(Sidebar, {
      props: {
        tasks,
        projects,
        activeView: APP_VIEW.PROJECTS,
        selectedProjectId: 2,
        onSelectProject,
        onSelectProjects,
        onAddProject,
      },
    });

    expect(screen.getByTestId("projects-count").textContent?.trim()).toBe("6");

    const projectItems = screen.getAllByTestId("sidebar-project-item");
    expect(projectItems).toHaveLength(5);
    // Expected order: repo-2 (Nov 26 exec), repo-1 (Nov 24 exec), then repo-6, repo-5, repo-4 by created_at desc
    expect(projectItems.map((el) => el.textContent?.trim())).toEqual([
      "repo-2",
      "repo-1",
      "repo-6",
      "repo-5",
      "repo-4",
    ]);
    expect(projectItems[0].getAttribute("aria-current")).toBe("page");
    expect(
      screen.getByTestId("projects-see-all").getAttribute("aria-current"),
    ).toBeNull();

    await fireEvent.click(projectItems[1]);
    expect(onSelectProject).toHaveBeenCalledWith(1);

    await fireEvent.click(screen.getByTestId("projects-see-all"));
    expect(onSelectProjects).toHaveBeenCalledTimes(1);

    await fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    expect(onAddProject).toHaveBeenCalledTimes(1);
  });

  it("marks See all as current page when ProjectsPanel is active", () => {
    render(Sidebar, {
      props: {
        projects: [makeProject(1, { name: "alpha" })],
        activeView: APP_VIEW.PROJECTS,
        selectedProjectId: null,
      },
    });

    expect(
      screen.getByTestId("projects-see-all").getAttribute("aria-current"),
    ).toBe("page");
    expect(
      screen.getByTestId("sidebar-project-item").getAttribute("aria-current"),
    ).toBeNull();
  });

  it("renders active Orchestrators above Projects and removes archived orchestrators", async () => {
    const onSelectOrchestrator = vi.fn();
    const activeOrch: SidebarOrchestratorItem = {
      id: 10,
      parent_issue_key: "SF-300",
      parent_issue_summary: "Parent Story",
      status: "running",
      archived_at: null,
    };
    const archivedOrch: SidebarOrchestratorItem = {
      id: 11,
      parent_issue_key: "SF-301",
      parent_issue_summary: "Archived Story",
      status: "archived",
      archived_at: "2026-12-17T10:00:00Z",
    };

    const { rerender } = render(Sidebar, {
      props: {
        orchestrators: [activeOrch, archivedOrch],
        projects: [makeProject(1, { name: "alpha" })],
        activeView: APP_VIEW.ORCHESTRATOR,
        selectedOrchestratorId: 10,
        onSelectOrchestrator,
      },
    });

    const orchSection = screen.getByTestId("sidebar-orchestrators-section");
    const projectsHeading = screen.getByRole("heading", { name: "Projects" });
    expect(
      Boolean(
        orchSection.compareDocumentPosition(projectsHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    expect(
      screen.getByTestId("active-orchestrators-count").textContent?.trim(),
    ).toBe("1");
    const items = screen.getAllByTestId("sidebar-orchestrator-item");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("aria-current")).toBe("page");
    expect(items[0].textContent).toContain("SF-300");

    await fireEvent.click(items[0]);
    expect(onSelectOrchestrator).toHaveBeenCalledWith(10);

    await rerender({
      orchestrators: [
        {
          ...activeOrch,
          status: "archived",
          archived_at: "2026-12-17T12:00:00Z",
        },
      ],
      projects: [makeProject(1, { name: "alpha" })],
      activeView: APP_VIEW.ORCHESTRATOR,
      selectedOrchestratorId: 10,
      onSelectOrchestrator,
    });

    expect(
      screen.getByTestId("active-orchestrators-count").textContent?.trim(),
    ).toBe("0");
    expect(screen.queryByTestId("sidebar-orchestrator-item")).toBeNull();
  });

  it("removes both archived orchestrator and its archived subtask workflows from the left panel", async () => {
    const activeOrch: SidebarOrchestratorItem = {
      id: 10,
      parent_issue_key: "SF-300",
      parent_issue_summary: "Parent Story",
      status: "running",
      archived_at: null,
    };
    const subTask1 = makeTask(101, {
      issue_key: "SF-301",
      issue_summary: "Subtask 1",
      archived_at: null,
    });
    const subTask2 = makeTask(102, {
      issue_key: "SF-302",
      issue_summary: "Subtask 2",
      archived_at: null,
    });
    const unrelatedTask = makeTask(103, {
      issue_key: "SF-999",
      issue_summary: "Unrelated active task",
      archived_at: null,
    });

    const { rerender } = render(Sidebar, {
      props: {
        tasks: [subTask1, subTask2, unrelatedTask],
        orchestrators: [activeOrch],
        projects: [makeProject(1, { name: "alpha" })],
        activeView: APP_VIEW.ORCHESTRATOR,
        selectedOrchestratorId: 10,
      },
    });

    expect(screen.getByTestId("active-tasks-count").textContent?.trim()).toBe(
      "3",
    );
    expect(
      screen.getByTestId("active-orchestrators-count").textContent?.trim(),
    ).toBe("1");

    await rerender({
      tasks: [
        { ...subTask1, archived_at: "2026-12-18T12:00:00Z" },
        { ...subTask2, archived_at: "2026-12-18T12:00:00Z" },
        unrelatedTask,
      ],
      orchestrators: [
        {
          ...activeOrch,
          status: "archived",
          archived_at: "2026-12-18T12:00:00Z",
        },
      ],
      projects: [makeProject(1, { name: "alpha" })],
      activeView: APP_VIEW.ORCHESTRATOR,
      selectedOrchestratorId: 10,
    });

    expect(screen.getByTestId("active-tasks-count").textContent?.trim()).toBe(
      "1",
    );
    expect(screen.getAllByTestId("task-item")).toHaveLength(1);
    expect(screen.getByText("SF-999")).toBeTruthy();
    expect(screen.queryByText("SF-301")).toBeNull();
    expect(screen.queryByText("SF-302")).toBeNull();
    expect(
      screen.getByTestId("active-orchestrators-count").textContent?.trim(),
    ).toBe("0");
    expect(screen.queryByTestId("sidebar-orchestrator-item")).toBeNull();
  });

  it("renders merge-ready icon with text-status-success to the right of issue_key and shows floating tooltip on hover", async () => {
    const readyTask = makeTask(1, {
      issue_key: "SF-401",
      issue_summary: "Ready PR task",
    });
    const unreadyTask = makeTask(2, {
      issue_key: "SF-402",
      issue_summary: "Blocked PR task",
    });

    const { rerender } = render(Sidebar, {
      props: {
        tasks: [readyTask, unreadyTask],
        mergeReadyTaskIds: new Set([1]),
      },
    });

    const taskItems = screen.getAllByTestId("task-item");
    expect(taskItems).toHaveLength(2);

    const readyItem = taskItems[0];
    const unreadyItem = taskItems[1];

    const readyIconWrapper = readyItem.querySelector(
      "[data-testid='task-merge-ready-icon']",
    );
    expect(readyIconWrapper).toBeTruthy();
    expect(
      unreadyItem.querySelector("[data-testid='task-merge-ready-icon']"),
    ).toBeNull();

    // Icon appears to the right of task.issue_key and keeps truncation intact
    const issueKeyEl = within(readyItem as HTMLElement).getByText("SF-401");
    expect(issueKeyEl.className).toContain("truncate");
    expect(
      Boolean(
        issueKeyEl.compareDocumentPosition(readyIconWrapper!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    const svg = readyIconWrapper!.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg!.getAttribute("class")).toContain("text-status-success");

    // Hover opens the floating tooltip with exact text
    const tooltipWrapper = readyIconWrapper!.parentElement!;
    expect(screen.queryByTestId("task-merge-ready-tooltip")).toBeNull();
    await fireEvent.mouseEnter(tooltipWrapper);
    const tooltip = screen.getByTestId("task-merge-ready-tooltip");
    expect(tooltip.getAttribute("role")).toBe("tooltip");
    expect(tooltip.hasAttribute("data-floating-tooltip")).toBe(true);
    expect(tooltip.textContent?.trim()).toBe(
      "Pull request ready for the merge",
    );

    await fireEvent.mouseLeave(tooltipWrapper);
    expect(screen.queryByTestId("task-merge-ready-tooltip")).toBeNull();

    // Reactive update hides icon from task 1 and shows it on task 2
    await rerender({
      tasks: [readyTask, unreadyTask],
      mergeReadyTaskIds: new Set([2]),
    });
    expect(
      readyItem.querySelector("[data-testid='task-merge-ready-icon']"),
    ).toBeNull();
    expect(
      unreadyItem.querySelector("[data-testid='task-merge-ready-icon']"),
    ).toBeTruthy();
  });
});
