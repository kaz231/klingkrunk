import { onDestroy, untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import { isConnectorConnected } from "$lib/features/connectors";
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
  buildProjectIssuesRequestKey,
  buildProjectJiraIssuesRequestKey,
  composeJiraProjectJql,
  extractGithubLoginFromAccountName,
  filterMatchingIssueSpecsForProject,
  findIndexedCreatedIssueKeys,
  groupProjectIssues,
  mergeCachedGithubSubtasks,
  mergeCreatedProjectIssues,
  prepareProjectGithubIssues,
  prepareProjectJiraIssues,
  resolveActionErrorMessage,
  resolveGithubIssueOwnerRepo,
} from "../projectPageHelpers.js";

/**
 * Creates the Svelte 5 reactive state and async loading controller for `ProjectIssuesTab`.
 * Manages issue list fetching, lazy GitHub sub-task loading, and issue detail drawer state
 * with stale-request cancellation.
 *
 * @param {object} options
 * @param {() => Record<string, any> | null} options.getProject
 * @param {() => Array<Record<string, any>>} options.getTasks
 * @param {() => Array<Record<string, any>>} options.getIssueSpecs
 * @param {() => Record<string, any> | null} options.getConnectorStatus
 * @param {() => Record<string, any> | null} options.getResolvedGithubAccount
 * @param {() => number} [options.getRefreshTrigger]
 * @param {() => Array<Record<string, any>>} [options.getCreatedIssues]
 * @param {() => Function | undefined} [options.getOnCreatedIssuesIndexed]
 * @param {() => Function} options.getDetectGithubRepo
 * @param {() => Function} options.getLoadGithubIssues
 * @param {() => Function} options.getLoadGithubIssueSubtasks
 * @param {() => Function} options.getLoadGithubIssueDetail
 * @param {() => Function} options.getLoadJiraIssues
 * @param {() => Function} options.getLoadJiraIssueDetail
 */
