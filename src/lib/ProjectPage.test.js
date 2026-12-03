import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import ProjectPage from "./ProjectPage.svelte";
import { DEFAULT_TAB_ID } from "./stores/terminalsStore.svelte.js";

const sampleProject = {
  id: 1,
  name: "klingkrunk",
  path: "/Users/dev/Projects/klingkrunk",
  github_connector_id: null,
  slack_connector_id: null,
  created_at: "2026-11-28T10:00:00Z",
  updated_at: "2026-11-28T10:00:00Z",
};

afterEach(() => {
  cleanup();
});

describe("ProjectPage.svelte", () => {
  it("renders project name, directory path, current git branch, workflows, and terminal button in the header", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
      },
    });

    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("heading", { level: 1, name: "klingkrunk" }),
    ).toBeTruthy();
    expect(
      within(header).getByTestId("project-page-name").textContent?.trim(),
    ).toBe("klingkrunk");
    expect(
      within(header).getByTestId("project-page-path").textContent?.trim(),
    ).toBe("/Users/dev/Projects/klingkrunk");
    expect(
      within(header).getByTestId("project-page-branch").textContent?.trim(),
    ).toBe("main");
    expect(
      within(header).getByRole("button", { name: "Open Workflows" }),
    ).toBeTruthy();
    expect(
      within(header).getByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    ).toBeTruthy();
    expect(screen.getByTestId("project-overview-panel")).toBeTruthy();
  });

  it("renders detached HEAD state in the header without errors", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: null, is_detached: true },
      },
    });

    const header = screen.getByRole("banner");
    const branchEl = within(header).getByTestId("project-page-branch");
    expect(branchEl.textContent).toContain("HEAD");
    expect(branchEl.textContent).toContain("(detached)");
    expect(branchEl.getAttribute("title")).toBe("Detached HEAD at HEAD");
  });

  it("renders non-git directory state in the header without errors", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: false, branch: null, is_detached: false },
      },
    });

    const header = screen.getByRole("banner");
    const branchEl = within(header).getByTestId("project-page-branch");
    expect(branchEl.textContent?.trim()).toBe("Not a git repository");
  });

  it("renders unavailable state in the header when gitInfo is null", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: null,
      },
    });

    const header = screen.getByRole("banner");
    expect(
      within(header).getByTestId("project-page-branch").textContent?.trim(),
    ).toBe("Unavailable");
  });

  it("hides terminal triggers when project has no directory path", () => {
    render(ProjectPage, {
      props: {
        project: { ...sampleProject, path: "" },
        gitInfo: null,
      },
    });

    expect(
      screen.queryByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "New terminal tab" }),
    ).toBeNull();
  });

  it("invokes header and tab bar callbacks and hides overview panel when a terminal tab is active", async () => {
    const onBack = vi.fn();
    const onOpenWorkflows = vi.fn();
    const onOpenFolder = vi.fn();
    const onOpenTerminal = vi.fn();
    const onSelectTab = vi.fn();
    const onCloseTab = vi.fn();
    const onNewTerminal = vi.fn();

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        tabs: [{ id: "pt-1", title: "zsh" }],
        activeTabId: "pt-1",
        onBack,
        onOpenWorkflows,
        onOpenFolder,
        onOpenTerminal,
        onSelectTab,
        onCloseTab,
        onNewTerminal,
      },
    });

    expect(screen.queryByTestId("project-overview-panel")).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(onBack).toHaveBeenCalledTimes(1);

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Workflows" }),
    );
    expect(onOpenWorkflows).toHaveBeenCalledWith(sampleProject);

    await fireEvent.click(screen.getByTestId("project-page-path"));
    expect(onOpenFolder).toHaveBeenCalledWith("/Users/dev/Projects/klingkrunk");

    await fireEvent.click(
      screen.getByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    );
    expect(onOpenTerminal).toHaveBeenCalledTimes(1);

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Overview" }),
    );
    expect(onSelectTab).toHaveBeenCalledWith(DEFAULT_TAB_ID);

    await fireEvent.click(
      within(tablist).getByRole("button", { name: "Close zsh tab" }),
    );
    expect(onCloseTab).toHaveBeenCalledWith("pt-1");

    await fireEvent.click(
      within(tablist).getByRole("button", { name: "New terminal tab" }),
    );
    expect(onNewTerminal).toHaveBeenCalledTimes(1);
  });
});
