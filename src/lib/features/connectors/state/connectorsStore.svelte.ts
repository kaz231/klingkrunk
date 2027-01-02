import { logger } from "$lib/transport/index.js";
import type { ToastType } from "$lib/ui/patterns/ToastBanner.svelte";
import {
  getAtlassianConnectorStatus,
  listGithubAccounts,
  listSlackAccounts,
} from "../api.js";
import { onGithubCredentialsExpired } from "../subscriptions.js";
import type {
  ConnectorStatus,
  GithubAccountStatus,
  GithubCredentialsExpiredEvent,
  SlackAccountStatus,
} from "../types.js";

export interface ConnectorsStoreDeps {
  onProjectsRefresh?: () => Promise<unknown> | unknown;
  onToast?: (message: string, type?: ToastType) => void;
  onGithubCredentialsExpired?: (payload: GithubCredentialsExpiredEvent) => void;
}

export interface ConnectorsStore {
  readonly connectorStatus: ConnectorStatus | null;
  readonly githubAccounts: GithubAccountStatus[];
  readonly slackAccounts: SlackAccountStatus[];
  readonly atlassianConnected: boolean;
  readonly githubConnected: boolean;
  setConnectorStatus: (status: ConnectorStatus | null) => void;
  loadConnectorStatus: () => Promise<void>;
  loadGithubAccounts: () => Promise<void>;
  handleGithubAccountsChanged: () => Promise<void>;
  loadSlackAccounts: () => Promise<void>;
  handleSlackAccountsChanged: () => Promise<void>;
  init: () => () => void;
  dispose: () => void;
}

/**
 * Create a reactive store managing Atlassian/GitHub/Slack connector status.
 */
export function createConnectorsStore(
  deps: ConnectorsStoreDeps = {},
): ConnectorsStore {
  let connectorStatus = $state<ConnectorStatus | null>(null);
  let githubAccounts = $state<GithubAccountStatus[]>([]);
  let slackAccounts = $state<SlackAccountStatus[]>([]);

  const atlassianConnected = $derived(connectorStatus?.status === "connected");
  const githubConnected = $derived(
    githubAccounts.some((a) => a.status === "connected"),
  );

  let initialized = false;
  let disposed = false;
  let epoch = 0;
  let connectorStatusReqSeq = 0;
  let githubAccountsReqSeq = 0;
  let slackAccountsReqSeq = 0;
  let unsubGithubExpired: (() => void) | null = null;

  function setConnectorStatus(status: ConnectorStatus | null): void {
    if (disposed) return;
    connectorStatus = status;
  }

  async function loadConnectorStatus(): Promise<void> {
    if (disposed) return;
    const reqEpoch = epoch;
    const reqSeq = ++connectorStatusReqSeq;
    try {
      const status = await getAtlassianConnectorStatus();
      if (disposed || reqEpoch !== epoch || reqSeq !== connectorStatusReqSeq) {
        return;
      }
      connectorStatus = status;
    } catch (err) {
      if (disposed || reqEpoch !== epoch || reqSeq !== connectorStatusReqSeq) {
        return;
      }
      logger.warn(
        "features.connectors",
        "Failed to load Atlassian connector status",
        undefined,
        err,
      );
    }
  }

  async function loadGithubAccounts(): Promise<void> {
    if (disposed) return;
    const reqEpoch = epoch;
    const reqSeq = ++githubAccountsReqSeq;
    try {
      const accounts = await listGithubAccounts();
      if (disposed || reqEpoch !== epoch || reqSeq !== githubAccountsReqSeq) {
        return;
      }
      githubAccounts = accounts;
    } catch (err) {
      if (disposed || reqEpoch !== epoch || reqSeq !== githubAccountsReqSeq) {
        return;
      }
      logger.warn(
        "features.connectors",
        "Failed to load GitHub accounts",
        undefined,
        err,
      );
    }
  }

  async function handleGithubAccountsChanged(): Promise<void> {
    if (disposed) return;
    const reqEpoch = epoch;
    await Promise.all([
      loadGithubAccounts(),
      Promise.resolve(deps.onProjectsRefresh?.()).catch((err) => {
        if (disposed || reqEpoch !== epoch) return;
        logger.warn(
          "features.connectors",
          "Failed to refresh projects after GitHub account change",
          undefined,
          err,
        );
      }),
    ]);
    if (disposed || reqEpoch !== epoch) return;
  }

  async function loadSlackAccounts(): Promise<void> {
    if (disposed) return;
    const reqEpoch = epoch;
    const reqSeq = ++slackAccountsReqSeq;
    try {
      const accounts = await listSlackAccounts();
      if (disposed || reqEpoch !== epoch || reqSeq !== slackAccountsReqSeq) {
        return;
      }
      slackAccounts = accounts;
    } catch (err) {
      if (disposed || reqEpoch !== epoch || reqSeq !== slackAccountsReqSeq) {
        return;
      }
      logger.warn(
        "features.connectors",
        "Failed to load Slack accounts",
        undefined,
        err,
      );
    }
  }

  async function handleSlackAccountsChanged(): Promise<void> {
    if (disposed) return;
    const reqEpoch = epoch;
    await Promise.all([
      loadSlackAccounts(),
      Promise.resolve(deps.onProjectsRefresh?.()).catch((err) => {
        if (disposed || reqEpoch !== epoch) return;
        logger.warn(
          "features.connectors",
          "Failed to refresh projects after Slack account change",
          undefined,
          err,
        );
      }),
    ]);
    if (disposed || reqEpoch !== epoch) return;
  }

  function dispose(): void {
    disposed = true;
    epoch += 1;
    initialized = false;
    unsubGithubExpired?.();
    unsubGithubExpired = null;
  }

  function init(): () => void {
    if (initialized) return dispose;
    initialized = true;
    disposed = false;
    epoch += 1;
    const initEpoch = epoch;

    loadConnectorStatus();
    loadGithubAccounts();
    loadSlackAccounts();

    unsubGithubExpired = onGithubCredentialsExpired((payload) => {
      if (disposed || initEpoch !== epoch) return;
      loadGithubAccounts();
      deps.onGithubCredentialsExpired?.(payload);
    });

    return dispose;
  }

  return {
    get connectorStatus() {
      return connectorStatus;
    },
    get githubAccounts() {
      return githubAccounts;
    },
    get slackAccounts() {
      return slackAccounts;
    },
    get atlassianConnected() {
      return atlassianConnected;
    },
    get githubConnected() {
      return githubConnected;
    },
    setConnectorStatus,
    loadConnectorStatus,
    loadGithubAccounts,
    handleGithubAccountsChanged,
    loadSlackAccounts,
    handleSlackAccountsChanged,
    init,
    dispose,
  };
}