export function createProjectIssuesController({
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
}) {
  let rawGithubIssues = $state([]);
  let rawJiraIssues = $state([]);
  let detectedGithubRepo = $state(null);
  let loading = $state(false);
  let error = $state("");
  let assignedToMe = $state(false);
  let refineTargetIssue = $state(null);
  const expandedParentKeys = new SvelteSet();
  let subtasksByParentKey = $state({});
  const loadingSubtaskKeys = new SvelteSet();
  let subtaskErrorByParentKey = $state({});
  let loadedIssuesKey = $state(null);
  let failedIssuesKey = $state(null);
  let selectedIssueItem = $state(null);
  let renderedDrawerItem = $state(null);
  let issueDetail = $state(null);
  let detailLoading = $state(false);
  let detailError = $state("");
  let inFlightIssuesKey = null;
  let lastProjectId = null;
  let lastIssueSource = null;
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

  function resetIssueDrawerState() {
    detailReqSeq += 1;
    selectedIssueItem = null;
    renderedDrawerItem = null;
    issueDetail = null;
    detailLoading = false;
    detailError = "";
  }

  function closeIssueDrawer() {
    detailReqSeq += 1;
    selectedIssueItem = null;
    detailLoading = false;
  }

  function handleDrawerAfterClose() {
    if (!selectedIssueItem) {
      renderedDrawerItem = null;
      issueDetail = null;
      detailError = "";
    }
  }

  function resetSubtaskState() {
    subtasksEpoch += 1;
    expandedParentKeys.clear();
    subtasksByParentKey = {};
    loadingSubtaskKeys.clear();
    subtaskErrorByParentKey = {};
  }

  let issueSource = $derived(normalizeIssueSource(getProject()?.issue_source));
  let isJira = $derived(isJiraHosting(issueSource));
  let isGithub = $derived(isGithubHosting(issueSource));
  let jiraBaseJql = $derived(
    typeof getProject()?.jira_jql === "string"
      ? getProject().jira_jql.trim()
      : "",
  );
  let atlassianConnected = $derived(isConnectorConnected(getConnectorStatus()));
  let atlassianHasWriteScope = $derived(
    Boolean(getConnectorStatus()?.has_jira_write_scope),
  );
  let githubConnected = $derived(getResolvedGithubAccount() !== null);
  let isConnected = $derived(isJira ? atlassianConnected : githubConnected);
  let matchingSpecs = $derived(
    filterMatchingIssueSpecsForProject(
      getIssueSpecs(),
      getProject()?.id ?? null,
      issueSource,
    ),
  );
  let currentGithubLogin = $derived(
    extractGithubLoginFromAccountName(getResolvedGithubAccount()?.account_name),
  );
  let projectPath = $derived(
    typeof getProject()?.path === "string" ? getProject().path.trim() : "",
  );
  let desiredIssuesKey = $derived(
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
  let effectiveGithubIssues = $derived(
    mergeCreatedProjectIssues(rawGithubIssues, getCreatedIssues(), {
      projectId: getProject()?.id ?? null,
      isJira: false,
      repoPair: detectedGithubRepo,
    }),
  );
  let effectiveJiraIssues = $derived(
    mergeCreatedProjectIssues(rawJiraIssues, getCreatedIssues(), {
      projectId: getProject()?.id ?? null,
      isJira: true,
      skipMerge: assignedToMe,
    }),
  );
  let items = $derived(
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
  let groupedItems = $derived(groupProjectIssues(items, { isJira }));
  let displayGroupedItems = $derived(
    isJira
      ? groupedItems
      : mergeCachedGithubSubtasks(groupedItems, subtasksByParentKey, {
          projectId: getProject()?.id ?? null,
          repoPair: detectedGithubRepo,
          tasks: getTasks(),
        }),
  );
  let hasRepo = $derived(Boolean(detectedGithubRepo));
  let repoLabel = $derived(
    isGithub && detectedGithubRepo
      ? `${detectedGithubRepo[0]}/${detectedGithubRepo[1]}`
      : "",
  );

  function notifyIndexedCreatedIssues(rawResults, isTargetJira) {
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
    targetProject = getProject(),
    targetSource = issueSource,
    connector = getResolvedGithubAccount(),
    targetBaseJql = jiraBaseJql,
    targetAssignedToMe = assignedToMe,
    targetKey = desiredIssuesKey,
  } = {}) {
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
        connectorId: connector.id ?? null,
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

  async function fetchParentSubtasks(issueKey) {
    const connector = getResolvedGithubAccount();
    if (!isGithub || !issueKey || !connector) return;
    const targetItem = items.find((it) => it.key === issueKey);
    if (!targetItem) return;

    const issueNumber =
      GithubIssue.parseIssueNumber(targetItem.number) ??
      GithubIssue.parseIssueNumber(targetItem.key);
    if (issueNumber === null) return;

    const ownerRepo =
      parseGithubOwnerRepo(targetItem.repo) ??
      parseGithubRepoPair(detectedGithubRepo);
    if (!ownerRepo) return;

    const targetProjectId = getProject()?.id ?? null;
    const targetSource = issueSource;
    const reqEpoch = subtasksEpoch;
    const isStale = () =>
      disposed ||
      reqEpoch !== subtasksEpoch ||
      getProject()?.id !== targetProjectId ||
      normalizeIssueSource(getProject()?.issue_source) !== targetSource;

    loadingSubtaskKeys.add(issueKey);
    if (Object.hasOwn(subtaskErrorByParentKey, issueKey)) {
      const nextErrors = { ...subtaskErrorByParentKey };
      delete nextErrors[issueKey];
      subtaskErrorByParentKey = nextErrors;
    }

    try {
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

  async function loadSelectedIssueDetail(rowItem) {
    if (!rowItem) return;
    const currentProject = getProject();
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

      const issueNumber =
        GithubIssue.parseIssueNumber(rowItem.number) ??
        GithubIssue.parseIssueNumber(rowItem.key);
      if (issueNumber === null) {
        throw new Error("Could not determine GitHub issue number.");
      }
      const ownerRepo =
        parseGithubOwnerRepo(rowItem.repo) ??
        parseGithubRepoPair(detectedGithubRepo) ??
        (await resolveGithubIssueOwnerRepo(
          rowItem,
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

  function toggleParentExpanded(issueKey) {
    if (expandedParentKeys.has(issueKey)) {
      expandedParentKeys.delete(issueKey);
      return;
    }
    expandedParentKeys.add(issueKey);
    if (!isGithub) return;
    const targetItem = groupedItems.find((it) => it.key === issueKey);
    const hasInlineSubtasks = (targetItem?.subtasks?.length ?? 0) > 0;
    const isCached = Object.hasOwn(subtasksByParentKey, issueKey);
    if (!hasInlineSubtasks && !isCached && !loadingSubtaskKeys.has(issueKey)) {
      void fetchParentSubtasks(issueKey);
    }
  }

  function handleToggleAssignedToMe(nextChecked) {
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
      fetchProjectIssues({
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
        fetchProjectIssues({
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
    set refineTargetIssue(value) {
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
