import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import type {
  ConnectorStatus,
  GithubCredentialsExpiredEvent,
} from "../types.js";

const connectorsApiMock = vi.hoisted(() => ({
  getAtlassianConnectorStatus: vi.fn(),
  listGithubAccounts: vi.fn(),
  listSlackAccounts: vi.fn(),
}));

const eventsApiMock = vi.hoisted(() => {
  let githubExpiredHandler:
    ((payload: GithubCredentialsExpiredEvent) => void) | null = null;
  const unsubGithubFn = vi.fn();
  return {
    unsubGithubFn,
    onGithubCredentialsExpired: vi.fn(
      (handler: (payload: GithubCredentialsExpiredEvent) => void) => {
        githubExpiredHandler = handler;
        return unsubGithubFn;
      },
    ),
    emitGithubCredentialsExpired(payload: GithubCredentialsExpiredEvent) {
      githubExpiredHandler?.(payload);
    },
    reset() {
      githubExpiredHandler = null;
      unsubGithubFn.mockClear();
    },
  };
});

vi.mock("../api.js", () => ({
  ...connectorsApiMock,
}));
vi.mock("../subscriptions.js", () => ({
  onGithubCredentialsExpired: eventsApiMock.onGithubCredentialsExpired,
}));

import { createConnectorsStore } from "./connectorsStore.svelte.js";

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("connectorsStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventsApiMock.reset();
    connectorsApiMock.getAtlassianConnectorStatus.mockResolvedValue({
      status: "disconnected",
    });
    connectorsApiMock.listGithubAccounts.mockResolvedValue([]);
    connectorsApiMock.listSlackAccounts.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("derives atlassianConnected and githubConnected reactively and cleans up on dispose", async () => {
    connectorsApiMock.getAtlassianConnectorStatus.mockResolvedValueOnce({
      status: "connected",
    });
    connectorsApiMock.listGithubAccounts.mockResolvedValueOnce([
      { id: "gh-1", status: "disconnected" },
      { id: "gh-2", status: "connected" },
    ]);
    connectorsApiMock.listSlackAccounts.mockResolvedValueOnce([{ id: "sl-1" }]);

    const store = createConnectorsStore();
    expect(store.atlassianConnected).toBe(false);
    expect(store.githubConnected).toBe(false);

    const dispose = store.init();
    // Repeated init() is idempotent
    expect(store.init()).toBe(dispose);
    expect(eventsApiMock.onGithubCredentialsExpired).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => {
      expect(store.atlassianConnected).toBe(true);
      expect(store.githubConnected).toBe(true);
      expect(store.slackAccounts).toEqual([{ id: "sl-1" }]);
    });

    store.setConnectorStatus({
      status: "disconnected",
    } as unknown as ConnectorStatus);
    flushSync();
    expect(store.atlassianConnected).toBe(false);

    dispose();
    expect(eventsApiMock.unsubGithubFn).toHaveBeenCalledTimes(1);
  });

  it("reloads accounts and refreshes projects in parallel on account change", async () => {
    const onProjectsRefresh = vi.fn().mockResolvedValue(undefined);
    connectorsApiMock.listGithubAccounts.mockResolvedValue([
      { id: "gh-1", status: "connected" },
    ]);
    connectorsApiMock.listSlackAccounts.mockResolvedValue([
      { id: "sl-1", status: "connected" },
    ]);

    const store = createConnectorsStore({ onProjectsRefresh });
    await store.handleGithubAccountsChanged();
    await store.handleSlackAccountsChanged();

    expect(connectorsApiMock.listGithubAccounts).toHaveBeenCalledTimes(1);
    expect(connectorsApiMock.listSlackAccounts).toHaveBeenCalledTimes(1);
    expect(onProjectsRefresh).toHaveBeenCalledTimes(2);
  });

  it("ignores post-dispose async resolutions/rejections and stale init cycles", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const statusDef1 = deferred();
    const ghDef1 = deferred();
    const slackDef1 = deferred();

    connectorsApiMock.getAtlassianConnectorStatus.mockReturnValueOnce(
      statusDef1.promise,
    );
    connectorsApiMock.listGithubAccounts.mockReturnValueOnce(ghDef1.promise);
    connectorsApiMock.listSlackAccounts.mockReturnValueOnce(slackDef1.promise);

    const store = createConnectorsStore();
    store.init();
    store.dispose();

    statusDef1.resolve({ status: "connected" });
    ghDef1.resolve([{ id: "gh-stale", status: "connected" }]);
    slackDef1.reject(new Error("slack post-dispose"));
    await Promise.resolve();
    await Promise.resolve();

    expect(store.connectorStatus).toBeNull();
    expect(store.githubAccounts).toEqual([]);
    expect(store.slackAccounts).toEqual([]);
    expect(warnSpy).not.toHaveBeenCalled();

    // init() -> dispose() -> init() out-of-order resolution preserves newer cycle
    const statusOld = deferred();
    const statusNew = deferred();
    connectorsApiMock.getAtlassianConnectorStatus
      .mockReturnValueOnce(statusOld.promise)
      .mockReturnValueOnce(statusNew.promise);
    connectorsApiMock.listGithubAccounts.mockResolvedValue([]);
    connectorsApiMock.listSlackAccounts.mockResolvedValue([]);

    const store2 = createConnectorsStore();
    store2.init();
    store2.dispose();
    store2.init();

    statusNew.resolve({ status: "connected" });
    await Promise.resolve();
    await Promise.resolve();
    expect(store2.connectorStatus).toEqual({ status: "connected" });

    statusOld.resolve({ status: "disconnected" });
    await Promise.resolve();
    await Promise.resolve();
    expect(store2.connectorStatus).toEqual({ status: "connected" });

    store2.dispose();
  });

  it("prevents out-of-order concurrent account refresh overwrites", async () => {
    const gh1 = deferred();
    const gh2 = deferred();
    connectorsApiMock.listGithubAccounts
      .mockReturnValueOnce(gh1.promise)
      .mockReturnValueOnce(gh2.promise);

    const sl1 = deferred();
    const sl2 = deferred();
    connectorsApiMock.listSlackAccounts
      .mockReturnValueOnce(sl1.promise)
      .mockReturnValueOnce(sl2.promise);

    const store = createConnectorsStore();

    const pGh1 = store.handleGithubAccountsChanged();
    const pGh2 = store.handleGithubAccountsChanged();
    gh2.resolve([{ id: "gh-new", status: "connected" }]);
    await pGh2;
    expect(store.githubAccounts).toEqual([
      { id: "gh-new", status: "connected" },
    ]);

    gh1.resolve([{ id: "gh-old", status: "disconnected" }]);
    await pGh1;
    expect(store.githubAccounts).toEqual([
      { id: "gh-new", status: "connected" },
    ]);

    const pSl1 = store.handleSlackAccountsChanged();
    const pSl2 = store.handleSlackAccountsChanged();
    sl2.resolve([{ id: "sl-new", status: "connected" }]);
    await pSl2;
    expect(store.slackAccounts).toEqual([
      { id: "sl-new", status: "connected" },
    ]);

    sl1.resolve([{ id: "sl-old", status: "disconnected" }]);
    await pSl1;
    expect(store.slackAccounts).toEqual([
      { id: "sl-new", status: "connected" },
    ]);
  });

  it("ignores setConnectorStatus after dispose()", () => {
    const store = createConnectorsStore();
    store.init();
    store.dispose();
    store.setConnectorStatus({
      status: "connected",
    } as unknown as ConnectorStatus);
    expect(store.connectorStatus).toBeNull();
  });

  it("reloads GitHub accounts and forwards expired credential events to onGithubCredentialsExpired", async () => {
    const onGithubCredentialsExpired = vi.fn();
    connectorsApiMock.listGithubAccounts
      .mockResolvedValueOnce([{ id: "gh-1", status: "connected" }])
      .mockResolvedValueOnce([{ id: "gh-1", status: "error" }]);

    const store = createConnectorsStore({ onGithubCredentialsExpired });
    store.init();
    await vi.waitFor(() => {
      expect(store.githubConnected).toBe(true);
    });

    const payload: GithubCredentialsExpiredEvent = {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "GitHub MCP HTTP 401 Unauthorized",
    };
    eventsApiMock.emitGithubCredentialsExpired(payload);

    expect(onGithubCredentialsExpired).toHaveBeenCalledTimes(1);
    expect(onGithubCredentialsExpired).toHaveBeenCalledWith(payload);
    await vi.waitFor(() => {
      expect(store.githubAccounts).toEqual([{ id: "gh-1", status: "error" }]);
      expect(store.githubConnected).toBe(false);
    });

    store.dispose();
    eventsApiMock.emitGithubCredentialsExpired(payload);
    expect(onGithubCredentialsExpired).toHaveBeenCalledTimes(1);
  });
});
