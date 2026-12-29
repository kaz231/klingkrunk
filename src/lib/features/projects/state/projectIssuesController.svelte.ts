import { onDestroy, untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import {
  isConnectorConnected,
  type ConnectorStatus,
  type GetGithubIssueParams,
  type GithubAccountStatus,
  type GithubIssueDetail,
  type GithubIssueSummary,
  type JiraIssueDetail,
  type JiraIssueSummary,
} from "$lib/features/connectors";
import {
  GithubIssue,
  isGithubHosting,
  isJiraHosting,
  normalizeIssueSource,
  parseGithubOwnerRepo,
  parseGithubRepoPair,
} from "$lib/shared/utils/issueHosting.js";
import {
  GITHUB_PROJECT_ISSUES_QUERY,
  ISSUE_ITEM_FALLBACK,
  JIRA_PROJECT_ISSUES_MAX_RESULTS,
  buildJiraSubtasksJql,
  buildProjectIssuesRequestKey,
  buildProjectJiraIssuesRequestKey,
  composeJiraProjectJql,
  extractGithubLoginFromAccountName,
  filterMatchingIssueSpecsForProject,
  findIndexedCreatedIssueKeys,
  groupProjectIssues,
  mergeCachedGithubSubtasks,
  mergeCachedJiraSubtasks,
  mergeCreatedProjectIssues,
  normalizeFetchedJiraSubtasks,
  normalizeJiraIssueKey,
  prepareProjectGithubIssues,
  prepareProjectJiraIssues,
  resolveActionErrorMessage,
  resolveGithubIssueOwnerRepo,
  type CreatedProjectIssueInput,
  type FormattedProjectIssueItem,
  type GroupedProjectIssueItem,
  type TaskMatchList,
} from "../projectPageHelpers.js";
import type { Project } from "../types.js";

export interface ProjectIssueSpecSummary {
  id: number;
  title: string;
  project_id?: number;
  issue_hosting?: "jira" | "github";
}

export type ProjectIssuesConnectorStatus = Partial<ConnectorStatus> & {
  has_jira_write_scope?: boolean;
};

export interface LoadGithubIssuesParams {
  owner: string;
  repo: string;
  query: string;
  connectorId: string | null;
  projectId: number | null;
  maxResults: number;
}

export interface LoadGithubIssueSubtasksParams {
  owner: string;
  repo: string;
  issueNumber: number;
  connectorId: string | null;
  projectId: number | null;
}

export interface ProjectIssuesControllerOptions<
  TSpec extends ProjectIssueSpecSummary = ProjectIssueSpecSummary,
> {
  getProject: () => Project | null | undefined;
  getTasks: () => TaskMatchList;
  getIssueSpecs: () => readonly TSpec[];
  getConnectorStatus: () => ProjectIssuesConnectorStatus | null | undefined;
  getResolvedGithubAccount: () => GithubAccountStatus | null | undefined;
  getRefreshTrigger?: () => number;
  getCreatedIssues?: () => readonly CreatedProjectIssueInput[];
  getOnCreatedIssuesIndexed?: () => ((keys: string[]) => void) | undefined;
  getDetectGithubRepo: () => (path: string) => Promise<[string, string] | null>;
  getLoadGithubIssues: () => (
    params: LoadGithubIssuesParams,
  ) => Promise<GithubIssueSummary[]>;
  getLoadGithubIssueSubtasks: () => (
    params: LoadGithubIssueSubtasksParams,
  ) => Promise<GithubIssueSummary[]>;
  getLoadGithubIssueDetail: () => (
    params: GetGithubIssueParams,
  ) => Promise<GithubIssueDetail | null>;
  getLoadJiraIssues: () => (
    jql: string,
    maxResults: number,
  ) => Promise<JiraIssueSummary[]>;
  getLoadJiraIssueDetail: () => (
    issueKey: string,
  ) => Promise<JiraIssueDetail | null>;
}

export interface FetchProjectIssuesOverrides {
  targetProject?: Project | null;
  targetSource?: string;
  connector?: GithubAccountStatus | null;
  targetBaseJql?: string;
  targetAssignedToMe?: boolean;
  targetKey?: string | null;
}

export interface ProjectIssuesController<
  TSpec extends ProjectIssueSpecSummary = ProjectIssueSpecSummary,
> {
  readonly isJira: boolean;
  readonly isGithub: boolean;
  readonly jiraBaseJql: string;
  readonly atlassianConnected: boolean;
  readonly atlassianHasWriteScope: boolean;
  readonly githubConnected: boolean;
  readonly isConnected: boolean;
  readonly matchingSpecs: TSpec[];
  readonly items: FormattedProjectIssueItem[];
  readonly displayGroupedItems: Array<
    GroupedProjectIssueItem<FormattedProjectIssueItem>
  >;
  readonly hasRepo: boolean;
  readonly repoLabel: string;
  readonly loading: boolean;
  readonly error: string;
  readonly assignedToMe: boolean;
  refineTargetIssue: FormattedProjectIssueItem["issue"] | null;
  readonly expandedParentKeys: SvelteSet<string>;
  readonly loadingSubtaskKeys: SvelteSet<string>;
  readonly subtaskErrorByParentKey: Record<string, string>;
  readonly selectedIssueItem: FormattedProjectIssueItem | null;
  readonly renderedDrawerItem: FormattedProjectIssueItem | null;
  readonly issueDetail: GithubIssueDetail | JiraIssueDetail | null;
  readonly detailLoading: boolean;
  readonly detailError: string;
  fetchProjectIssues: (
    overrides?: FetchProjectIssuesOverrides,
  ) => Promise<void>;
  fetchParentSubtasks: (issueKey: string) => Promise<void>;
  loadSelectedIssueDetail: (
    rowItem: FormattedProjectIssueItem | null | undefined,
  ) => Promise<void>;
  closeIssueDrawer: () => void;
  handleDrawerAfterClose: () => void;
  toggleParentExpanded: (issueKey: string) => void;
  handleToggleAssignedToMe: (nextChecked: boolean) => void;
}

/**
 * Creates the Svelte 5 reactive state and async loading controller for `ProjectIssuesTab`.
 * Manages issue list fetching, lazy GitHub sub-task loading, and issue detail drawer state
 * with stale-request cancellation.
 */
export function createProjectIssuesController<
  TSpec extends ProjectIssueSpecSummary = ProjectIssueSpecSummary,
>({
  getProject,
  getTasks,
  getIssueSpecs,
  getConnectorStatus,
  getResolvedGithubAccount,
  getRefreshTrigger = () => 0,
  getCreatedIssues = () => [],
  getOnCreatedIssuesIndexed = () => undefined,
  getDetectGithubRepo,
  getLoadGithubIssues,
  getLoadGithubIssueSubtasks,
  getLoadGithubIssueDetail,
  getLoadJiraIssues,
  getLoadJiraIssueDetail,
}: ProjectIssuesControllerOptions<TSpec>): ProjectIssuesController<TSpec> {
  let rawGithubIssues = $state<GithubIssueSummary[]>([]);
  let rawJiraIssues = $state<JiraIssueSummary[]>([]);
  let detectedGithubRepo = $state<[string, string] | null>(null);
  let loading = $state(false);
  let error = $state("");
  let assignedToMe = $state(false);
  let refineTargetIssue = $state<FormattedProjectIssueItem["issue"] | null>(
    null,
  );
  const expandedParentKeys = new SvelteSet<string>();
  let subtasksByParentKey = $state<Record<string, GithubIssueSummary[]>>({});
  let jiraSubtasksByParentKey = $state<Record<string, JiraIssueSummary[]>>({});
  const loadingSubtaskKeys = new SvelteSet<string>();
  let subtaskErrorByParentKey = $state<Record<string, string>>({});
  let loadedIssuesKey = $state<string | null>(null);
  let failedIssuesKey = $state<string | null>(null);
  let selectedIssueItem = $state<FormattedProjectIssueItem | null>(null);
  let renderedDrawerItem = $state<FormattedProjectIssueItem | null>(null);
  let issueDetail = $state<GithubIssueDetail | JiraIssueDetail | null>(null);
  let detailLoading = $state(false);
  let detailError = $state("");
  let inFlightIssuesKey: string | null = null;
  let lastProjectId: number | null = null;
  let lastIssueSource: string | null = null;
  let lastRefreshTrigger = 0;
  let issuesReqSeq = 0;
  let detailReqSeq = 0;
  let subtasksEpoch = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
    issuesReqSeq += 1;
    detailReqSeq += 1;
    subtasksEpoch += 1;
  });

  function resetIssueDrawerState(): void {
    detailReqSeq += 1;
    selectedIssueItem = null;
    renderedDrawerItem = null;
    issueDetail = null;
    detailLoading = false;
    detailError = "";
  }

  function closeIssueDrawer(): void {
    detailReqSeq += 1;
    selectedIssueItem = null;
    detailLoading = false;
  }

  function handleDrawerAfterClose(): void {
    if (!selectedIssueItem) {
      renderedDrawerItem = null;
      issueDetail = null;
      detailError = "";
    }
  }

  function resetSubtaskState(): void {
    subtasksEpoch += 1;
    expandedParentKeys.clear();
    subtasksByParentKey = {};
    jiraSubtasksByParentKey = {};
    loadingSubtaskKeys.clear();
    subtaskErrorByParentKey = {};
  }

  const issueSource = $derived(
    normalizeIssueSource(getProject()?.issue_source),
  );
  const isJira = $derived(isJiraHosting(issueSource));
  const isGithub = $derived(isGithubHosting(issueSource));
  const jiraBaseJql = $derived.by(() => {
    const rawJql = getProject()?.jira_jql;
    return typeof rawJql === "string" ? rawJql.trim() : "";
  });
  const atlassianConnected = $derived(
    isConnectorConnected(getConnectorStatus()),
  );
  const atlassianHasWriteScope = $derived(
    Boolean(getConnectorStatus()?.has_jira_write_scope),
  );
  const githubConnected = $derived(
    (getResolvedGithubAccount() ?? null) !== null,
  );
  const isConnected = $derived(isJira ? atlassianConnected : githubConnected);
  const matchingSpecs = $derived(
    filterMatchingIssueSpecsForProject(
      getIssueSpecs(),
      getProject()?.id ?? null,
      issueSource,
    ),
  );
  const currentGithubLogin = $derived(
    extractGithubLoginFromAccountName(getResolvedGithubAccount()?.account_name),
  );
  const projectPath = $derived.by(() => {
    const rawPath = getProject()?.path;
    return typeof rawPath === "string" ? rawPath.trim() : "";
  });
  const desiredIssuesKey = $derived(
    !isConnected
      ? null
      : isJira
        ? buildProjectJiraIssuesRequestKey({
            projectId: getProject()?.id ?? null,
            jiraJql: jiraBaseJql,
            assignedToMe,
            tenantId: getConnectorStatus()?.tenant_id ?? null,
          })
        : buildProjectIssuesRequestKey({
            projectId: getProject()?.id ?? null,
            projectPath,
            connectorId: getResolvedGithubAccount()?.id ?? null,
          }),
  );
  const effectiveGithubIssues = $derived(
    mergeCreatedProjectIssues(rawGithubIssues, getCreatedIssues(), {
      projectId: getProject()?.id ?? null,
      isJira: false,
      repoPair: detectedGithubRepo,
    }),
  );
  const effectiveJiraIssues = $derived(
    mergeCreatedProjectIssues(rawJiraIssues, getCreatedIssues(), {
      projectId: getProject()?.id ?? null,
      isJira: true,
      skipMerge: assignedToMe,
    }),
  );
  const items = $derived<FormattedProjectIssueItem[]>(
    isJira
      ? prepareProjectJiraIssues(effectiveJiraIssues, {
          projectId: getProject()?.id ?? null,
          tasks: getTasks(),
        })
      : prepareProjectGithubIssues(effectiveGithubIssues, {
          projectId: getProject()?.id ?? null,
          repoPair: detectedGithubRepo,
          tasks: getTasks(),
          assignedToMe,
          currentLogin: currentGithubLogin,
        }),
  );
  const groupedItems = $derived(groupProjectIssues(items, { isJira }));
  const displayGroupedItems = $derived(
    isJira
      ? mergeCachedJiraSubtasks(groupedItems, jiraSubtasksByParentKey, {
          projectId: getProject()?.id ?? null,
          tasks: getTasks(),
        })
      : mergeCachedGithubSubtasks(groupedItems, subtasksByParentKey, {
          projectId: getProject()?.id ?? null,
          repoPair: detectedGithubRepo,
          tasks: getTasks(),
        }),
  );
  const hasRepo = $derived(Boolean(detectedGithubRepo));
  const repoLabel = $derived(
    isGithub && detectedGithubRepo
      ? `${detectedGithubRepo[0]}/${detectedGithubRepo[1]}`
      : "",
  );

  function notifyIndexedCreatedIssues(
    rawResults: readonly { key?: string | null; number?: number | null }[],
    isTargetJira: boolean,
  ): void {
    const indexedKeys = findIndexedCreatedIssueKeys(
      rawResults,
      getCreatedIssues(),
      { isJira: isTargetJira },
    );
    if (indexedKeys.length > 0) {
      getOnCreatedIssuesIndexed()?.(indexedKeys);
    }
  }

  async function fetchProjectIssues({
    targetProject = getProject() ?? null,
    targetSource = issueSource,
    connector = getResolvedGithubAccount() ?? null,
    targetBaseJql = jiraBaseJql,
    targetAssignedToMe = assignedToMe,
    targetKey = desiredIssuesKey,
  }: FetchProjectIssuesOverrides = {}): Promise<void> {
    const targetProjectId = targetProject?.id;
    if (!targetProjectId) return;
    const isTargetJira = isJiraHosting(targetSource);
    if (
      isTargetJira ? !isConnectorConnected(getConnectorStatus()) : !connector
    ) {
      return;
    }

    const reqSeq = ++issuesReqSeq;
    const isStale = () =>
      disposed ||
      reqSeq !== issuesReqSeq ||
      getProject()?.id !== targetProjectId ||
      normalizeIssueSource(getProject()?.issue_source) !== targetSource;

    loading = true;
    inFlightIssuesKey = targetKey;
    error = "";
    failedIssuesKey = null;
    resetSubtaskState();
    resetIssueDrawerState();
    try {
      if (isTargetJira) {
        const jql = composeJiraProjectJql(targetBaseJql, {
          assignedToMe: targetAssignedToMe,
        });
        const results = await getLoadJiraIssues()(
          jql,
          JIRA_PROJECT_ISSUES_MAX_RESULTS,
        );
        if (isStale()) return;
        const nextIssues = Array.isArray(results) ? results : [];
        rawJiraIssues = nextIssues;
        loadedIssuesKey = targetKey;
        notifyIndexedCreatedIssues(nextIssues, true);
        return;
      }

      const targetPath =
        typeof targetProject.path === "string" ? targetProject.path.trim() : "";
      const pair = targetPath ? await getDetectGithubRepo()(targetPath) : null;
      if (isStale()) return;
      detectedGithubRepo = pair ?? null;
      if (!pair) {
        rawGithubIssues = [];
        loadedIssuesKey = targetKey;
        return;
      }
      const results = await getLoadGithubIssues()({
        owner: pair[0],
        repo: pair[1],
        query: GITHUB_PROJECT_ISSUES_QUERY.OPEN,
        connectorId: connector?.id ?? null,
        projectId: targetProjectId,
        maxResults: 100,
      });
      if (isStale()) return;
      const nextIssues = Array.isArray(results) ? results : [];
      rawGithubIssues = nextIssues;
      loadedIssuesKey = targetKey;
      notifyIndexedCreatedIssues(nextIssues, false);
    } catch (err) {
      if (isStale()) return;
      if (isTargetJira) rawJiraIssues = [];
      else rawGithubIssues = [];
      error = resolveActionErrorMessage(err);
      failedIssuesKey = targetKey;
    } finally {
      if (
        !disposed &&
        reqSeq === issuesReqSeq &&
        getProject()?.id === targetProjectId
      ) {
        loading = false;
        inFlightIssuesKey = null;
      }
    }
  }

  async function fetchParentSubtasks(issueKey: string): Promise<void> {
    if (!issueKey) return;
    const targetProjectId = getProject()?.id ?? null;
    const targetSource = issueSource;
    const reqEpoch = subtasksEpoch;
    const isStale = () =>
      disposed ||
      reqEpoch !== subtasksEpoch ||
      getProject()?.id !== targetProjectId ||
      normalizeIssueSource(getProject()?.issue_source) !== targetSource;

    let runFetch: (() => Promise<void>) | null = null;
    if (isJira) {
      if (!atlassianConnected) return;
      const normalizedParentKey = normalizeJiraIssueKey(issueKey);
      if (!normalizedParentKey) return;
      runFetch = async () => {
        const results = await getLoadJiraIssues()(
          buildJiraSubtasksJql(normalizedParentKey),
          JIRA_PROJECT_ISSUES_MAX_RESULTS,
        );
        if (isStale()) return;
        jiraSubtasksByParentKey = {
          ...jiraSubtasksByParentKey,
          [issueKey]: normalizeFetchedJiraSubtasks(
            results,
            normalizedParentKey,
          ),
        };
      };
    } else if (isGithub) {
      const connector = getResolvedGithubAccount();
      if (!connector) return;
      const targetItem = items.find((it) => it.key === issueKey);
      if (!targetItem || !("number" in targetItem)) return;

      const issueNumber =
        GithubIssue.parseIssueNumber(targetItem.number) ??
        GithubIssue.parseIssueNumber(targetItem.key);
      if (issueNumber === null) return;

      const ownerRepo =
        parseGithubOwnerRepo(targetItem.repo) ??
        parseGithubRepoPair(detectedGithubRepo);
      if (!ownerRepo) return;

      runFetch = async () => {
        const results = await getLoadGithubIssueSubtasks()({
          owner: ownerRepo.owner,
          repo: ownerRepo.repo,
          issueNumber,
          connectorId: connector.id ?? null,
          projectId: targetProjectId,
        });
        if (isStale()) return;
        subtasksByParentKey = {
          ...subtasksByParentKey,
          [issueKey]: Array.isArray(results) ? results : [],
        };
      };
    }

    if (!runFetch) return;

    loadingSubtaskKeys.add(issueKey);
    if (Object.hasOwn(subtaskErrorByParentKey, issueKey)) {
      const nextErrors = { ...subtaskErrorByParentKey };
      delete nextErrors[issueKey];
      subtaskErrorByParentKey = nextErrors;
    }

    try {
      await runFetch();
    } catch (err) {
      if (isStale()) return;
      subtaskErrorByParentKey = {
        ...subtaskErrorByParentKey,
        [issueKey]: resolveActionErrorMessage(err),
      };
    } finally {
      if (!disposed && reqEpoch === subtasksEpoch) {
        loadingSubtaskKeys.delete(issueKey);
      }
    }
  }

  async function loadSelectedIssueDetail(
    rowItem: FormattedProjectIssueItem | null | undefined,
  ): Promise<void> {
    if (!rowItem) return;
    const currentProject = getProject() ?? null;
    const targetProjectId = currentProject?.id ?? null;
    const targetSource = issueSource;
    const reqSeq = ++detailReqSeq;
    const isDetailStale = () =>
      disposed ||
      reqSeq !== detailReqSeq ||
      getProject()?.id !== targetProjectId ||
      normalizeIssueSource(getProject()?.issue_source) !== targetSource;

    selectedIssueItem = rowItem;
    renderedDrawerItem = rowItem;
    issueDetail = null;
    detailLoading = true;
    detailError = "";

    try {
      if (isJiraHosting(targetSource)) {
        const issueKey =
          typeof rowItem.key === "string" ? rowItem.key.trim() : "";
        if (!issueKey || issueKey === ISSUE_ITEM_FALLBACK.KEY) {
          throw new Error("Missing Jira issue key.");
        }
        const detail = await getLoadJiraIssueDetail()(issueKey);
        if (isDetailStale()) return;
        issueDetail = detail ?? null;
        return;
      }

      const ghRow = rowItem as FormattedProjectIssueItem & {
        number?: number | null;
        repo?: string | null;
      };
      const issueNumber =
        GithubIssue.parseIssueNumber(ghRow.number) ??
        GithubIssue.parseIssueNumber(ghRow.key);
      if (issueNumber === null) {
        throw new Error("Could not determine GitHub issue number.");
      }
      const ownerRepo =
        parseGithubOwnerRepo(ghRow.repo) ??
        parseGithubRepoPair(detectedGithubRepo) ??
        (await resolveGithubIssueOwnerRepo(
          ghRow,
          currentProject,
          getDetectGithubRepo(),
        ));
      if (isDetailStale()) return;
      if (!ownerRepo) {
        throw new Error("Could not determine GitHub repository.");
      }
      const detail = await getLoadGithubIssueDetail()({
        owner: ownerRepo.owner,
        repo: ownerRepo.repo,
        issueNumber,
        connectorId: getResolvedGithubAccount()?.id ?? null,
        projectId: targetProjectId,
      });
      if (isDetailStale()) return;
      issueDetail = detail ?? null;
    } catch (err) {
      if (isDetailStale()) return;
      issueDetail = null;
      detailError = resolveActionErrorMessage(
        err,
        "Failed to load issue details.",
      );
    } finally {
      if (!isDetailStale()) {
        detailLoading = false;
      }
    }
  }

  function toggleParentExpanded(issueKey: string): void {
    if (expandedParentKeys.has(issueKey)) {
      expandedParentKeys.delete(issueKey);
      return;
    }
    expandedParentKeys.add(issueKey);
    const targetItem = groupedItems.find((it) => it.key === issueKey);
    const existingCount = targetItem?.subtasks?.length ?? 0;
    const expectedCount = Number(targetItem?.subIssuesCount ?? 0) || 0;
    const isCached = isJira
      ? Object.hasOwn(jiraSubtasksByParentKey, issueKey)
      : Object.hasOwn(subtasksByParentKey, issueKey);
    const needsFetch = isJira
      ? existingCount === 0 ||
        (expectedCount > 0 && existingCount < expectedCount)
      : existingCount === 0;
    if (needsFetch && !isCached && !loadingSubtaskKeys.has(issueKey)) {
      void fetchParentSubtasks(issueKey);
    }
  }

  function handleToggleAssignedToMe(nextChecked: boolean): void {
    const normalized = Boolean(nextChecked);
    if (normalized === assignedToMe) return;
    assignedToMe = normalized;
    const currentProject = getProject();
    if (
      isGithub &&
      error &&
      githubConnected &&
      currentProject?.id != null &&
      desiredIssuesKey !== null &&
      !loading
    ) {
      error = "";
      void fetchProjectIssues({
        targetProject: currentProject,
        targetSource: issueSource,
        connector: getResolvedGithubAccount(),
        targetKey: desiredIssuesKey,
      });
    }
  }

  $effect(() => {
    const currentProject = getProject();
    const projectId = currentProject?.id ?? null;
    const source = issueSource;
    const refreshTrigger = getRefreshTrigger();
    if (projectId !== lastProjectId || source !== lastIssueSource) {
      lastProjectId = projectId;
      lastIssueSource = source;
      lastRefreshTrigger = refreshTrigger;
      issuesReqSeq += 1;
      rawGithubIssues = [];
      rawJiraIssues = [];
      detectedGithubRepo = null;
      loading = false;
      error = "";
      assignedToMe = false;
      refineTargetIssue = null;
      resetSubtaskState();
      resetIssueDrawerState();
      loadedIssuesKey = null;
      failedIssuesKey = null;
      inFlightIssuesKey = null;
    }
    if (!isConnected) {
      lastRefreshTrigger = refreshTrigger;
      issuesReqSeq += 1;
      rawGithubIssues = [];
      rawJiraIssues = [];
      detectedGithubRepo = null;
      loading = false;
      error = "";
      refineTargetIssue = null;
      resetSubtaskState();
      resetIssueDrawerState();
      loadedIssuesKey = null;
      failedIssuesKey = null;
      inFlightIssuesKey = null;
      return;
    }
    const refreshRequested =
      Boolean(refreshTrigger) && refreshTrigger !== lastRefreshTrigger;
    lastRefreshTrigger = refreshTrigger;
    if (
      desiredIssuesKey !== null &&
      (refreshRequested ||
        (loadedIssuesKey !== desiredIssuesKey &&
          untrack(() => failedIssuesKey) !== desiredIssuesKey &&
          inFlightIssuesKey !== desiredIssuesKey))
    ) {
      untrack(() => {
        void fetchProjectIssues({
          targetProject: currentProject,
          targetSource: source,
          connector: getResolvedGithubAccount(),
          targetBaseJql: jiraBaseJql,
          targetAssignedToMe: assignedToMe,
          targetKey: desiredIssuesKey,
        });
      });
    }
  });

  return {
    get isJira() {
      return isJira;
    },
    get isGithub() {
      return isGithub;
    },
    get jiraBaseJql() {
      return jiraBaseJql;
    },
    get atlassianConnected() {
      return atlassianConnected;
    },
    get atlassianHasWriteScope() {
      return atlassianHasWriteScope;
    },
    get githubConnected() {
      return githubConnected;
    },
    get isConnected() {
      return isConnected;
    },
    get matchingSpecs() {
      return matchingSpecs;
    },
    get items() {
      return items;
    },
    get displayGroupedItems() {
      return displayGroupedItems;
    },
    get hasRepo() {
      return hasRepo;
    },
    get repoLabel() {
      return repoLabel;
    },
    get loading() {
      return loading;
    },
    get error() {
      return error;
    },
    get assignedToMe() {
      return assignedToMe;
    },
    get refineTargetIssue() {
      return refineTargetIssue;
    },
    set refineTargetIssue(value: FormattedProjectIssueItem["issue"] | null) {
      refineTargetIssue = value;
    },
    expandedParentKeys,
    loadingSubtaskKeys,
    get subtaskErrorByParentKey() {
      return subtaskErrorByParentKey;
    },
    get selectedIssueItem() {
      return selectedIssueItem;
    },
    get renderedDrawerItem() {
      return renderedDrawerItem;
    },
    get issueDetail() {
      return issueDetail;
    },
    get detailLoading() {
      return detailLoading;
    },
    get detailError() {
      return detailError;
    },
    fetchProjectIssues,
    fetchParentSubtasks,
    loadSelectedIssueDetail,
    closeIssueDrawer,
    handleDrawerAfterClose,
    toggleParentExpanded,
    handleToggleAssignedToMe,
  };
}
