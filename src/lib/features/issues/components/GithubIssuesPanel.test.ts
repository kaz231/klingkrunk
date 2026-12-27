import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import type { GithubAccountStatus } from "$lib/features/connectors";

const apiMocks = vi.hoisted(() => ({
  listProjectGithubRepos: vi.fn(),
  searchGithubIssues: vi.fn(),
  getGithubIssue: vi.fn(),
}));

vi.mock("$lib/features/projects", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/projects")>();
  return {
    ...actual,
    listProjectGithubRepos: apiMocks.listProjectGithubRepos,
  };
});

vi.mock("$lib/features/connectors", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/connectors")>();
  return {
    ...actual,
    searchGithubIssues: apiMocks.searchGithubIssues,
    getGithubIssue: apiMocks.getGithubIssue,
  };
});

import GithubIssuesPanel from "./GithubIssuesPanel.svelte";

function createDeferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushUi(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await tick();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.listProjectGithubRepos.mockResolvedValue([]);
  apiMocks.searchGithubIssues.mockResolvedValue([]);
  apiMocks.getGithubIssue.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const connectedAccounts = [
  { id: "gh-1", status: "connected", account_name: "octocat" },
] as unknown as GithubAccountStatus[];

const repoA = {
  full_name: "org/repo-a",
  owner: "org",
  repo: "repo-a",
  project_id: 1,
  project_name: "Repo A",
  github_connector_id: "gh-1",
};

const repoB = {
  full_name: "org/repo-b",
  owner: "org",
  repo: "repo-b",
  project_id: 2,
  project_name: "Repo B",
  github_connector_id: "gh-1",
};

describe("GithubIssuesPanel", () => {
  it("guards concurrent openIssue calls so latest selection wins", async () => {
    apiMocks.listProjectGithubRepos.mockResolvedValue([repoA]);
    apiMocks.searchGithubIssues.mockResolvedValue([
      { key: "#1", number: 1, summary: "First issue", status: "open" },
      { key: "#2", number: 2, summary: "Second issue", status: "open" },
    ]);

    const slowDetail1 = createDeferred();
    const fastDetail2 = createDeferred();
    apiMocks.getGithubIssue
      .mockReturnValueOnce(slowDetail1.promise)
      .mockReturnValueOnce(fastDetail2.promise);

    render(GithubIssuesPanel, {
      props: {
        githubAccounts: connectedAccounts,
        projects: [{ id: 1 }],
      },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /#1/ }));
    await fireEvent.click(screen.getByRole("button", { name: /#2/ }));
    await flushUi();

    fastDetail2.resolve({
      key: "#2",
      repo: "org/repo-a",
      status: "open",
      summary: "Detail Two",
      description: "Winner",
    });
    await flushUi();
    expect(screen.getByText("Detail Two")).toBeTruthy();

    slowDetail1.resolve({
      key: "#1",
      repo: "org/repo-a",
      status: "open",
      summary: "Detail One",
      description: "Stale",
    });
    await flushUi();

    expect(screen.getByText("Detail Two")).toBeTruthy();
    expect(screen.queryByText("Detail One")).toBeNull();
  });

  it("guards concurrent loadProjectRepos calls so newer project list wins", async () => {
    const firstRepos = createDeferred();
    const secondRepos = createDeferred();
    apiMocks.listProjectGithubRepos
      .mockReturnValueOnce(firstRepos.promise)
      .mockReturnValueOnce(secondRepos.promise);

    const { rerender } = render(GithubIssuesPanel, {
      props: {
        githubAccounts: connectedAccounts,
        projects: [{ id: 1 }],
      },
    });
    await flushUi();

    await rerender({
      githubAccounts: connectedAccounts,
      projects: [{ id: 1 }, { id: 2 }],
    });
    await flushUi();

    secondRepos.resolve([repoB]);
    await flushUi();
    expect(screen.getByText("org/repo-b (Repo B)")).toBeTruthy();

    firstRepos.resolve([repoA]);
    await flushUi();
    expect(screen.getByText("org/repo-b (Repo B)")).toBeTruthy();
    expect(screen.queryByText("org/repo-a (Repo A)")).toBeNull();
  });

  it("clears stale issues/detail/errors and ignores late responses on repo switch and project removal", async () => {
    apiMocks.listProjectGithubRepos.mockResolvedValue([repoA, repoB]);
    apiMocks.searchGithubIssues.mockResolvedValueOnce([
      { key: "#10", number: 10, summary: "Repo A Issue", status: "open" },
    ]);
    apiMocks.getGithubIssue.mockRejectedValueOnce(
      new Error("Repo A detail failure"),
    );

    const { rerender } = render(GithubIssuesPanel, {
      props: {
        githubAccounts: connectedAccounts,
        projects: [{ id: 1 }, { id: 2 }],
      },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();
    expect(screen.getByText("Repo A Issue")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /#10/ }));
    await flushUi();
    expect(screen.getByText(/Repo A detail failure/)).toBeTruthy();

    // Start a slow search on Repo A, then switch to Repo B
    const slowSearchA = createDeferred();
    apiMocks.searchGithubIssues.mockReturnValueOnce(slowSearchA.promise);
    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();

    const searchBtn = screen.getByRole("button", { name: "Searching..." });
    expect(searchBtn.hasAttribute("disabled")).toBe(true);

    const repoSelect = screen.getByLabelText("Select repository");
    await fireEvent.change(repoSelect, { target: { value: "org/repo-b" } });
    await flushUi();

    // Stale error, issue list, and loading state must be cleared immediately
    expect(screen.queryByText(/Repo A detail failure/)).toBeNull();
    expect(screen.queryByText("Repo A Issue")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Search" }).hasAttribute("disabled"),
    ).toBe(false);

    // Late rejection from Repo A search must not appear on Repo B
    slowSearchA.reject(new Error("Repo A network timeout"));
    await flushUi();
    expect(screen.queryByText(/Repo A network timeout/)).toBeNull();

    // Search on Repo B and trigger detail error, then remove Project B via projects update
    apiMocks.searchGithubIssues.mockResolvedValueOnce([
      { key: "#20", number: 20, summary: "Repo B Issue", status: "open" },
    ]);
    const slowDetailB = createDeferred();
    apiMocks.getGithubIssue.mockReturnValueOnce(slowDetailB.promise);

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();
    expect(screen.getByText("Repo B Issue")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /#20/ }));
    await flushUi();

    apiMocks.listProjectGithubRepos.mockResolvedValueOnce([repoA]);
    await rerender({
      githubAccounts: connectedAccounts,
      projects: [{ id: 1 }],
    });
    await flushUi();

    // Switched back to Repo A: Repo B issue & loading cleared, late Repo B error ignored
    expect(screen.queryByText("Repo B Issue")).toBeNull();
    slowDetailB.reject(new Error("Repo B late failure"));
    await flushUi();
    expect(screen.queryByText(/Repo B late failure/)).toBeNull();
  });

  it("resets selectedConnectorId when the selected account is disconnected or removed", async () => {
    const acc1 = {
      id: "gh-1",
      status: "connected",
      account_name: "octocat",
    } as unknown as GithubAccountStatus;
    const acc2 = {
      id: "gh-2",
      status: "connected",
      account_name: "hubot",
    } as unknown as GithubAccountStatus;
    apiMocks.listProjectGithubRepos.mockResolvedValue([
      { ...repoA, github_connector_id: "gh-2" },
    ]);
    apiMocks.searchGithubIssues.mockResolvedValue([]);

    const { rerender } = render(GithubIssuesPanel, {
      props: {
        githubAccounts: [acc1, acc2],
        projects: [{ id: 1 }],
      },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();
    expect(apiMocks.searchGithubIssues).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectorId: "gh-2" }),
    );

    // Disconnect/remove gh-2 -> selectedConnectorId falls back to remaining connected account gh-1
    await rerender({
      githubAccounts: [acc1],
      projects: [{ id: 1 }],
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();
    expect(apiMocks.searchGithubIssues).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectorId: "gh-1" }),
    );
  });
});
