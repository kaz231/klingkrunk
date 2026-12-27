import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import ProjectsPanel from "./ProjectsPanel.svelte";
import type { Project } from "../types.js";

const sampleProjects: Project[] = [
  {
    id: 1,
    name: "klingkrunk",
    path: "/Users/dev/Projects/klingkrunk",
    github_connector_id: "gh-1",
    slack_connector_id: "slack-1",
    created_at: "2026-11-28T09:00:00Z",
    updated_at: "2026-11-28T10:00:00Z",
  },
  {
    id: 2,
    name: "go-service",
    path: "/Users/dev/Projects/go-service",
    github_connector_id: null,
    slack_connector_id: null,
    created_at: "2026-11-27T09:00:00Z",
    updated_at: "2026-11-27T10:00:00Z",
  },
];

afterEach(() => {
  cleanup();
});

describe("ProjectsPanel.svelte", () => {
  it("renders project cards in a responsive multi-column grid with metadata and without card actions or connector selects", () => {
    render(ProjectsPanel, {
      props: {
        projects: sampleProjects,
        gitInfoByProject: {
          1: { is_repo: true, branch: "main", is_detached: false },
          2: { is_repo: false, branch: null, is_detached: false },
        },
        techInfoByProject: {
          1: {
            javascript: {
              detected: true,
              primary_package_manager: "pnpm",
              packages: [],
              install_targets: [],
            },
            go: { detected: false, makefiles: [] },
          },
          2: {
            javascript: {
              detected: false,
              primary_package_manager: "",
              packages: [],
              install_targets: [],
            },
            go: { detected: true, makefiles: [] },
          },
        },
        now: Date.parse("2026-11-28T10:00:00Z"),
      },
    });

    const grid = screen.getByTestId("projects-grid");
    expect(grid.className).toContain("grid");
    expect(grid.className).toContain("grid-cols-1");
    expect(grid.className).toContain("md:grid-cols-2");
    expect(grid.className).toContain("xl:grid-cols-3");

    const cards = within(grid).getAllByTestId("project-card");
    expect(cards).toHaveLength(2);

    const firstCard = cards[0];
    expect(
      within(firstCard).getByRole("heading", { level: 2, name: "klingkrunk" }),
    ).toBeTruthy();
    expect(within(firstCard).getByText("main")).toBeTruthy();
    expect(within(firstCard).getByText("pnpm")).toBeTruthy();
    expect(within(firstCard).getByAltText("JavaScript")).toBeTruthy();
    expect(
      within(firstCard).getByRole("button", {
        name: "/Users/dev/Projects/klingkrunk",
      }),
    ).toBeTruthy();
    expect(within(firstCard).getByText(/Added/)).toBeTruthy();

    const secondCard = cards[1];
    expect(
      within(secondCard).getByRole("heading", { level: 2, name: "go-service" }),
    ).toBeTruthy();
    expect(within(secondCard).getByText("Not a git repo")).toBeTruthy();
    expect(within(secondCard).getByText("go")).toBeTruthy();
    expect(within(secondCard).getByAltText("Go")).toBeTruthy();

    // Removed controls must not render on cards
    expect(screen.queryByRole("button", { name: /^Open$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Open project/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Workflows/i })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Remove project/i }),
    ).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("opens ProjectPage when activating a project card button and keeps folder path button independent", async () => {
    const onOpenProject = vi.fn();
    const onOpenFolder = vi.fn();

    render(ProjectsPanel, {
      props: {
        projects: [sampleProjects[0]],
        gitInfoByProject: {
          1: { is_repo: true, branch: "main", is_detached: false },
        },
        onOpenProject,
        onOpenFolder,
      },
    });

    const card = screen.getByTestId("project-card");
    const pathBtn = within(card).getByRole("button", {
      name: "/Users/dev/Projects/klingkrunk",
    });
    await fireEvent.click(pathBtn);
    expect(onOpenFolder).toHaveBeenCalledTimes(1);
    expect(onOpenFolder).toHaveBeenCalledWith("/Users/dev/Projects/klingkrunk");
    expect(onOpenProject).not.toHaveBeenCalled();

    const triggerBtn = within(card).getByRole("button", {
      name: "klingkrunk",
    });
    await fireEvent.click(triggerBtn);
    expect(onOpenProject).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenCalledWith(sampleProjects[0]);
  });

  it("renders loading, empty, and error states", async () => {
    const onAddProject = vi.fn();
    const { rerender } = render(ProjectsPanel, {
      props: {
        loading: true,
        projects: [],
      },
    });
    expect(screen.getByText("Loading projects...")).toBeTruthy();

    await rerender({
      loading: false,
      projects: [],
      errorMsg: "Failed to add project",
      onAddProject,
    });
    expect(screen.getByRole("alert").textContent).toContain(
      "Failed to add project",
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "No projects added yet" }),
    ).toBeTruthy();

    await fireEvent.click(
      screen.getAllByRole("button", { name: /Add Project/ })[0],
    );
    expect(onAddProject).toHaveBeenCalledTimes(1);
  });
});
