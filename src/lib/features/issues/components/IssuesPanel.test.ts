import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import type { ConnectorStatus } from "$lib/features/connectors";

const apiMocks = vi.hoisted(() => ({
  searchAtlassianIssues: vi.fn(),
  getAtlassianIssue: vi.fn(),
}));

vi.mock("$lib/features/connectors", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/connectors")>();
  return {
    ...actual,
    searchAtlassianIssues: apiMocks.searchAtlassianIssues,
    getAtlassianIssue: apiMocks.getAtlassianIssue,
  };
});

import IssuesPanel from "./IssuesPanel.svelte";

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
  apiMocks.searchAtlassianIssues.mockResolvedValue([]);
  apiMocks.getAtlassianIssue.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const connectedStatus = {
  status: "connected",
  account_email: "ada@example.com",
} as unknown as ConnectorStatus;

describe("IssuesPanel", () => {
  it("renders disconnected CTA and triggers onOpenSettings", async () => {
    const onOpenSettings = vi.fn();
    render(IssuesPanel, {
      props: {
        connectorStatus: {
          status: "disconnected",
        } as unknown as ConnectorStatus,
        onOpenSettings,
      },
    });

    expect(screen.getByText("Atlassian MCP v2 not connected")).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Atlassian" }),
    );
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("guards out-of-order getAtlassianIssue responses so latest selection wins", async () => {
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "PROJ-1", summary: "First issue", status: "To Do" },
      { key: "PROJ-2", summary: "Second issue", status: "In Progress" },
    ]);

    const slowDetail1 = createDeferred();
    const fastDetail2 = createDeferred();
    apiMocks.getAtlassianIssue
      .mockReturnValueOnce(slowDetail1.promise)
      .mockReturnValueOnce(fastDetail2.promise);

    render(IssuesPanel, {
      props: {
        connectorStatus: connectedStatus,
        onOpenSettings: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /PROJ-1/ }));
    await fireEvent.click(screen.getByRole("button", { name: /PROJ-2/ }));
    await flushUi();

    fastDetail2.resolve({
      key: "PROJ-2",
      status: "In Progress",
      summary: "Detail Two",
      description: "Winner body",
      url: "https://acme.atlassian.net/browse/PROJ-2",
    });
    await flushUi();

    expect(screen.getByText("Detail Two")).toBeTruthy();
    expect(screen.queryByText(/Loading PROJ-2/)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Open in Jira" }).getAttribute("href"),
    ).toBe("https://acme.atlassian.net/browse/PROJ-2");

    // Late resolution and late rejection from PROJ-1 must be ignored
    slowDetail1.resolve({
      key: "PROJ-1",
      status: "To Do",
      summary: "Detail One",
      description: "Stale body",
      url: "https://acme.atlassian.net/browse/PROJ-1",
    });
    await flushUi();

    expect(screen.getByText("Detail Two")).toBeTruthy();
    expect(screen.queryByText("Detail One")).toBeNull();
    expect(screen.queryByText("Stale body")).toBeNull();
  });

  it("guards out-of-order searchAtlassianIssues responses and sanitizes unsafe issue URLs", async () => {
    const slowSearch1 = createDeferred();
    const fastSearch2 = createDeferred();
    apiMocks.searchAtlassianIssues
      .mockReturnValueOnce(slowSearch1.promise)
      .mockReturnValueOnce(fastSearch2.promise);

    render(IssuesPanel, {
      props: {
        connectorStatus: connectedStatus,
        onOpenSettings: vi.fn(),
      },
    });

    const input = screen.getByPlaceholderText(/Search issues by text/);
    await fireEvent.input(input, { target: { value: "first" } });
    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();
    expect(
      screen
        .getByRole("button", { name: "Searching..." })
        .hasAttribute("disabled"),
    ).toBe(true);

    // Quick filter triggers a second search while first is still pending
    await fireEvent.click(screen.getByRole("button", { name: "My Open" }));
    await flushUi();

    fastSearch2.resolve([
      { key: "PROJ-20", summary: "Fresh Result", status: "To Do" },
    ]);
    await flushUi();

    expect(screen.getByText("Fresh Result")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Search" }).hasAttribute("disabled"),
    ).toBe(false);

    // Stale search 1 resolving or rejecting must not overwrite Fresh Result or show error
    slowSearch1.reject(new Error("Stale search timeout"));
    await flushUi();

    expect(screen.getByText("Fresh Result")).toBeTruthy();
    expect(screen.queryByText(/Stale search timeout/)).toBeNull();

    // Unsafe javascript: URL on issue detail must not render an anchor tag
    apiMocks.getAtlassianIssue.mockResolvedValueOnce({
      key: "PROJ-20",
      status: "To Do",
      summary: "Fresh Result",
      url: "javascript:alert(1)",
    });
    await fireEvent.click(screen.getByRole("button", { name: /PROJ-20/ }));
    await flushUi();
    expect(screen.queryByRole("link", { name: "Open in Jira" })).toBeNull();
  });

  it("ignores late search and detail settlements after unmount", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const searchDef = createDeferred();
    const detailDef = createDeferred();
    apiMocks.searchAtlassianIssues.mockResolvedValueOnce([
      { key: "PROJ-1", summary: "Issue 1", status: "To Do" },
    ]);

    const { unmount } = render(IssuesPanel, {
      props: {
        connectorStatus: connectedStatus,
        onOpenSettings: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();

    apiMocks.searchAtlassianIssues.mockReturnValueOnce(searchDef.promise);
    apiMocks.getAtlassianIssue.mockReturnValueOnce(detailDef.promise);

    await fireEvent.click(screen.getByRole("button", { name: /PROJ-1/ }));
    await fireEvent.click(screen.getByRole("button", { name: "My Open" }));

    unmount();

    searchDef.reject(new Error("late search err"));
    detailDef.resolve({ key: "PROJ-1", summary: "Late detail" });
    await flushUi();

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("logs generic error messages with structured context when issue search or detail fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    apiMocks.searchAtlassianIssues.mockRejectedValueOnce(
      new Error("Jira search timeout"),
    );

    render(IssuesPanel, {
      props: {
        connectorStatus: connectedStatus,
        onOpenSettings: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();

    expect(errorSpy).toHaveBeenCalledWith(
      "Issue list could not be loaded due to error",
      expect.objectContaining({
        request: { query: "", max_results: 25 },
        origin_error: "Jira search timeout",
        stack_trace: expect.any(String),
      }),
    );

    apiMocks.searchAtlassianIssues.mockResolvedValueOnce([
      { key: "PROJ-9", summary: "Broken issue", status: "To Do" },
    ]);
    apiMocks.getAtlassianIssue.mockRejectedValueOnce(
      new Error("Jira issue detail failed"),
    );

    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await flushUi();
    await fireEvent.click(screen.getByRole("button", { name: /PROJ-9/ }));
    await flushUi();

    expect(errorSpy).toHaveBeenCalledWith(
      "Issue detail could not be loaded due to error",
      expect.objectContaining({
        request: { issue_key: "PROJ-9" },
        origin_error: "Jira issue detail failed",
        stack_trace: expect.any(String),
      }),
    );
  });
});
