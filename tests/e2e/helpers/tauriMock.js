function tauriMockInitScript(initialSeed) {
  function clone(value) {
    if (value === undefined || value === null) return value;
    if (typeof globalThis.structuredClone === "function") {
      try {
        return globalThis.structuredClone(value);
      } catch {
        // Fall back to JSON roundtrip for proxy/non-cloneable inputs
      }
    }
    return JSON.parse(JSON.stringify(value));
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function defaultModel() {
    return {
      id: "qwen3-4b-instruct-2507",
      name: "Qwen3-4B-Instruct-2507",
      description:
        "Fast local instruction model for branch & commit summaries.",
      filename: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
      expectedSizeBytes: 2497281120,
      sha256:
        "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
      status: "not_installed",
      installedBytes: null,
      downloadedBytes: 0,
      totalBytes: 2497281120,
      localPath: "/Users/dev/.sfapp/llms/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    };
  }

  function defaultAtlassianStatus() {
    return {
      id: "atlassian",
      provider: "atlassian",
      endpoint: "https://mcp.atlassian.com/v2/mcp",
      status: "disconnected",
      account_name: null,
      account_email: null,
      tenant_id: null,
      tenant_name: null,
      tenant_url: null,
      sites: [],
      last_error: null,
      updated_at: null,
    };
  }

  function maxId(items, fallback = 0) {
    if (!Array.isArray(items) || items.length === 0) return fallback;
    let max = fallback;
    for (const item of items) {
      if (item && typeof item.id === "number" && item.id > max) {
        max = item.id;
      }
    }
    return max;
  }

  function maxNumericSuffix(items, fallback = 0) {
    if (!Array.isArray(items) || items.length === 0) return fallback;
    let max = fallback;
    for (const item of items) {
      if (!item || typeof item.id !== "string") continue;
      const match = item.id.match(/(\d+)$/);
      if (match) {
        const num = Number(match[1]);
        if (Number.isFinite(num) && num > max) {
          max = num;
        }
      }
    }
    return max;
  }

  function buildInitialState(seed = {}) {
    const s = clone(seed) ?? {};
    const projects = Array.isArray(s.projects)
      ? s.projects.map((p) => ({
          issue_source: "jira",
          jira_jql: null,
          orchestrator_agent_id: "claude",
          orchestrator_model: "sonnet",
          orchestrator_workflow_id: null,
          ...p,
        }))
      : [];
    const workflows = Array.isArray(s.workflows) ? s.workflows : [];
    const orchestrators = Array.isArray(s.orchestrators) ? s.orchestrators : [];
    const tasks = Array.isArray(s.tasks) ? s.tasks : [];
    const stepsByTask = s.stepsByTask ?? {};
    const telemetryByTask = s.telemetryByTask ?? {};
    const llmUsageLogs = Array.isArray(s.llmUsageLogs) ? s.llmUsageLogs : [];
    const githubAccounts = Array.isArray(s.githubAccounts)
      ? s.githubAccounts
      : [];
    const slackAccounts = Array.isArray(s.slackAccounts) ? s.slackAccounts : [];

    let maxStepId = 100;
    for (const list of Object.values(stepsByTask)) {
      maxStepId = maxId(list, maxStepId);
    }
    let maxWfStepId = 100;
    for (const wf of workflows) {
      maxWfStepId = maxId(wf?.nodes, maxWfStepId);
      maxWfStepId = maxId(wf?.edges, maxWfStepId);
      maxWfStepId = maxId(wf?.loop_groups, maxWfStepId);
    }
    let maxTelemetryId = 100;
    for (const list of Object.values(telemetryByTask)) {
      maxTelemetryId = maxId(list, maxTelemetryId);
    }

    const state = {
      projects,
      workflows,
      tasks,
      stepsByTask,
      telemetryByTask,
      prDetailsByTask: s.prDetailsByTask ?? {},
      prDetailsByUrl: s.prDetailsByUrl ?? {},
      trackedPrStatuses: Array.isArray(s.trackedPrStatuses)
        ? s.trackedPrStatuses
        : [],
      prDiffByTask: s.prDiffByTask ?? {},
      blackboardsByTask: s.blackboardsByTask ?? {},
      blackboardExamplesByProject: s.blackboardExamplesByProject ?? {},
      prPollStatus: s.prPollStatus ?? {
        status: "idle",
        completed: 0,
        total: 0,
        lastPolledAtMs: null,
        rateLimitedUntilMs: null,
      },
      gitInfoByPath: s.gitInfoByPath ?? {},
      techInfoByPath: s.techInfoByPath ?? {},
      githubRepoByPath: s.githubRepoByPath ?? {},
      projectGithubRepos: s.projectGithubRepos ?? null,
      prTemplatesByProject: s.prTemplatesByProject ?? {},
      githubWorkflowsByProject: s.githubWorkflowsByProject ?? {},
      remoteBranchesByProject: s.remoteBranchesByProject ?? {},
      fetchedRemoteBranchesByProject: s.fetchedRemoteBranchesByProject ?? {},
      fetchErrorByProject: s.fetchErrorByProject ?? {},
      localBranchesByProject: s.localBranchesByProject ?? {},
      pullStatusByProject: s.pullStatusByProject ?? {},
      codingAgents: Array.isArray(s.codingAgents) ? s.codingAgents : [],
      atlassianStatus: s.atlassianStatus ?? defaultAtlassianStatus(),
      jiraIssues: Array.isArray(s.jiraIssues) ? s.jiraIssues : [],
      jiraIssueDetails: s.jiraIssueDetails ?? {},
      jiraProjects: Array.isArray(s.jiraProjects)
        ? s.jiraProjects
        : [
            { id: "10001", key: "ENG", name: "Engineering" },
            { id: "10002", key: "WEB", name: "Web App" },
          ],
      jiraIssueTypesByProject: s.jiraIssueTypesByProject ?? {
        ENG: [
          { id: "1", name: "Story", description: "User story" },
          { id: "2", name: "Bug", description: "Bug report" },
        ],
        WEB: [{ id: "3", name: "Task", description: "Task" }],
      },
      issueSpecs: Array.isArray(s.issueSpecs) ? s.issueSpecs : [],
      projectNotes: Array.isArray(s.projectNotes) ? s.projectNotes : [],
      personas: Array.isArray(s.personas) ? s.personas : [],
      orchestrators,
      githubAccounts,
      githubDeviceFlow: s.githubDeviceFlow ?? {
        device_code: "dev-code-e2e-1",
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 1,
        client_id: "Iv1.test",
        status: "connected",
        sequence: null,
        account: {
          provider: "github",
          endpoint: "https://api.githubcopilot.com/mcp",
          status: "connected",
          account_name: "octocat",
          account_email: "octocat@github.com",
          account_id: "1",
          scope: "repo",
          client_id: "Iv1.test",
          assigned_project_count: 0,
          last_error: null,
          updated_at: nowIso(),
        },
      },
      githubIssues: Array.isArray(s.githubIssues) ? s.githubIssues : [],
      githubIssueDetails: s.githubIssueDetails ?? {},
      slackAccounts,
      llmModels:
        Array.isArray(s.llmModels) && s.llmModels.length > 0
          ? s.llmModels
          : [defaultModel()],
      llmUsageLogs,
      notifications: {
        prReady: s.notifications?.prReady ?? true,
        prMerged: s.notifications?.prMerged ?? true,
      },
      osSettings: {
        preventSystemSleep: s.osSettings?.preventSystemSleep ?? false,
        preventDisplaySleep: s.osSettings?.preventDisplaySleep ?? false,
      },
      terminals: s.terminals ?? {},
      dirtyTaskIds: Array.isArray(s.dirtyTaskIds) ? s.dirtyTaskIds : [],
      invalidPaths: Array.isArray(s.invalidPaths) ? s.invalidPaths : [],
      nonDirPaths: Array.isArray(s.nonDirPaths) ? s.nonDirPaths : [],
      worktreeRoot: s.worktreeRoot ?? "/Users/dev/.sfapp/worktrees",
      appVersion: s.appVersion ?? "0.1.0",
      availableUpdate: s.availableUpdate ? clone(s.availableUpdate) : null,
      dialogResult: s.dialogResult !== undefined ? s.dialogResult : null,
      vscodeAvailable: Boolean(s.vscodeAvailable),
      projectFilesByPath: s.projectFilesByPath ?? {},
      openedFolders: [],
      openedVscodePaths: [],
      openedVscodeFiles: [],
      revealedFinderFiles: [],
      openedExternalUrls: [],
      exportedTaskExecutions: {},
      nextIds: {
        project: maxId(projects, 0) + 1,
        workflow: maxId(workflows, 0) + 1,
        workflowStep: maxWfStepId + 1,
        task: maxId(tasks, 0) + 1,
        step: maxStepId + 1,
        telemetry: maxTelemetryId + 1,
        usageLog: maxId(llmUsageLogs, 0) + 1,
        githubAccount: maxNumericSuffix(githubAccounts, 0) + 1,
        slackAccount: maxNumericSuffix(slackAccounts, 0) + 1,
        issueSpec:
          maxId(Array.isArray(s.issueSpecs) ? s.issueSpecs : [], 0) + 1,
        projectNote:
          maxId(Array.isArray(s.projectNotes) ? s.projectNotes : [], 0) + 1,
        persona: maxId(Array.isArray(s.personas) ? s.personas : [], 0) + 1,
        orchestrator: maxId(orchestrators, 0) + 1,
        orchestratorSubtask: 1,
        createdIssue: 101,
      },
    };
    recomputeAccountCounts(state);
    return state;
  }

  function recomputeAccountCounts(state) {
    for (const acc of state.githubAccounts) {
      acc.assigned_project_count = state.projects.filter(
        (p) => p.github_connector_id === acc.id,
      ).length;
    }
    for (const acc of state.slackAccounts) {
      acc.assigned_project_count = state.projects.filter(
        (p) => p.slack_connector_id === acc.id,
      ).length;
    }
  }

  function sortByUpdatedDesc(items) {
    return [...items].sort((a, b) => {
      const timeCmp = String(b.updated_at ?? "").localeCompare(
        String(a.updated_at ?? ""),
      );
      if (timeCmp !== 0) return timeCmp;
      return (b.id ?? 0) - (a.id ?? 0);
    });
  }

  function sanitizeWorktreeDirName(branchName) {
    return String(branchName ?? "")
      .trim()
      .replace(/\//g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function summarizeStepCommand(step) {
    if (step.command && String(step.command).trim()) {
      return String(step.command).trim();
    }
    switch (step.step_type) {
      case "js_install": {
        const cfg = step.js_install_config ?? {};
        const pm = cfg.package_manager || "npm";
        const extra = cfg.args ? ` ${cfg.args}` : "";
        return `${pm} install${extra}`;
      }
      case "js_script": {
        const cfg = step.js_script_config ?? {};
        const pm = cfg.package_manager || "npm";
        const script = cfg.script || "test";
        const extra = cfg.args ? ` ${cfg.args}` : "";
        return `${pm} run ${script}${extra}`;
      }
      case "makefile": {
        const cfg = step.makefile_config ?? {};
        const rawPath = String(cfg.makefile_path ?? "Makefile").trim();
        const slashIdx = rawPath.lastIndexOf("/");
        const dir = slashIdx > 0 ? rawPath.slice(0, slashIdx) : ".";
        const filename =
          slashIdx >= 0 ? rawPath.slice(slashIdx + 1) : rawPath || "Makefile";
        const target = String(cfg.target ?? "").trim() || "test";
        const args = String(cfg.args ?? "").trim();
        const base =
          filename === "Makefile"
            ? `make ${target}`
            : `make -f ${filename} ${target}`;
        const cmd = args ? `${base} ${args}` : base;
        return dir && dir !== "." ? `${cmd} (in ${dir})` : cmd;
      }
      case "ai_agent": {
        const cfg = step.config ?? {};
        const agent = cfg.agent || "claude";
        const prompt = String(cfg.prompt || "")
          .trim()
          .slice(0, 60);
        return prompt ? `${agent}: ${prompt}` : agent;
      }
      case "github_mcp": {
        const cfg = step.github_config ?? {};
        return `github_mcp: ${cfg.tool || "tool"}`;
      }
      case "commit_push": {
        const cfg = step.commit_push_config ?? {};
        return `commit_push: ${cfg.message_template || "{issue_key}: {ai_summary}"}`;
      }
      case "create_pull_request": {
        const cfg = step.create_pr_config ?? {};
        return `create_pull_request: ${cfg.base_branch || "HEAD"}`;
      }
      case "update_pr_description": {
        const cfg = step.update_pr_description_config ?? {};
        return `Update PR Description (${cfg.agent || "local"})`;
      }
      case "issue_update": {
        const cfg = step.issue_update ?? {};
        return `Issue → ${String(cfg.status ?? "").trim()}`;
      }
      case "slack_notification": {
        return "Slack notification";
      }
      default:
        return String(step.command || "");
    }
  }

  function validateAndNormalizeGraph(
    state,
    workflowId,
    rawNodes,
    rawEdges,
    rawLoopGroups,
  ) {
    const allowedNodeTypes = new Set([
      "start",
      "end",
      "script",
      "ai_agent",
      "github_mcp",
      "commit_push",
      "create_pull_request",
      "update_pr_description",
      "issue_update",
      "slack_notification",
      "js_script",
      "js_install",
      "makefile",
    ]);
    const allowedEvents = new Set([
      "completed",
      "failed",
      "code_modified",
      "not_modified",
      "code_review_assigned",
      "merged",
      "pr_ready_for_review",
      "pr_conflict",
      "pr_action_failed",
    ]);

    const nodeList = Array.isArray(rawNodes) ? rawNodes : [];
    const seenNodeKeys = new Set();
    let startCount = 0;
    let endCount = 0;

    const nodes = nodeList.map((raw, index) => {
      const nodeKey = String(raw?.node_key ?? "").trim();
      const nodeType = raw?.node_type;
      if (!nodeKey) {
        throw new Error(`Graph node ${index + 1} node_key cannot be empty`);
      }
      if (seenNodeKeys.has(nodeKey)) {
        throw new Error(`Duplicate graph node_key '${nodeKey}'`);
      }
      seenNodeKeys.add(nodeKey);

      if (!allowedNodeTypes.has(nodeType)) {
        throw new Error(`Unsupported workflow node type: ${nodeType}`);
      }
      if (nodeType === "start") startCount += 1;
      if (nodeType === "end") endCount += 1;

      if (
        nodeType === "issue_update" &&
        (!raw.issue_update || !String(raw.issue_update.status ?? "").trim())
      ) {
        throw new Error(
          `Issue Update node '${nodeKey}' target status cannot be empty`,
        );
      }
      if (
        nodeType === "slack_notification" &&
        (!raw.slack_notification ||
          !String(raw.slack_notification.channel_id ?? "").trim() ||
          !String(raw.slack_notification.message_template ?? "").trim())
      ) {
        throw new Error(
          `Slack Notification node '${nodeKey}' configuration is invalid`,
        );
      }
      if (
        nodeType === "github_mcp" &&
        raw.github_config?.extra_args_json &&
        String(raw.github_config.extra_args_json).trim()
      ) {
        try {
          JSON.parse(raw.github_config.extra_args_json);
        } catch (err) {
          throw new Error(
            `GitHub MCP node '${nodeKey}' extra JSON args invalid: ${String(err)}`,
            { cause: err },
          );
        }
      }
      if (nodeType === "js_script" && raw.js_script_config) {
        const pm = raw.js_script_config.package_manager;
        if (pm !== "npm" && pm !== "pnpm") {
          throw new Error(
            `JS script node '${nodeKey}' package manager must be npm or pnpm`,
          );
        }
        const cwd = String(raw.js_script_config.cwd ?? ".");
        if (cwd.startsWith("/") || cwd.split("/").includes("..")) {
          throw new Error(
            `JS script node '${nodeKey}' cwd must be a relative path inside the project`,
          );
        }
      }
      if (nodeType === "js_install" && raw.js_install_config) {
        const pm = raw.js_install_config.package_manager;
        if (pm !== "npm" && pm !== "pnpm") {
          throw new Error(
            `JS install node '${nodeKey}' package manager must be npm or pnpm`,
          );
        }
        const cwd = String(raw.js_install_config.cwd ?? ".");
        if (cwd.startsWith("/") || cwd.split("/").includes("..")) {
          throw new Error(
            `JS install node '${nodeKey}' cwd must be a relative path inside the project`,
          );
        }
      }
      if (nodeType === "makefile" && raw.makefile_config) {
        const makefilePath = String(
          raw.makefile_config.makefile_path ?? "",
        ).trim();
        if (
          !makefilePath ||
          makefilePath.startsWith("/") ||
          makefilePath.split("/").includes("..")
        ) {
          throw new Error(
            `Makefile node '${nodeKey}' Makefile path must be a relative path inside the project`,
          );
        }
        if (!String(raw.makefile_config.target ?? "").trim()) {
          throw new Error(`Makefile node '${nodeKey}' must select a target`);
        }
      }
      if (raw.retry_limit !== undefined && raw.retry_limit !== null) {
        if (
          typeof raw.retry_limit !== "number" ||
          !Number.isInteger(raw.retry_limit) ||
          raw.retry_limit < 0
        ) {
          throw new Error(
            `Node '${nodeKey}' retry limit must be a non-negative integer`,
          );
        }
      }

      const normalized = {
        id: state.nextIds.workflowStep++,
        workflow_id: workflowId,
        node_key: nodeKey,
        node_type: nodeType,
        label: raw.label ? String(raw.label).trim() : null,
        command: raw.command ? String(raw.command) : "",
        loop_group_key: raw.loop_group_key
          ? String(raw.loop_group_key).trim()
          : null,
        start_config: raw.start_config ? clone(raw.start_config) : null,
        end_config: raw.end_config ? clone(raw.end_config) : null,
        config: raw.config ? clone(raw.config) : null,
        github_config: raw.github_config ? clone(raw.github_config) : null,
        commit_push_config: raw.commit_push_config
          ? clone(raw.commit_push_config)
          : null,
        create_pr_config: raw.create_pr_config
          ? clone(raw.create_pr_config)
          : null,
        update_pr_description_config: raw.update_pr_description_config
          ? clone(raw.update_pr_description_config)
          : null,
        js_script_config: raw.js_script_config
          ? clone(raw.js_script_config)
          : null,
        js_install_config: raw.js_install_config
          ? clone(raw.js_install_config)
          : null,
        makefile_config: raw.makefile_config
          ? clone(raw.makefile_config)
          : null,
        slack_notification: raw.slack_notification
          ? clone(raw.slack_notification)
          : null,
        issue_update: raw.issue_update ? clone(raw.issue_update) : null,
        retry_limit:
          raw.retry_limit !== undefined && raw.retry_limit !== null
            ? Number(raw.retry_limit)
            : nodeType === "script" ||
                nodeType === "js_script" ||
                nodeType === "makefile"
              ? 3
              : null,
      };
      if (nodeType !== "start" && nodeType !== "end") {
        normalized.command = summarizeStepCommand({
          ...normalized,
          step_type: nodeType,
        });
      }
      return normalized;
    });

    if (startCount !== 1) {
      throw new Error("Workflow graph must have exactly one Start node");
    }
    if (endCount < 1) {
      throw new Error("Workflow graph must include at least one End node");
    }

    const edgeList = Array.isArray(rawEdges) ? rawEdges : [];
    const edges = edgeList.map((raw, index) => {
      const sourceKey = String(raw?.source_node_key ?? "").trim();
      const targetKey = String(raw?.target_node_key ?? "").trim();
      const event = raw?.event;
      if (!seenNodeKeys.has(sourceKey) || !seenNodeKeys.has(targetKey)) {
        throw new Error(
          `Workflow edge ${index + 1} references missing node keys`,
        );
      }
      if (!allowedEvents.has(event)) {
        throw new Error(`Unsupported workflow edge event: ${event}`);
      }
      return {
        id: state.nextIds.workflowStep++,
        workflow_id: workflowId,
        source_node_key: sourceKey,
        event,
        target_node_key: targetKey,
        edge_order: Number.isInteger(raw?.edge_order) ? raw.edge_order : index,
      };
    });

    const groupList = Array.isArray(rawLoopGroups) ? rawLoopGroups : [];
    const loop_groups = groupList.map((raw, index) => {
      const groupKey = String(raw?.group_key ?? "").trim();
      const entryNodeKey = String(raw?.entry_node_key ?? "").trim();
      const iterationLimit = Number(raw?.iteration_limit ?? 0);
      if (!groupKey) {
        throw new Error(`Loop group ${index + 1} group_key cannot be empty`);
      }
      if (!seenNodeKeys.has(entryNodeKey)) {
        throw new Error(`Loop group '${groupKey}' entry node is missing`);
      }
      if (!Number.isInteger(iterationLimit) || iterationLimit < 1) {
        throw new Error(
          `Loop group '${groupKey}' iteration_limit must be at least 1`,
        );
      }
      return {
        id: state.nextIds.workflowStep++,
        workflow_id: workflowId,
        group_key: groupKey,
        label: raw?.label ? String(raw.label).trim() : null,
        iteration_limit: iterationLimit,
        entry_node_key: entryNodeKey,
      };
    });

    return { nodes, edges, loop_groups };
  }

  function toJiraSummary(issue) {
    return {
      key: issue.key,
      summary: issue.summary,
      status: issue.status ?? null,
      priority: issue.priority ?? null,
      issue_type: issue.issue_type ?? null,
      assignee: issue.assignee ?? null,
      updated: issue.updated ?? null,
      url: issue.url ?? null,
      parent_key: issue.parent_key ?? null,
      is_subtask: Boolean(issue.is_subtask),
    };
  }

  function toGithubSummary(issue) {
    return {
      key: issue.key ?? `#${issue.number}`,
      number: issue.number,
      repo: issue.repo,
      summary: issue.summary,
      status: issue.status ?? null,
      priority: issue.priority ?? null,
      issue_type: issue.issue_type ?? null,
      assignee: issue.assignee ?? null,
      labels: Array.isArray(issue.labels) ? [...issue.labels] : [],
      updated: issue.updated ?? null,
      url: issue.url ?? null,
      parent_key: issue.parent_key ?? null,
      parent_number: issue.parent_number ?? null,
      sub_issues_summary: issue.sub_issues_summary ?? null,
    };
  }

  function slugifyBranchTitle(title) {
    const slug = String(title ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/g, "");
    return slug || "task-update";
  }

  let state = buildInitialState(initialSeed);
  const calls = [];
  const overrides = new Map();

  let nextCallbackId = 1;
  const callbacks = new Map();
  const listenersByEvent = new Map();

  function transformCallback(callback, once = false) {
    const id = nextCallbackId++;
    callbacks.set(id, (data) => {
      if (once) {
        unregisterCallback(id);
      }
      if (typeof callback === "function") {
        return callback(data);
      }
      return undefined;
    });
    return id;
  }

  function unregisterCallback(id) {
    callbacks.delete(id);
  }

  function runCallback(id, data) {
    const fn = callbacks.get(id);
    if (typeof fn === "function") {
      return fn(data);
    }
    return undefined;
  }

  function unregisterListener(event, eventId) {
    const set = listenersByEvent.get(event);
    if (set) {
      set.delete(eventId);
      if (set.size === 0) {
        listenersByEvent.delete(event);
      }
    }
    unregisterCallback(eventId);
  }

  function emitEvent(eventName, payload) {
    const set = listenersByEvent.get(eventName);
    if (!set || set.size === 0) return;
    const ids = [...set];
    for (const id of ids) {
      runCallback(id, {
        event: eventName,
        id,
        payload: clone(payload),
      });
    }
  }

  function matchesMainTarget(target) {
    if (!target) return true;
    if (typeof target === "string") {
      return target === "main";
    }
    if (target.kind === "Any") {
      return true;
    }
    if (
      target.kind === "AnyLabel" ||
      target.kind === "Window" ||
      target.kind === "Webview" ||
      target.kind === "WebviewWindow"
    ) {
      return target.label === "main";
    }
    return false;
  }

  let updaterNextRid = 9000;

  const commandHandlers = {
    // --- Plugin: Event ---
    "plugin:event|listen": (args) => {
      const eventName = args?.event;
      const handlerId = args?.handler;
      let set = listenersByEvent.get(eventName);
      if (!set) {
        set = new Set();
        listenersByEvent.set(eventName, set);
      }
      set.add(handlerId);
      return handlerId;
    },
    "plugin:event|unlisten": (args) => {
      unregisterListener(args?.event, args?.eventId);
      return null;
    },
    "plugin:event|emit": (args) => {
      emitEvent(args?.event, args?.payload);
      return null;
    },
    "plugin:event|emit_to": (args) => {
      if (matchesMainTarget(args?.target)) {
        emitEvent(args?.event, args?.payload);
      }
      return null;
    },

    // --- Plugin: Dialog ---
    "plugin:dialog|open": (args) => {
      const value = state.dialogResult ?? null;
      if (value === null) {
        return null;
      }
      if (args?.options?.multiple === true) {
        if (Array.isArray(value)) {
          return value;
        }
        return typeof value === "string" ? [value] : null;
      }
      if (Array.isArray(value)) {
        return value[0] ?? null;
      }
      return value;
    },

    "plugin:dialog|save": () => {
      const value = state.dialogResult ?? null;
      if (typeof value === "string" && value.length > 0) {
        return value;
      }
      if (Array.isArray(value)) {
        return typeof value[0] === "string" && value[0].length > 0
          ? value[0]
          : null;
      }
      return null;
    },

    // --- A. Projects (12) ---
    "plugin:app|version": () => state.appVersion,

    // --- Plugin: Updater & Process & Resources ---
    "plugin:updater|check": () => {
      if (!state.availableUpdate) {
        return null;
      }
      return {
        rid: ++updaterNextRid,
        currentVersion: state.appVersion,
        version: state.availableUpdate.version ?? "0.2.0",
        date: state.availableUpdate.date ?? "2026-12-31T15:00:00Z",
        body: state.availableUpdate.body ?? "Bug fixes and improvements.",
        rawJson: state.availableUpdate.rawJson ?? {},
      };
    },
    "plugin:updater|download_and_install": (args) => {
      if (
        typeof args?.onEvent === "string" &&
        args.onEvent.startsWith("__CHANNEL__:")
      ) {
        const callbackId = Number(args.onEvent.slice("__CHANNEL__:".length));
        if (Number.isFinite(callbackId)) {
          runCallback(callbackId, {
            event: "Started",
            data: { contentLength: 1024 },
          });
          runCallback(callbackId, {
            event: "Progress",
            data: { chunkLength: 1024 },
          });
          runCallback(callbackId, { event: "Finished" });
        }
      }
      return null;
    },
    "plugin:resources|close": () => null,
    "plugin:process|restart": () => null,

    list_projects: () => sortByUpdatedDesc(state.projects),

    add_project: (args) => {
      const rawPath = String(args?.path ?? "").trim();
      if (!rawPath || state.invalidPaths.includes(rawPath)) {
        throw new Error(`Path does not exist: ${rawPath}`);
      }
      if (state.nonDirPaths.includes(rawPath)) {
        throw new Error(`Path is not a directory: ${rawPath}`);
      }
      const existing = state.projects.find((p) => p.path === rawPath);
      const timestamp = nowIso();
      if (existing) {
        existing.updated_at = timestamp;
        return existing;
      }
      const cleaned = rawPath.replace(/\/+$/, "");
      const name = cleaned.split("/").pop() || cleaned;
      const project = {
        id: state.nextIds.project++,
        name,
        path: rawPath,
        issue_source: "jira",
        jira_jql: null,
        github_connector_id: null,
        slack_connector_id: null,
        updated_at: timestamp,
        created_at: timestamp,
      };
      state.projects.unshift(project);
      return project;
    },

    remove_project: (args) => {
      const id = args?.id;
      const refCount = state.tasks.filter((t) => t.project_id === id).length;
      if (refCount > 0) {
        throw new Error(
          `Cannot remove project while ${refCount} task(s) still reference it. Delete those tasks first.`,
        );
      }
      state.workflows = state.workflows.filter((w) => w.project_id !== id);
      state.projects = state.projects.filter((p) => p.id !== id);
      recomputeAccountCounts(state);
      return null;
    },

    open_project_folder: (args) => {
      const p = String(args?.path ?? "");
      if (!p || state.invalidPaths.includes(p)) {
        throw new Error(`Folder does not exist: ${p}`);
      }
      state.openedFolders.push(p);
      return null;
    },

    is_vscode_available: () => Boolean(state.vscodeAvailable),

    open_project_in_vscode: (args) => {
      const p = String(args?.path ?? "").trim();
      if (!p || state.invalidPaths.includes(p)) {
        throw new Error(`Folder does not exist: ${p}`);
      }
      if (!state.vscodeAvailable) {
        throw new Error(
          "VS Code CLI (`code`) was not found on PATH or standard install directories.",
        );
      }
      state.openedVscodePaths.push(p);
      return null;
    },

    read_project_file: (args) => {
      const projectPath = String(args?.projectPath ?? "").trim();
      const rawRel = String(args?.relativePath ?? "").trim();
      if (!projectPath || state.invalidPaths.includes(projectPath)) {
        throw new Error(`Project folder does not exist: ${projectPath}`);
      }
      if (!rawRel) {
        throw new Error("File path is empty");
      }
      if (rawRel.startsWith("/") || rawRel.split("/").includes("..")) {
        throw new Error(
          `Path traversal outside project directory is not allowed: ${rawRel}`,
        );
      }
      const normalizedRel = rawRel.replace(/^\.\//, "");
      const files = state.projectFilesByPath[projectPath] ?? {};
      if (!Object.hasOwn(files, normalizedRel)) {
        throw new Error(`File does not exist: ${normalizedRel}`);
      }
      return {
        relative_path: normalizedRel,
        content: String(files[normalizedRel] ?? ""),
      };
    },

    open_project_file_in_vscode: (args) => {
      const projectPath = String(args?.projectPath ?? "").trim();
      const rawRel = String(args?.relativePath ?? "").trim();
      const normalizedRel = rawRel.replace(/^\.\//, "");
      if (!projectPath || state.invalidPaths.includes(projectPath)) {
        throw new Error(`Project folder does not exist: ${projectPath}`);
      }
      const files = state.projectFilesByPath[projectPath] ?? {};
      if (!Object.hasOwn(files, normalizedRel)) {
        throw new Error(`File does not exist: ${normalizedRel}`);
      }
      if (!state.vscodeAvailable) {
        throw new Error(
          "VS Code CLI (`code`) was not found on PATH or standard install directories.",
        );
      }
      state.openedVscodeFiles.push({
        projectPath,
        relativePath: normalizedRel,
      });
      return null;
    },

    reveal_project_file_in_finder: (args) => {
      const projectPath = String(args?.projectPath ?? "").trim();
      const rawRel = String(args?.relativePath ?? "").trim();
      const normalizedRel = rawRel.replace(/^\.\//, "");
      if (!projectPath || state.invalidPaths.includes(projectPath)) {
        throw new Error(`Project folder does not exist: ${projectPath}`);
      }
      const files = state.projectFilesByPath[projectPath] ?? {};
      if (!Object.hasOwn(files, normalizedRel)) {
        throw new Error(`File does not exist: ${normalizedRel}`);
      }
      state.revealedFinderFiles.push({
        projectPath,
        relativePath: normalizedRel,
      });
      return null;
    },

    get_git_info: (args) => {
      const p = String(args?.path ?? "");
      if (state.gitInfoByPath[p]) {
        return state.gitInfoByPath[p];
      }
      return { is_repo: false, branch: null, is_detached: false };
    },

    detect_project_technologies: (args) => {
      const p = String(args?.path ?? "");
      if (state.techInfoByPath[p]) {
        return state.techInfoByPath[p];
      }
      return { javascript: null };
    },

    detect_project_github_repo: (args) => {
      const p = String(args?.projectPath ?? "");
      return state.githubRepoByPath[p] ?? null;
    },

    list_project_github_repos: () => {
      if (Array.isArray(state.projectGithubRepos)) {
        return state.projectGithubRepos;
      }
      const repos = [];
      for (const project of state.projects) {
        const pair = state.githubRepoByPath[project.path];
        if (Array.isArray(pair) && pair.length === 2) {
          repos.push({
            project_id: project.id,
            project_name: project.name,
            owner: pair[0],
            repo: pair[1],
            full_name: `${pair[0]}/${pair[1]}`,
            github_connector_id: project.github_connector_id ?? null,
          });
        }
      }
      return repos;
    },

    list_project_pr_templates: (args) => {
      const projectId = args?.projectId;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      return state.prTemplatesByProject[projectId] ?? [];
    },

    list_project_github_workflows: (args) => {
      const projectId = args?.projectId;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      return state.githubWorkflowsByProject[projectId] ?? [];
    },

    fetch_project_origin: (args) => {
      const projectId = args?.projectId;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      if (state.fetchErrorByProject?.[projectId]) {
        throw new Error(state.fetchErrorByProject[projectId]);
      }
      if (Array.isArray(state.fetchedRemoteBranchesByProject?.[projectId])) {
        state.remoteBranchesByProject[projectId] = [
          ...state.fetchedRemoteBranchesByProject[projectId],
        ];
      }
      return null;
    },

    list_project_remote_branches: (args) => {
      const projectId = args?.projectId;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      return state.remoteBranchesByProject[projectId] ?? [];
    },

    list_project_local_branches: (args) => {
      const projectId = args?.projectId;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      if (Array.isArray(state.localBranchesByProject[projectId])) {
        return state.localBranchesByProject[projectId];
      }
      const gitInfo = state.gitInfoByPath[project.path];
      return gitInfo?.is_repo && gitInfo?.branch && !gitInfo?.is_detached
        ? [gitInfo.branch]
        : [];
    },

    get_project_pull_status: (args) => {
      const projectId = args?.projectId;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      return (
        state.pullStatusByProject[projectId] ?? {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 0,
          sync_error_kind: null,
          sync_error: null,
        }
      );
    },

    switch_project_branch: (args) => {
      const { projectId, branch } = args ?? {};
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      const branches = state.localBranchesByProject[projectId] ?? [];
      if (branches.length > 0 && !branches.includes(branch)) {
        throw new Error(`Local branch '${branch}' does not exist`);
      }
      state.gitInfoByPath[project.path] = {
        is_repo: true,
        branch,
        is_detached: false,
      };
      return null;
    },

    pull_project_branch: (args) => {
      const projectId = args?.projectId;
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      const pullStatus = state.pullStatusByProject[projectId];
      if (pullStatus?.has_uncommitted_changes) {
        throw new Error(
          `Cannot pull while there are uncommitted changes (${(pullStatus.uncommitted_files ?? []).join(", ")})`,
        );
      }
      if (pullStatus) {
        state.pullStatusByProject[projectId] = {
          ...pullStatus,
          behind_count: 0,
          sync_error_kind: null,
          sync_error: null,
        };
      }
      return "Already up to date.";
    },

    set_project_github_account: (args) => {
      const { projectId, connectorId } = args ?? {};
      if (connectorId) {
        const acc = state.githubAccounts.find((a) => a.id === connectorId);
        if (!acc) {
          throw new Error(`GitHub account '${connectorId}' not found`);
        }
        if (acc.provider && acc.provider !== "github") {
          throw new Error(`Connector '${connectorId}' is not a GitHub account`);
        }
      }
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      project.github_connector_id = connectorId || null;
      project.updated_at = nowIso();
      recomputeAccountCounts(state);
      return project;
    },

    set_project_slack_account: (args) => {
      const { projectId, connectorId } = args ?? {};
      if (connectorId) {
        const acc = state.slackAccounts.find((a) => a.id === connectorId);
        if (!acc) {
          throw new Error(`Slack workspace '${connectorId}' not found.`);
        }
      }
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found.`);
      }
      project.slack_connector_id = connectorId || null;
      project.updated_at = nowIso();
      recomputeAccountCounts(state);
      return project;
    },

    set_project_issue_source: (args) => {
      const { projectId, issueSource } = args ?? {};
      if (issueSource !== "jira" && issueSource !== "github") {
        throw new Error(
          `Invalid issue source '${issueSource}'; expected 'jira' or 'github'`,
        );
      }
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      project.issue_source = issueSource;
      project.updated_at = nowIso();
      return project;
    },

    set_project_jira_jql: (args) => {
      const { projectId, jiraJql } = args ?? {};
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      const normalized =
        typeof jiraJql === "string" && jiraJql.trim() ? jiraJql.trim() : null;
      project.jira_jql = normalized;
      project.updated_at = nowIso();
      return project;
    },

    set_project_orchestrator_settings: (args) => {
      const { projectId, agentId, model, workflowId } = args ?? {};
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      const trimmedAgent = typeof agentId === "string" ? agentId.trim() : "";
      if (
        trimmedAgent &&
        trimmedAgent !== "claude" &&
        trimmedAgent !== "antigravity" &&
        trimmedAgent !== "codex"
      ) {
        throw new Error(`Unsupported AI agent '${trimmedAgent}'`);
      }
      if (workflowId != null) {
        const wf = state.workflows.find((w) => w.id === workflowId);
        if (!wf) {
          throw new Error(`Workflow ${workflowId} not found`);
        }
        if (wf.project_id !== projectId) {
          throw new Error("Selected workflow does not belong to this project");
        }
      }
      project.orchestrator_agent_id = trimmedAgent;
      project.orchestrator_model =
        typeof model === "string" ? model.trim() : "";
      project.orchestrator_workflow_id = workflowId ?? null;
      project.updated_at = nowIso();
      return { ...project };
    },

    list_orchestrators: (args) => {
      const includeArchived = Boolean(args?.includeArchived);
      return state.orchestrators
        .filter((o) => includeArchived || !o.archived_at)
        .map((o) => clone(o));
    },

    get_orchestrator: (args) => {
      const found = state.orchestrators.find(
        (o) => o.id === args?.orchestratorId,
      );
      return found ? clone(found) : null;
    },

    start_orchestrator: (args) => {
      const input = args?.input ?? {};
      const project = state.projects.find((p) => p.id === input.project_id);
      if (!project) {
        throw new Error(`Project ${input.project_id} not found`);
      }
      const agentId = String(project.orchestrator_agent_id ?? "").trim();
      const model = String(project.orchestrator_model ?? "").trim();
      if (!agentId || !model) {
        throw new Error(
          "Project has no valid AI model configured for the orchestrator. Select an AI model in Project Settings.",
        );
      }
      const workflow = state.workflows.find(
        (w) =>
          w.id === project.orchestrator_workflow_id &&
          w.project_id === project.id &&
          Array.isArray(w.nodes) &&
          w.nodes.length > 0,
      );
      if (!workflow) {
        throw new Error(
          "Project has no valid workflow type configured for the orchestrator. Select a workflow in Project Settings.",
        );
      }
      const subtasksInput = Array.isArray(input.subtasks) ? input.subtasks : [];
      if (subtasksInput.length === 0) {
        throw new Error("Cannot start orchestrator: issue has no subtasks.");
      }

      const orchId = state.nextIds.orchestrator++;
      const now = nowIso();
      const subtasks = subtasksInput.map((sub, idx) => ({
        id: state.nextIds.orchestratorSubtask++,
        orchestrator_id: orchId,
        position: idx,
        issue_provider: sub.issue_provider ?? project.issue_source ?? "jira",
        issue_repo: sub.issue_repo ?? input.issue_repo ?? null,
        issue_key: sub.key,
        issue_summary: sub.summary || sub.key,
        issue_status: sub.status ?? null,
        issue_priority: sub.priority ?? null,
        issue_type: sub.issue_type ?? null,
        issue_assignee: sub.assignee ?? null,
        issue_description: sub.description ?? "",
        issue_url: sub.url ?? null,
        task_id: null,
        status: idx === 0 ? "running" : "pending",
        error: null,
        depends_on: null,
        source_branch: null,
        branch_name: null,
        pr_url: null,
        updated_at: now,
        created_at: now,
      }));

      const created = {
        id: orchId,
        project_id: project.id,
        project_name: project.name,
        project_path: project.path,
        workflow_id: workflow.id,
        workflow_name: workflow.name,
        agent_id: agentId,
        agent_model: model,
        issue_provider: input.issue_provider ?? project.issue_source ?? "jira",
        issue_repo: input.issue_repo ?? null,
        parent_issue_key: input.key,
        parent_issue_summary: input.summary || input.key,
        parent_issue_status: input.status ?? null,
        parent_issue_priority: input.priority ?? null,
        parent_issue_type: input.issue_type ?? null,
        parent_issue_assignee: input.assignee ?? null,
        parent_issue_description: input.description ?? "",
        parent_issue_url: input.url ?? null,
        status: "running",
        error: null,
        archived_at: null,
        subtasks,
        updated_at: now,
        created_at: now,
      };
      state.orchestrators.unshift(created);
      return clone(created);
    },

    retry_orchestrator_subtask: (args) => {
      const { orchestratorId, subtaskId } = args ?? {};
      const orch = state.orchestrators.find((o) => o.id === orchestratorId);
      if (!orch) {
        throw new Error(`Orchestrator ${orchestratorId} not found`);
      }
      const sub = orch.subtasks.find((s) => s.id === subtaskId);
      if (!sub) {
        throw new Error(`Subtask ${subtaskId} not found`);
      }
      sub.status = "running";
      sub.error = null;
      orch.status = "running";
      orch.error = null;
      return clone(orch);
    },

    archive_orchestrator: (args) => {
      const { orchestratorId, forceWorktree } = args ?? {};
      const orch = state.orchestrators.find((o) => o.id === orchestratorId);
      if (!orch) {
        throw new Error(`Orchestrator ${orchestratorId} not found`);
      }
      const linkedTaskIds = orch.subtasks
        .map((s) => s.task_id)
        .filter((tid) => tid != null);
      if (!forceWorktree) {
        const dirtyId = linkedTaskIds.find((tid) =>
          state.dirtyTaskIds.includes(tid),
        );
        if (dirtyId != null) {
          const dirtyTask = state.tasks.find((t) => t.id === dirtyId);
          const wtName = dirtyTask?.worktree_name || `task-${dirtyId}`;
          throw new Error(
            `Worktree '${wtName}' contains modified or untracked files`,
          );
        }
      }
      const timestamp = nowIso();
      for (const tid of linkedTaskIds) {
        const task = state.tasks.find((t) => t.id === tid);
        if (task) {
          task.archived_at = task.archived_at || timestamp;
          task.worktree_name = "";
          task.worktree_path = "";
          task.updated_at = timestamp;
          task.has_in_progress_step = false;
        }
      }
      state.dirtyTaskIds = state.dirtyTaskIds.filter(
        (id) => !linkedTaskIds.includes(id),
      );
      orch.status = "archived";
      orch.error = null;
      orch.archived_at = orch.archived_at || timestamp;
      orch.updated_at = timestamp;
      for (const sub of orch.subtasks) {
        sub.status = "archived";
        sub.error = null;
        sub.updated_at = timestamp;
      }
      const payload = clone(orch);
      emitEvent("orchestrator-updated", payload);
      return payload;
    },

    rename_project: (args) => {
      const { projectId, name } = args ?? {};
      const trimmed = typeof name === "string" ? name.trim() : "";
      if (!trimmed) {
        throw new Error("Project name cannot be empty");
      }
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      project.name = trimmed;
      project.updated_at = nowIso();
      for (const task of state.tasks) {
        if (task.project_id === projectId) {
          task.project_name = trimmed;
        }
      }
      for (const spec of state.issueSpecs) {
        if (spec.project_id === projectId) {
          spec.project_name = trimmed;
        }
      }
      return { ...project };
    },

    list_project_issue_statuses: (args) => {
      const p = state.projects.find((x) => x.id === args?.projectId);
      if (p?.issue_source === "github") {
        return ["Backlog", "Todo", "In progress", "In review", "Done"];
      }
      return ["To Do", "In Progress", "In Review", "Done"];
    },

    list_project_notes: (args) => {
      const projectId = args?.projectId;
      return sortByUpdatedDesc(
        state.projectNotes.filter((note) => note.project_id === projectId),
      ).map((note) => clone(note));
    },

    create_project_note: (args) => {
      const { projectId, content } = args ?? {};
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }
      const latestMs = state.projectNotes.reduce((max, n) => {
        const ms = Date.parse(n?.updated_at);
        return Number.isFinite(ms) && ms > max ? ms : max;
      }, 0);
      const timestamp = new Date(
        Math.max(Date.now(), latestMs + 1),
      ).toISOString();
      const note = {
        id: state.nextIds.projectNote++,
        project_id: projectId,
        content: typeof content === "string" ? content : "",
        updated_at: timestamp,
        created_at: timestamp,
      };
      state.projectNotes.push(note);
      return clone(note);
    },

    update_project_note: (args) => {
      const { noteId, content } = args ?? {};
      const note = state.projectNotes.find((n) => n.id === noteId);
      if (!note) {
        throw new Error(`Note ${noteId} not found`);
      }
      const latestMs = state.projectNotes.reduce((max, n) => {
        const ms = Date.parse(n?.updated_at);
        return Number.isFinite(ms) && ms > max ? ms : max;
      }, 0);
      const nextMs = Math.max(Date.now(), latestMs + 1);
      note.content = typeof content === "string" ? content : "";
      note.updated_at = new Date(nextMs).toISOString();
      return clone(note);
    },

    delete_project_note: (args) => {
      const { noteId } = args ?? {};
      const idx = state.projectNotes.findIndex((n) => n.id === noteId);
      if (idx < 0) {
        throw new Error(`Note ${noteId} not found`);
      }
      state.projectNotes.splice(idx, 1);
      return null;
    },

    // --- B. Tasks (13) ---
    list_tasks: () => {
      return sortByUpdatedDesc(state.tasks).map((task) => {
        const steps = state.stepsByTask[task.id];
        const hasInProgress = Array.isArray(steps)
          ? steps.some((s) => s.status === "in_progress")
          : Boolean(task.has_in_progress_step);
        let latestExecutionAt = task.latest_execution_at ?? null;
        if (Array.isArray(steps) && steps.length > 0) {
          let maxMs = Number.NEGATIVE_INFINITY;
          for (const step of steps) {
            const raw =
              step?.completed_at ??
              step?.started_at ??
              step?.created_at ??
              null;
            if (!raw) continue;
            const ms = Date.parse(raw);
            if (Number.isFinite(ms) && ms > maxMs) {
              maxMs = ms;
              latestExecutionAt = raw;
            }
          }
        }
        return {
          ...task,
          has_in_progress_step: hasInProgress,
          latest_execution_at: latestExecutionAt,
        };
      });
    },

    list_project_archived_tasks: (args) => {
      const projectId = args?.projectId;
      return state.tasks
        .filter(
          (task) =>
            task.project_id === projectId &&
            typeof task.archived_at === "string" &&
            task.archived_at.trim().length > 0,
        )
        .sort((a, b) => {
          const bMs = Date.parse(b.archived_at);
          const aMs = Date.parse(a.archived_at);
          if (Number.isFinite(aMs) && Number.isFinite(bMs) && bMs !== aMs) {
            return bMs - aMs;
          }
          return (b.id ?? 0) - (a.id ?? 0);
        })
        .map((task) => {
          const steps = Array.isArray(state.stepsByTask[task.id])
            ? state.stepsByTask[task.id]
            : [];
          let hasTimedStep = false;
          let elapsedSeconds = 0;
          for (const step of steps) {
            if (!step?.started_at || !step?.completed_at) continue;
            const startMs = Date.parse(step.started_at);
            const endMs = Date.parse(step.completed_at);
            if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
            hasTimedStep = true;
            elapsedSeconds += Math.max(0, Math.round((endMs - startMs) / 1000));
          }

          const telemetry = Array.isArray(state.telemetryByTask[task.id])
            ? state.telemetryByTask[task.id]
            : [];
          let totalCostUsd = 0;
          for (const entry of telemetry) {
            const cost = Number(entry?.cost_usd);
            if (Number.isFinite(cost) && cost > 0) {
              totalCostUsd += cost;
            }
          }

          return {
            id: task.id,
            project_id: task.project_id,
            issue_provider: task.issue_provider,
            issue_key: task.issue_key,
            issue_summary: task.issue_summary,
            issue_url: task.issue_url ?? null,
            pr_url: task.pr_url ?? null,
            archived_at: task.archived_at,
            elapsed_seconds: hasTimedStep ? elapsedSeconds : null,
            total_cost_usd: totalCostUsd,
          };
        });
    },

    create_task: (args) => {
      const project = state.projects.find((p) => p.id === args?.projectId);
      if (!project) {
        throw new Error(`Project ${args?.projectId} not found`);
      }
      const rawBranch = String(args?.worktreeName ?? "").trim();
      if (!rawBranch) {
        throw new Error("Branch name cannot be empty");
      }
      if (/[\s~^:?*[\\]|\.\./.test(rawBranch)) {
        throw new Error("Invalid git branch name");
      }

      let workflow = null;
      if (args?.workflowId !== undefined && args?.workflowId !== null) {
        workflow = state.workflows.find((w) => w.id === args.workflowId);
        if (!workflow) {
          throw new Error(`Workflow ${args.workflowId} not found`);
        }
        if (workflow.project_id !== project.id) {
          throw new Error("Selected workflow does not belong to this project");
        }
      }

      const rawBaseBranch =
        typeof args?.baseBranch === "string" ? args.baseBranch.trim() : "";
      if (rawBaseBranch) {
        if (rawBaseBranch.startsWith("origin/")) {
          const remoteName = rawBaseBranch.slice("origin/".length).trim();
          if (!remoteName) {
            throw new Error("Base branch 'origin/' is missing a branch name");
          }
          if (/^[-./]|[\s~^:?*[\\]|\.\./.test(remoteName)) {
            throw new Error("Invalid git branch name");
          }
          const remoteBranches =
            state.remoteBranchesByProject[project.id] ?? [];
          if (!remoteBranches.includes(remoteName)) {
            throw new Error(
              `Remote branch 'origin/${remoteName}' does not exist`,
            );
          }
        } else {
          if (/^[-./]|[\s~^:?*[\\]|\.\./.test(rawBaseBranch)) {
            throw new Error("Invalid git branch name");
          }
          const localBranches = Array.isArray(
            state.localBranchesByProject[project.id],
          )
            ? state.localBranchesByProject[project.id]
            : state.gitInfoByPath[project.path]?.is_repo &&
                state.gitInfoByPath[project.path]?.branch &&
                !state.gitInfoByPath[project.path]?.is_detached
              ? [state.gitInfoByPath[project.path].branch]
              : [];
          if (!localBranches.includes(rawBaseBranch)) {
            throw new Error(`Local branch '${rawBaseBranch}' does not exist`);
          }
        }
      }

      const wtDirName = sanitizeWorktreeDirName(rawBranch);
      if (!wtDirName) {
        throw new Error("Invalid git branch name");
      }
      const conflict = state.tasks.some(
        (t) =>
          t.project_id === project.id &&
          !t.archived_at &&
          t.worktree_name === wtDirName,
      );
      if (conflict) {
        throw new Error(`Worktree '${wtDirName}' already exists`);
      }

      const timestamp = nowIso();
      const taskId = state.nextIds.task++;
      const worktreePath = `${state.worktreeRoot}/${project.name}/${wtDirName}`;
      const rawAdditionalContext =
        typeof args?.additionalContext === "string"
          ? args.additionalContext.trim()
          : "";
      const task = {
        id: taskId,
        project_id: project.id,
        project_name: project.name,
        project_path: project.path,
        issue_provider: args.issueProvider ?? "jira",
        issue_repo: args.issueRepo ?? null,
        issue_key: args.issueKey,
        issue_summary: args.issueSummary,
        issue_status: args.issueStatus ?? null,
        issue_priority: args.issuePriority ?? null,
        issue_type: args.issueType ?? null,
        issue_assignee: args.issueAssignee ?? null,
        issue_description: args.issueDescription ?? "",
        issue_url: args.issueUrl ?? null,
        worktree_name: wtDirName,
        worktree_path: worktreePath,
        additional_context: rawAdditionalContext || null,
        pr_url: null,
        archived_at: null,
        updated_at: timestamp,
        created_at: timestamp,
        has_in_progress_step: false,
        latest_execution_at: timestamp,
      };
      state.tasks.unshift(task);
      if (!state.gitInfoByPath[worktreePath]) {
        state.gitInfoByPath[worktreePath] = {
          is_repo: true,
          branch: rawBranch,
          is_detached: false,
        };
      }

      const steps = [
        {
          id: state.nextIds.step++,
          task_id: taskId,
          step_key: "worktree_created",
          step_type: "worktree",
          title: "Worktree created",
          status: "completed",
          subtitle: rawBranch,
          logs: "",
          config_json: null,
          started_at: timestamp,
          completed_at: timestamp,
          created_at: timestamp,
        },
      ];

      const rawNodes = Array.isArray(workflow?.nodes)
        ? workflow.nodes.filter(
            (n) => n.node_type !== "start" && n.node_type !== "end",
          )
        : [];
      const wfEdges = Array.isArray(workflow?.edges) ? workflow.edges : [];
      const startNode = Array.isArray(workflow?.nodes)
        ? workflow.nodes.find((n) => n.node_type === "start")
        : null;
      const byKey = new Map(rawNodes.map((n) => [n.node_key, n]));
      const orderedNodes = [];
      const seenKeys = new Set();
      let cursor = startNode
        ? wfEdges.find(
            (e) =>
              e.source_node_key === startNode.node_key &&
              e.event === "completed",
          )?.target_node_key
        : null;
      while (cursor && !seenKeys.has(cursor) && byKey.has(cursor)) {
        seenKeys.add(cursor);
        orderedNodes.push(byKey.get(cursor));
        cursor = wfEdges.find(
          (e) => e.source_node_key === cursor && e.event === "completed",
        )?.target_node_key;
      }
      for (const n of rawNodes) {
        if (!seenKeys.has(n.node_key)) orderedNodes.push(n);
      }
      let mainStepCount = 0;
      orderedNodes.forEach((wfNode) => {
        if (wfNode.node_type === "slack_notification" && mainStepCount > 0) {
          const parentStepKey = `workflow_step_${mainStepCount}`;
          steps.push({
            id: state.nextIds.step++,
            task_id: taskId,
            step_key: `${parentStepKey}_notify`,
            step_type: "slack_notification",
            title: wfNode.label || "Slack notification",
            status: "pending",
            subtitle: wfNode.slack_notification?.channel_id || null,
            logs: "",
            config_json: JSON.stringify({
              ...(wfNode.slack_notification ?? {}),
              parent_step_key: parentStepKey,
            }),
            started_at: null,
            completed_at: null,
            created_at: timestamp,
          });
          return;
        }
        mainStepCount += 1;
        const stepKey = `workflow_step_${mainStepCount}`;
        steps.push({
          id: state.nextIds.step++,
          task_id: taskId,
          step_key: stepKey,
          step_type: wfNode.node_type,
          title: wfNode.label || wfNode.command || wfNode.node_type,
          status: "pending",
          subtitle: wfNode.command || null,
          logs: "",
          config_json: wfNode.slack_notification
            ? JSON.stringify(wfNode.slack_notification)
            : null,
          started_at: null,
          completed_at: null,
          created_at: timestamp,
        });
      });

      state.stepsByTask[taskId] = steps;
      state.telemetryByTask[taskId] = [];
      return task;
    },

    delete_task: (args) => {
      const id = args?.id;
      const task = state.tasks.find((t) => t.id === id);
      if (!task) {
        throw new Error(`Task ${id} not found`);
      }
      if (
        args?.removeWorktree &&
        !args?.forceWorktree &&
        state.dirtyTaskIds.includes(id)
      ) {
        throw new Error(
          "error: cannot remove worktree, contains modified or untracked files",
        );
      }
      state.tasks = state.tasks.filter((t) => t.id !== id);
      delete state.stepsByTask[id];
      delete state.telemetryByTask[id];
      delete state.prDetailsByTask[id];
      return null;
    },

    archive_task: (args) => {
      const taskId = args?.taskId;
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      if (!args?.forceWorktree && state.dirtyTaskIds.includes(taskId)) {
        throw new Error(
          "error: cannot remove worktree, contains modified or untracked files",
        );
      }
      const timestamp = nowIso();
      task.archived_at = timestamp;
      task.worktree_name = "";
      task.worktree_path = "";
      task.updated_at = timestamp;
      task.has_in_progress_step = false;
      state.dirtyTaskIds = state.dirtyTaskIds.filter((id) => id !== taskId);
      return task;
    },

    refresh_task_issue: (args) => {
      const id = args?.id;
      const task = state.tasks.find((t) => t.id === id);
      if (!task) {
        throw new Error(`Task ${id} not found`);
      }
      if (task.issue_provider === "github") {
        if (!task.issue_repo) {
          throw new Error("GitHub repository not found for this task");
        }
        const parts = task.issue_repo.split("/");
        if (parts.length !== 2 || !parts[0] || !parts[1]) {
          throw new Error(`Invalid GitHub repository '${task.issue_repo}'`);
        }
        const trimmedKey = String(task.issue_key ?? "").trim();
        const numMatch = trimmedKey.match(/^#?(\d+)$/);
        if (!numMatch) {
          throw new Error(`Invalid GitHub issue number '${task.issue_key}'`);
        }
        const issueNumber = Number(numMatch[1]);
        const detail =
          state.githubIssueDetails[`${task.issue_repo}#${issueNumber}`] ??
          state.githubIssues.find(
            (i) => i.repo === task.issue_repo && i.number === issueNumber,
          );
        if (detail) {
          task.issue_summary = detail.summary ?? task.issue_summary;
          task.issue_status = detail.status ?? task.issue_status;
          task.issue_priority = detail.priority ?? task.issue_priority;
          task.issue_type = detail.issue_type ?? task.issue_type;
          task.issue_assignee = detail.assignee ?? task.issue_assignee;
          task.issue_description = detail.description ?? task.issue_description;
          task.issue_url = detail.url ?? task.issue_url;
        }
      } else {
        const detail =
          state.jiraIssueDetails[task.issue_key] ??
          state.jiraIssues.find((i) => i.key === task.issue_key);
        if (detail) {
          task.issue_summary = detail.summary ?? task.issue_summary;
          task.issue_status = detail.status ?? task.issue_status;
          task.issue_priority = detail.priority ?? task.issue_priority;
          task.issue_type = detail.issue_type ?? task.issue_type;
          task.issue_assignee = detail.assignee ?? task.issue_assignee;
          task.issue_description = detail.description ?? task.issue_description;
          task.issue_url = detail.url ?? task.issue_url;
        }
      }
      task.updated_at = nowIso();
      return task;
    },

    list_task_steps: (args) => {
      const taskId = args?.taskId;
      if (Array.isArray(state.stepsByTask[taskId])) {
        return state.stepsByTask[taskId];
      }
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        return [];
      }
      const timestamp = task.created_at || nowIso();
      const synthesized = [
        {
          id: state.nextIds.step++,
          task_id: taskId,
          step_key: "worktree_created",
          step_type: "worktree",
          title: "Worktree created",
          status: "completed",
          subtitle: task.worktree_name || "main",
          logs: "",
          config_json: null,
          started_at: timestamp,
          completed_at: timestamp,
          created_at: timestamp,
        },
      ];
      state.stepsByTask[taskId] = synthesized;
      return synthesized;
    },

    list_task_telemetry: (args) => {
      const taskId = args?.taskId;
      return state.telemetryByTask[taskId] ?? [];
    },

    get_task_blackboard: (args) => {
      const taskId = args?.taskId;
      return (
        state.blackboardsByTask?.[taskId] ??
        state.blackboardsByTask?.[String(taskId)] ??
        null
      );
    },

    get_task_export_filename: (args) => {
      const taskId = args?.taskId;
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      const steps = state.stepsByTask[taskId] ?? [];
      const graphStep = steps.find(
        (s) =>
          s.step_key === "workflow_graph" || s.step_type === "workflow_graph",
      );
      let workflowName = null;
      if (graphStep?.config_json) {
        try {
          const parsed = JSON.parse(graphStep.config_json);
          if (typeof parsed?.workflow_name === "string") {
            workflowName = parsed.workflow_name.trim() || null;
          }
        } catch {
          // Ignore malformed graph JSON
        }
      }
      const sanitizeSegment = (raw) =>
        String(raw ?? "")
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "_")
          .replace(/-+/g, "-")
          .replace(/^[_-]+|[_-]+$/g, "");
      const segment =
        (workflowName ? sanitizeSegment(workflowName) : "") ||
        sanitizeSegment(task.issue_key) ||
        "unknown";
      return `workflow_execution_${segment}_${task.id}.json`;
    },

    export_task_execution: (args) => {
      const taskId = args?.taskId;
      const outputPath = String(args?.outputPath ?? "").trim();
      if (!outputPath) {
        throw new Error("Export file path cannot be empty");
      }
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      const steps = state.stepsByTask[taskId] ?? [];
      const blackboard =
        state.blackboardsByTask?.[taskId] ??
        state.blackboardsByTask?.[String(taskId)] ??
        null;
      state.exportedTaskExecutions[outputPath] = {
        schema_version: 1,
        task_id: task.id,
        node_count: steps.length,
        has_blackboard: Boolean(blackboard),
      };
      return null;
    },

    rerun_task_setup: (args) => {
      const taskId = args?.taskId;
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      if (!Array.isArray(state.stepsByTask[taskId])) {
        state.stepsByTask[taskId] = [];
      }
      const steps = state.stepsByTask[taskId];
      const timestamp = nowIso();
      let setup = steps.find((s) => s.step_key === "project_setup");
      if (!setup) {
        setup = {
          id: state.nextIds.step++,
          task_id: taskId,
          step_key: "project_setup",
          step_type: "script",
          title: "Project setup",
          status: "in_progress",
          subtitle: null,
          logs: "",
          config_json: null,
          started_at: timestamp,
          completed_at: null,
          created_at: timestamp,
        };
        steps.push(setup);
      } else {
        setup.status = "in_progress";
        setup.logs = "";
        setup.started_at = timestamp;
        setup.completed_at = null;
      }
      return setup;
    },

    retry_task_workflow: (args) => {
      const taskId = args?.taskId;
      const stepKey = args?.stepKey ?? null;
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      if (!Array.isArray(state.stepsByTask[taskId])) {
        state.stepsByTask[taskId] = [];
      }
      const steps = state.stepsByTask[taskId];

      if (typeof stepKey === "string" && stepKey.startsWith("loop_group_")) {
        const graphStep = steps.find(
          (s) =>
            s.step_key === "workflow_graph" || s.step_type === "workflow_graph",
        );
        let loopGroups = [];
        if (graphStep?.config_json) {
          try {
            const parsed = JSON.parse(graphStep.config_json);
            if (Array.isArray(parsed?.graph?.loop_groups)) {
              loopGroups = parsed.graph.loop_groups;
            }
          } catch {
            loopGroups = [];
          }
        }
        const rest = stepKey.slice("loop_group_".length);
        let matchedGroup = loopGroups.find((g) => g.group_key === rest) ?? null;
        if (!matchedGroup) {
          const suffixMatch = /^(.+)_(\d+)$/.exec(rest);
          if (suffixMatch) {
            matchedGroup =
              loopGroups.find((g) => g.group_key === suffixMatch[1]) ?? null;
          }
        }
        if (!matchedGroup) {
          throw new Error(
            `Workflow loop group '${stepKey}' not found for retry`,
          );
        }
        const existingCount = steps.filter((s) => {
          if (s.step_type !== "loop_group") return false;
          const sRest = String(s.step_key || "").replace(/^loop_group_/, "");
          if (sRest === matchedGroup.group_key) return true;
          const m = /^(.+)_(\d+)$/.exec(sRest);
          return Boolean(m && m[1] === matchedGroup.group_key);
        }).length;
        const nextCount = existingCount + 1;
        const nextKey =
          nextCount <= 1
            ? `loop_group_${matchedGroup.group_key}`
            : `loop_group_${matchedGroup.group_key}_${nextCount}`;
        const limit = Math.max(0, Number(matchedGroup.iteration_limit) || 0);
        const nextStep = {
          id: state.nextIds.step++,
          task_id: taskId,
          step_key: nextKey,
          step_type: "loop_group",
          title: matchedGroup.label?.trim() || matchedGroup.group_key,
          status: limit === 0 ? "pending" : "in_progress",
          subtitle: limit === 0 ? null : `Iteration 1 of ${limit}`,
          logs: "",
          config_json: null,
          started_at: limit === 0 ? null : nowIso(),
          completed_at: null,
          created_at: nowIso(),
        };
        steps.push(nextStep);
        return [clone(nextStep)];
      }

      const wfIndices = [];
      steps.forEach((s, idx) => {
        if (
          String(s.step_key).startsWith("workflow_step_") &&
          s.step_type !== "slack_notification"
        ) {
          wfIndices.push(idx);
        }
      });

      if (wfIndices.length === 0) {
        if (stepKey) {
          throw new Error(`Workflow step '${stepKey}' not found for retry`);
        }
        const setup = commandHandlers.rerun_task_setup({ taskId });
        return [setup];
      }

      let startIdx;
      if (stepKey) {
        startIdx = steps.findIndex(
          (s) =>
            s.step_key === stepKey &&
            String(s.step_key).startsWith("workflow_step_") &&
            s.step_type !== "slack_notification",
        );
        if (startIdx < 0) {
          throw new Error(`Workflow step '${stepKey}' not found for retry`);
        }
      } else {
        const firstNonCompleted = wfIndices.find(
          (idx) => steps[idx].status !== "completed",
        );
        startIdx =
          firstNonCompleted !== undefined ? firstNonCompleted : wfIndices[0];
      }

      const resetSteps = [];
      const resetKeys = new Set();
      for (let i = startIdx; i < steps.length; i++) {
        const s = steps[i];
        if (!String(s.step_key).startsWith("workflow_step_")) continue;
        s.status = "pending";
        s.logs = "";
        s.started_at = null;
        s.completed_at = null;
        resetKeys.add(s.step_key);
        resetSteps.push(s);
      }

      if (Array.isArray(state.telemetryByTask[taskId])) {
        state.telemetryByTask[taskId] = state.telemetryByTask[taskId].filter(
          (tel) => !resetKeys.has(tel.step_key),
        );
      }
      return resetSteps;
    },

    retry_slack_notification_step: (args) => {
      const { taskId, stepKey } = args ?? {};
      const steps = state.stepsByTask[taskId] ?? [];
      const step = steps.find((s) => s.step_key === stepKey);
      if (!step) {
        throw new Error(`Slack notification step '${stepKey}' not found.`);
      }
      if (!step.config_json) {
        throw new Error("Slack notification step configuration missing.");
      }
      const parentKey = String(stepKey).replace(/_notify$/, "");
      const parent = steps.find((s) => s.step_key === parentKey);
      if (!parent) {
        throw new Error(`Parent step '${parentKey}' not found.`);
      }
      step.status = "completed";
      step.completed_at = nowIso();
      return step;
    },

    retry_issue_update_step: (args) => {
      const { taskId, stepKey } = args ?? {};
      const steps = state.stepsByTask[taskId] ?? [];
      const step = steps.find((s) => s.step_key === stepKey);
      if (!step) {
        throw new Error(`Issue update step '${stepKey}' not found.`);
      }
      if (!step.config_json) {
        throw new Error("Issue update step configuration missing.");
      }
      step.status = "completed";
      step.completed_at = nowIso();
      return step;
    },

    resolve_approval: (args) => {
      const { requestId, decision, feedback } = args ?? {};
      const payload = {
        requestId,
        runId: "",
        agent: "",
        toolName: "",
        target: "",
        preview: "",
        reason: "",
        decision,
        feedback: feedback ?? null,
      };
      emitEvent("agent://approval-resolved", payload);
      return payload;
    },

    resolve_local_ipc_approval: (args) => {
      const { requestId, decision, reason } = args ?? {};
      const payload = {
        requestId,
        decision,
        reason:
          typeof reason === "string" && reason.trim().length > 0
            ? reason.trim()
            : null,
      };
      emitEvent("local-ipc://approval-resolved", payload);
      return payload;
    },

    trigger_manual_sub_workflow: (args) => {
      const taskId = args?.taskId;
      const stepKey = args?.stepKey;
      const subWorkflowId = args?.subWorkflowId;
      const prompt = String(args?.prompt ?? "").trim();
      if (!prompt) {
        throw new Error("Prompt cannot be empty");
      }
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      const steps = state.stepsByTask[taskId] ?? [];
      const prStep = steps.find((s) => s.step_key === stepKey);
      const prCfg = prStep?.config_json ? JSON.parse(prStep.config_json) : {};
      const manualList = Array.isArray(prCfg.manual_sub_workflows)
        ? prCfg.manual_sub_workflows
        : [];
      const selected = manualList.find((mw) => mw.id === subWorkflowId);
      if (!selected) {
        throw new Error(`Manual sub-workflow '${subWorkflowId}' not found`);
      }
      const runId =
        steps
          .map((s) => /^manual_(\d+)_step_/.exec(s.step_key))
          .filter(Boolean)
          .reduce((max, m) => Math.max(max, Number(m[1])), 0) + 1;
      const timestamp = nowIso();
      const displayName = selected.name?.trim() || "Manual Sub-Workflow";
      const entryStep = {
        id: state.nextStepId++,
        task_id: taskId,
        step_key: `manual_${runId}_step_0`,
        step_type: "pr_manual",
        title: displayName,
        status: "completed",
        subtitle: prompt.slice(0, 120),
        logs: prompt,
        config_json: JSON.stringify({
          parent_step_key: stepKey,
          manual_run_id: runId,
          sub_workflow_id: selected.id,
          sub_workflow_name: displayName,
          prompt,
          triggered_at: timestamp,
        }),
        started_at: timestamp,
        completed_at: timestamp,
        created_at: timestamp,
      };
      const childSteps = (selected.steps ?? []).map((sub, idx) => {
        const renderedPrompt = sub.config?.prompt
          ? String(sub.config.prompt).replaceAll("{prompt}", prompt)
          : null;
        return {
          id: state.nextStepId++,
          task_id: taskId,
          step_key: `manual_${runId}_step_${idx + 1}`,
          step_type: sub.step_type ?? "script",
          title: sub.label ?? `Step ${idx + 1}`,
          status: "completed",
          subtitle: renderedPrompt ?? sub.command ?? "",
          logs: renderedPrompt
            ? `Prompt:\n${renderedPrompt}\n`
            : `$ ${sub.command ?? ""}\n`,
          config_json: sub.config
            ? JSON.stringify({ ...sub.config, prompt: renderedPrompt })
            : null,
          started_at: timestamp,
          completed_at: timestamp,
          created_at: timestamp,
        };
      });
      const created = [entryStep, ...childSteps];
      state.stepsByTask[taskId] = [...steps, ...created];
      return created;
    },

    get_task_pr_details: (args) => {
      const { projectId, prUrl } = args ?? {};
      if (prUrl && state.prDetailsByUrl[prUrl]) {
        return state.prDetailsByUrl[prUrl];
      }
      const task = state.tasks.find(
        (t) =>
          (projectId == null || t.project_id === projectId) &&
          t.pr_url === prUrl,
      );
      if (task && state.prDetailsByTask[task.id]) {
        return state.prDetailsByTask[task.id];
      }
      return {
        number: 1,
        title: "Pull Request",
        url: prUrl || "",
        state: "open",
        author: "octocat",
        head_ref: "feat/branch",
        base_ref: "main",
        checks_status: "none",
        checks: [],
        review_status: "none",
        approvals_count: 0,
        changes_requested_count: 0,
        reviews: [],
        comments_count: 0,
        resolved_comments_count: 0,
        review_threads_count: 0,
        comments: [],
      };
    },

    get_task_pr_diff: (args) => {
      const taskId = args?.taskId;
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task ${taskId} not found`);
      }
      if (
        typeof task.archived_at === "string"
          ? task.archived_at.trim().length > 0
          : Boolean(task.archived_at)
      ) {
        throw new Error("Code review is unavailable for archived workflows");
      }
      const prDetails =
        state.prDetailsByTask[String(taskId)] ??
        (task.pr_url ? state.prDetailsByUrl[task.pr_url] : null);
      if (prDetails?.state === "merged") {
        throw new Error("Code review is unavailable for merged pull requests");
      }
      if (Object.hasOwn(state.prDiffByTask, String(taskId))) {
        return state.prDiffByTask[String(taskId)];
      }
      if (Object.hasOwn(state.prDiffByTask, taskId)) {
        return state.prDiffByTask[taskId];
      }
      return "";
    },

    get_pr_poll_status: () => state.prPollStatus,

    refresh_tracked_prs: () => null,

    get_tracked_pr_statuses: () => state.trackedPrStatuses ?? [],

    // --- C. Workflows (5) ---
    list_project_workflows: (args) => {
      const projectId = args?.projectId;
      return state.workflows
        .filter((w) => w.project_id === projectId)
        .sort((a, b) => {
          if (Boolean(a.is_default) !== Boolean(b.is_default)) {
            return b.is_default ? 1 : -1;
          }
          const timeCmp = String(b.updated_at ?? "").localeCompare(
            String(a.updated_at ?? ""),
          );
          if (timeCmp !== 0) return timeCmp;
          return (b.id ?? 0) - (a.id ?? 0);
        })
        .map((w) => ({
          ...w,
          nodes: [...(w.nodes ?? [])],
          edges: [...(w.edges ?? [])],
          loop_groups: [...(w.loop_groups ?? [])],
        }));
    },

    list_project_blackboard_examples: (args) => {
      const projectId = args?.projectId;
      return (
        state.blackboardExamplesByProject?.[projectId] ??
        state.blackboardExamplesByProject?.[String(projectId)] ??
        {}
      );
    },

    create_project_workflow: (args) => {
      const name = String(args?.name ?? "").trim();
      const branchTemplate = String(args?.branchTemplate ?? "").trim();
      if (!name) {
        throw new Error("Workflow name cannot be empty");
      }
      if (!branchTemplate) {
        throw new Error("Branch naming template cannot be empty");
      }
      const projectId = args?.projectId;
      const isDefault = Boolean(args?.isDefault);
      const workflowId = state.nextIds.workflow++;
      const graph = validateAndNormalizeGraph(
        state,
        workflowId,
        args?.nodes,
        args?.edges,
        args?.loopGroups,
      );
      if (isDefault) {
        for (const wf of state.workflows) {
          if (wf.project_id === projectId) wf.is_default = false;
        }
      }
      const timestamp = nowIso();
      const workflow = {
        id: workflowId,
        project_id: projectId,
        name,
        is_default: isDefault,
        branch_template: branchTemplate,
        base_branch: args?.baseBranch ? String(args.baseBranch).trim() : null,
        nodes: graph.nodes,
        edges: graph.edges,
        loop_groups: graph.loop_groups,
        updated_at: timestamp,
        created_at: timestamp,
      };
      state.workflows.push(workflow);
      return workflow;
    },

    update_project_workflow: (args) => {
      const workflowId = args?.workflowId;
      const workflow = state.workflows.find((w) => w.id === workflowId);
      if (!workflow) {
        throw new Error(`Workflow ${workflowId} not found`);
      }
      const name = String(args?.name ?? "").trim();
      const branchTemplate = String(args?.branchTemplate ?? "").trim();
      if (!name) {
        throw new Error("Workflow name cannot be empty");
      }
      if (!branchTemplate) {
        throw new Error("Branch naming template cannot be empty");
      }
      const isDefault = Boolean(args?.isDefault);
      const graph = validateAndNormalizeGraph(
        state,
        workflowId,
        args?.nodes,
        args?.edges,
        args?.loopGroups,
      );
      if (isDefault) {
        for (const wf of state.workflows) {
          if (wf.project_id === workflow.project_id) wf.is_default = false;
        }
      }
      workflow.name = name;
      workflow.is_default = isDefault;
      workflow.branch_template = branchTemplate;
      workflow.base_branch = args?.baseBranch
        ? String(args.baseBranch).trim()
        : null;
      workflow.nodes = graph.nodes;
      workflow.edges = graph.edges;
      workflow.loop_groups = graph.loop_groups;
      workflow.updated_at = nowIso();
      return workflow;
    },

    delete_project_workflow: (args) => {
      const workflowId = args?.workflowId;
      state.workflows = state.workflows.filter((w) => w.id !== workflowId);
      return null;
    },

    detect_coding_agents: () => state.codingAgents,

    list_coding_agent_models: (args) => {
      const id = String(args?.agentId ?? "").toLowerCase();
      if (state.codingAgentModels?.[id]) {
        return state.codingAgentModels[id];
      }
      if (id === "antigravity") {
        return [
          { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
          { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
        ];
      }
      return [];
    },

    // --- D. Connectors (14) ---
    get_atlassian_connector_status: () => state.atlassianStatus,

    connect_atlassian_mcp: () => {
      state.atlassianStatus = {
        ...state.atlassianStatus,
        id: "atlassian",
        provider: "atlassian",
        endpoint: "https://mcp.atlassian.com/v2/mcp",
        status: "connected",
        account_name: state.atlassianStatus.account_name || "Ada Lovelace",
        account_email: state.atlassianStatus.account_email || "ada@acme.dev",
        tenant_id: state.atlassianStatus.tenant_id || "t-1",
        tenant_name: state.atlassianStatus.tenant_name || "Acme",
        tenant_url:
          state.atlassianStatus.tenant_url || "https://acme.atlassian.net",
        sites:
          Array.isArray(state.atlassianStatus.sites) &&
          state.atlassianStatus.sites.length > 0
            ? state.atlassianStatus.sites
            : [{ id: "s-1", name: "Acme", url: "https://acme.atlassian.net" }],
        last_error: null,
        updated_at: nowIso(),
      };
      return state.atlassianStatus;
    },

    disconnect_atlassian_mcp: () => {
      state.atlassianStatus = {
        ...defaultAtlassianStatus(),
        updated_at: nowIso(),
      };
      return state.atlassianStatus;
    },

    search_atlassian_issues: (args) => {
      if (state.atlassianStatus?.status !== "connected") {
        throw new Error("Atlassian MCP is not connected");
      }
      const rawQuery = String(args?.query ?? "").trim();
      const maxResults = args?.maxResults ?? 25;
      const strippedQuery = rawQuery
        .replace(/\s*\bORDER\s+BY\b[\s\S]*$/i, "")
        .trim();
      const isStandardJql = /currentUser\(\)|statusCategory/i.test(
        strippedQuery,
      );
      let results = state.jiraIssues;
      if (strippedQuery && !isStandardJql) {
        const q = strippedQuery.toLowerCase();
        results = results.filter((issue) => {
          return (
            String(issue.key ?? "")
              .toLowerCase()
              .includes(q) ||
            String(issue.summary ?? "")
              .toLowerCase()
              .includes(q) ||
            String(issue.status ?? "")
              .toLowerCase()
              .includes(q)
          );
        });
      }
      return results.slice(0, maxResults).map(toJiraSummary);
    },

    get_atlassian_issue: (args) => {
      const issueKey = String(args?.issueKey ?? "").trim();
      if (!issueKey) {
        throw new Error("Issue key is required");
      }
      if (state.jiraIssueDetails[issueKey]) {
        return state.jiraIssueDetails[issueKey];
      }
      const summary = state.jiraIssues.find((i) => i.key === issueKey);
      if (summary) {
        return {
          ...toJiraSummary(summary),
          reporter: summary.reporter ?? null,
          labels: Array.isArray(summary.labels) ? summary.labels : [],
          created: summary.created ?? summary.updated ?? null,
          description: summary.description ?? "",
          comments: Array.isArray(summary.comments) ? summary.comments : [],
        };
      }
      throw new Error(`Issue ${issueKey} not found`);
    },

    list_github_accounts: () => {
      recomputeAccountCounts(state);
      return state.githubAccounts;
    },

    start_github_device_flow: (args) => {
      const flow = state.githubDeviceFlow ?? {};
      return {
        device_code: flow.device_code || "dev-code-e2e-1",
        user_code: flow.user_code || "ABCD-1234",
        verification_uri:
          flow.verification_uri || "https://github.com/login/device",
        expires_in: flow.expires_in ?? 900,
        interval: flow.interval ?? 1,
        client_id: args?.clientId || flow.client_id || "Iv1.test",
      };
    },

    poll_github_device_flow: (args) => {
      const flow = state.githubDeviceFlow ?? {};
      let nextStep;
      if (Array.isArray(flow.sequence) && flow.sequence.length > 0) {
        nextStep = flow.sequence.shift();
      } else {
        nextStep = flow.status || "connected";
      }

      const status =
        typeof nextStep === "string" ? nextStep : (nextStep?.status ?? "error");

      if (status === "pending") {
        return {
          status: "pending",
          interval: null,
          account: null,
          error: null,
        };
      }
      if (status === "slow_down") {
        return {
          status: "slow_down",
          interval:
            (typeof nextStep === "object" ? nextStep.interval : null) ??
            (flow.interval ?? 1) + 5,
          account: null,
          error: null,
        };
      }
      if (status === "connected") {
        const template =
          (typeof nextStep === "object" ? nextStep.account : null) ??
          flow.account ??
          {};
        const explicitId = template.id;
        const accountId = explicitId || `gh-${state.nextIds.githubAccount++}`;
        if (explicitId) {
          const suffixMatch = String(explicitId).match(/(\d+)$/);
          if (suffixMatch) {
            const num = Number(suffixMatch[1]);
            if (Number.isFinite(num) && num >= state.nextIds.githubAccount) {
              state.nextIds.githubAccount = num + 1;
            }
          }
        }
        const account = {
          id: accountId,
          provider: "github",
          endpoint: template.endpoint || "https://api.githubcopilot.com/mcp",
          status: "connected",
          account_name: template.account_name || "octocat",
          account_email: template.account_email || "octocat@github.com",
          account_id: template.account_id || "1",
          scope: template.scope || "repo",
          client_id:
            args?.clientId ||
            template.client_id ||
            flow.client_id ||
            "Iv1.test",
          assigned_project_count: 0,
          last_error: null,
          updated_at: nowIso(),
        };
        const existingIdx = state.githubAccounts.findIndex(
          (a) => a.id === account.id,
        );
        if (existingIdx >= 0) {
          state.githubAccounts[existingIdx] = account;
        } else {
          state.githubAccounts.push(account);
        }
        recomputeAccountCounts(state);
        return {
          status: "connected",
          interval: null,
          account,
          error: null,
        };
      }
      return {
        status,
        interval: null,
        account: null,
        error:
          (typeof nextStep === "object" ? nextStep.error : null) ??
          flow.error ??
          `GitHub authorization ${status}`,
      };
    },

    disconnect_github_account: (args) => {
      const connectorId = args?.connectorId;
      const force = Boolean(args?.force);
      const affected = state.projects.filter(
        (p) => p.github_connector_id === connectorId,
      ).length;
      if (affected > 0 && !force) {
        return {
          disconnected: false,
          affected_projects: affected,
          connector_id: connectorId,
        };
      }
      for (const project of state.projects) {
        if (project.github_connector_id === connectorId) {
          project.github_connector_id = null;
        }
      }
      state.githubAccounts = state.githubAccounts.filter(
        (a) => a.id !== connectorId,
      );
      recomputeAccountCounts(state);
      return {
        disconnected: true,
        affected_projects: affected,
        connector_id: connectorId,
      };
    },

    search_github_issues: (args) => {
      const owner = String(args?.owner ?? "").trim();
      const repo = String(args?.repo ?? "").trim();
      if (!owner || !repo) {
        throw new Error("GitHub owner and repo are required.");
      }
      const fullName = `${owner}/${repo}`;
      const rawQuery = String(args?.query ?? "").trim();
      const maxResults = args?.maxResults ?? 25;

      const tokens = rawQuery ? rawQuery.split(/\s+/) : [];
      const isDefaultOpenQuery =
        rawQuery === "" || rawQuery.toLowerCase() === "is:open";
      let statusFilter = null;
      let excludeChildIssues = isDefaultOpenQuery;
      const labelFilters = [];
      const textTokens = [];

      for (const tok of tokens) {
        if (tok === "is:open") {
          statusFilter = "open";
        } else if (tok === "is:closed") {
          statusFilter = "closed";
        } else if (tok.toLowerCase() === "no:parent-issue") {
          excludeChildIssues = true;
        } else if (tok.startsWith("label:")) {
          const lbl = tok.slice("label:".length).toLowerCase();
          if (lbl) labelFilters.push(lbl);
        } else if (/^(assignee|author):/.test(tok)) {
          // Ignore author/assignee qualifiers in default mock filter
        } else {
          textTokens.push(tok);
        }
      }

      const filtered = state.githubIssues.filter((issue) => {
        if (issue.repo !== fullName) return false;
        if (
          excludeChildIssues &&
          (issue.parent_number != null || issue.parent_key != null)
        ) {
          return false;
        }
        if (statusFilter === "open") {
          const st = String(issue.status ?? "")
            .trim()
            .toLowerCase();
          if (st === "closed" || st === "completed") {
            return false;
          }
        } else if (statusFilter === "closed") {
          const st = String(issue.status ?? "")
            .trim()
            .toLowerCase();
          if (st !== "closed" && st !== "completed") {
            return false;
          }
        }
        for (const lbl of labelFilters) {
          const labels = Array.isArray(issue.labels)
            ? issue.labels.map((l) => String(l).toLowerCase())
            : [];
          if (!labels.includes(lbl)) return false;
        }
        if (textTokens.length > 0) {
          const textQuery = textTokens.join(" ").toLowerCase();
          const numMatch = textQuery.match(/^#?(\d+)$/);
          if (numMatch) {
            return issue.number === Number(numMatch[1]);
          }
          const haystack = [
            issue.key,
            String(issue.number),
            issue.summary,
            ...(issue.labels ?? []),
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(textQuery)) return false;
        }
        return true;
      });

      return filtered.slice(0, maxResults).map(toGithubSummary);
    },

    get_github_issue: (args) => {
      const owner = String(args?.owner ?? "").trim();
      const repo = String(args?.repo ?? "").trim();
      if (!owner || !repo) {
        throw new Error("GitHub owner and repo are required.");
      }
      const fullName = `${owner}/${repo}`;
      const issueNumber = Number(args?.issueNumber);
      const detailKey = `${fullName}#${issueNumber}`;
      if (state.githubIssueDetails[detailKey]) {
        return state.githubIssueDetails[detailKey];
      }
      const summary = state.githubIssues.find(
        (i) => i.repo === fullName && i.number === issueNumber,
      );
      if (summary) {
        return {
          ...toGithubSummary(summary),
          reporter: summary.reporter ?? "maintainer",
          created: summary.created ?? summary.updated ?? null,
          description: summary.description ?? "",
          comments: Array.isArray(summary.comments) ? summary.comments : [],
        };
      }
      throw new Error(`Issue #${issueNumber} not found in ${fullName}`);
    },

    get_github_issue_subtasks: (args) => {
      const owner = String(args?.owner ?? "").trim();
      const repo = String(args?.repo ?? "").trim();
      if (!owner || !repo) {
        throw new Error("GitHub owner and repo are required.");
      }
      const fullName = `${owner}/${repo}`;
      const issueNumber = Number(args?.issueNumber);
      const parentKey = `#${issueNumber}`;
      return state.githubIssues
        .filter(
          (issue) =>
            issue.repo === fullName &&
            (issue.parent_number === issueNumber ||
              issue.parent_key === parentKey),
        )
        .map(toGithubSummary);
    },

    list_slack_accounts: () => {
      recomputeAccountCounts(state);
      return state.slackAccounts;
    },

    connect_slack_mcp: (args) => {
      const account = {
        id: `slack-${state.nextIds.slackAccount++}`,
        provider: "slack",
        endpoint: "https://mcp.slack.com/mcp",
        status: "connected",
        account_name: "ada",
        account_id: "U01",
        workspace_id: "T01",
        workspace_name: "Acme Eng",
        workspace_url: "https://acme.slack.com",
        scope: "chat:write",
        client_id: args?.clientId || "slack-cid",
        assigned_project_count: 0,
        last_error: null,
        updated_at: nowIso(),
      };
      const existingIdx = state.slackAccounts.findIndex(
        (a) => a.id === account.id,
      );
      if (existingIdx >= 0) {
        state.slackAccounts[existingIdx] = account;
      } else {
        state.slackAccounts.push(account);
      }
      recomputeAccountCounts(state);
      return account;
    },

    disconnect_slack_account: (args) => {
      const connectorId = args?.connectorId;
      const force = Boolean(args?.force);
      const affected = state.projects.filter(
        (p) => p.slack_connector_id === connectorId,
      ).length;
      if (affected > 0 && !force) {
        return {
          disconnected: false,
          requires_confirmation: true,
          assigned_project_count: affected,
        };
      }
      for (const project of state.projects) {
        if (project.slack_connector_id === connectorId) {
          project.slack_connector_id = null;
        }
      }
      state.slackAccounts = state.slackAccounts.filter(
        (a) => a.id !== connectorId,
      );
      recomputeAccountCounts(state);
      return {
        disconnected: true,
        requires_confirmation: false,
        assigned_project_count: affected,
      };
    },

    // --- E. Local LLM (7) ---
    list_llm_models: () => state.llmModels,

    download_llm_model: (args) => {
      const modelId = args?.modelId;
      const model = state.llmModels.find((m) => m.id === modelId);
      if (!model) {
        throw new Error(`Unknown LLM model: ${modelId}`);
      }
      if (model.status === "installed") {
        throw new Error(`${model.name} is already installed`);
      }
      if (model.status === "downloading") {
        throw new Error(`${model.name} is already downloading`);
      }
      model.status = "downloading";
      model.downloadedBytes = 0;
      model.totalBytes = model.expectedSizeBytes;
      return null;
    },

    cancel_llm_download: (args) => {
      const modelId = args?.modelId;
      const model = state.llmModels.find((m) => m.id === modelId);
      if (!model || model.status !== "downloading") {
        throw new Error(`No active download for model: ${modelId}`);
      }
      model.status = "not_installed";
      model.downloadedBytes = 0;
      const cancelledPayload = {
        modelId: model.id,
        modelName: model.name,
        status: "cancelled",
        downloadedBytes: 0,
        totalBytes: model.expectedSizeBytes,
        error: null,
      };
      globalThis.setTimeout(() => {
        emitEvent("llm-download-progress", cancelledPayload);
      }, 0);
      return null;
    },

    delete_llm_model: (args) => {
      const modelId = args?.modelId;
      const model = state.llmModels.find((m) => m.id === modelId);
      if (!model) {
        throw new Error(`Unknown LLM model: ${modelId}`);
      }
      if (model.status === "downloading") {
        throw new Error("Cannot delete model while download is in progress");
      }
      model.status = "not_installed";
      model.installedBytes = null;
      model.downloadedBytes = 0;
      return null;
    },

    generate_branch_title: (args) => {
      const installed = state.llmModels.find((m) => m.status === "installed");
      if (!installed) {
        const primary = state.llmModels[0]?.name || "Qwen3-4B-Instruct-2507";
        throw new Error(
          `${primary} is not installed. Download it in Settings > LLMs.`,
        );
      }
      const slug = slugifyBranchTitle(args?.title);
      const promptChars =
        String(args?.title ?? "").length +
        String(args?.description ?? "").length;
      state.llmUsageLogs.push({
        id: state.nextIds.usageLog++,
        modelId: installed.id,
        taskType: "branch_title",
        coldLoad: state.llmUsageLogs.length === 0,
        modelLoadMs: state.llmUsageLogs.length === 0 ? 350 : 0,
        inferenceMs: 120,
        totalMs: state.llmUsageLogs.length === 0 ? 470 : 120,
        promptChars,
        promptTokens: Math.max(12, Math.ceil(promptChars / 4)),
        completionTokens: 6,
        outputText: slug,
        error: null,
        createdAt: nowIso(),
      });
      emitEvent("llm-usage-recorded", null);
      return slug;
    },

    list_llm_usage_logs: (args) => {
      const limit = args?.limit ?? 30;
      return [...state.llmUsageLogs]
        .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
        .slice(0, limit);
    },

    clear_llm_usage_logs: () => {
      state.llmUsageLogs = [];
      return null;
    },

    // --- F. Terminal (5) ---
    spawn_terminal: (args) => {
      const id = String(args?.id ?? "");
      state.terminals[id] = {
        id,
        cwd: args?.cwd ?? null,
        cols: args?.cols ?? 80,
        rows: args?.rows ?? 24,
        backlog: [],
        writes: [],
        closed: false,
      };
      return null;
    },

    attach_terminal: (args) => {
      const id = String(args?.id ?? "");
      const session = state.terminals[id];
      if (!session || session.closed) {
        throw new Error(`Terminal session not found: ${id}`);
      }
      return Array.isArray(session.backlog) ? session.backlog : [];
    },

    write_terminal: (args) => {
      const id = String(args?.id ?? "");
      const session = state.terminals[id];
      if (!session || session.closed) {
        throw new Error(`Terminal session not found: ${id}`);
      }
      session.writes.push(String(args?.data ?? ""));
      return null;
    },

    resize_terminal: (args) => {
      const id = String(args?.id ?? "");
      const session = state.terminals[id];
      if (!session || session.closed) {
        throw new Error(`Terminal session not found: ${id}`);
      }
      session.cols = args?.cols ?? session.cols;
      session.rows = args?.rows ?? session.rows;
      return null;
    },

    close_terminal: (args) => {
      const id = String(args?.id ?? "");
      if (state.terminals[id]) {
        state.terminals[id].closed = true;
      }
      return null;
    },

    // --- G. Notifications (5) ---
    get_pr_ready_notifications_enabled: () =>
      Boolean(state.notifications.prReady),
    set_pr_ready_notifications_enabled: (args) => {
      state.notifications.prReady = Boolean(args?.enabled);
      return null;
    },
    get_pr_merged_notifications_enabled: () =>
      Boolean(state.notifications.prMerged),
    set_pr_merged_notifications_enabled: (args) => {
      state.notifications.prMerged = Boolean(args?.enabled);
      return null;
    },
    send_test_notification: () => null,

    // --- G2. OS Sleep Settings (4) ---
    get_prevent_system_sleep_enabled: () =>
      Boolean(state.osSettings.preventSystemSleep),
    set_prevent_system_sleep_enabled: (args) => {
      state.osSettings.preventSystemSleep = Boolean(args?.enabled);
      return null;
    },
    get_prevent_display_sleep_enabled: () =>
      Boolean(state.osSettings.preventDisplaySleep),
    set_prevent_display_sleep_enabled: (args) => {
      state.osSettings.preventDisplaySleep = Boolean(args?.enabled);
      return null;
    },
    write_frontend_log: (args) => {
      state.frontendLogs = state.frontendLogs ?? [];
      state.frontendLogs.push(clone(args ?? {}));
      return null;
    },

    // --- H. System (1) ---
    open_external_url: (args) => {
      const rawUrl = String(args?.url ?? "");
      let parsed;
      try {
        parsed = new globalThis.URL(rawUrl);
      } catch (err) {
        throw new Error(`Invalid URL: ${String(err)}`, { cause: err });
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Only http and https URLs can be opened externally");
      }
      state.openedExternalUrls.push(rawUrl);
      return null;
    },

    // --- I. Issue Specs (10) ---
    list_issue_specs: () => sortByUpdatedDesc(state.issueSpecs),

    create_issue_spec: (args) => {
      const input = args?.input ?? {};
      const project = state.projects.find((p) => p.id === input.project_id);
      if (!project) {
        throw new Error(`Project ${input.project_id} not found`);
      }
      const timestamp = nowIso();
      const spec = {
        id: state.nextIds.issueSpec++,
        title: String(input.title ?? "").trim(),
        project_id: project.id,
        project_name: project.name,
        project_path: project.path,
        issue_hosting: input.issue_hosting,
        jira_project_key:
          input.issue_hosting === "jira" ? input.jira_project_key : null,
        jira_issue_type:
          input.issue_hosting === "jira" ? input.jira_issue_type : null,
        github_repo:
          input.issue_hosting === "github" ? (input.github_repo ?? null) : null,
        labels: Array.isArray(input.labels) ? input.labels : [],
        title_spec: input.title_spec ?? "",
        description_spec: input.description_spec ?? "",
        split_subtasks: Boolean(input.split_subtasks),
        split_prompt: input.split_subtasks
          ? String(input.split_prompt ?? "").trim()
          : "",
        agent_id: input.agent_id ?? "claude",
        agent_model: input.agent_model ?? null,
        agent_effort: input.agent_effort ?? null,
        updated_at: timestamp,
        created_at: timestamp,
      };
      state.issueSpecs.unshift(spec);
      return spec;
    },

    update_issue_spec: (args) => {
      const id = args?.id;
      const input = args?.input ?? {};
      const idx = state.issueSpecs.findIndex((s) => s.id === id);
      if (idx === -1) {
        throw new Error(`Issue spec ${id} not found`);
      }
      const project = state.projects.find((p) => p.id === input.project_id);
      if (!project) {
        throw new Error(`Project ${input.project_id} not found`);
      }
      const updated = {
        ...state.issueSpecs[idx],
        title: String(input.title ?? "").trim(),
        project_id: project.id,
        project_name: project.name,
        project_path: project.path,
        issue_hosting: input.issue_hosting,
        jira_project_key:
          input.issue_hosting === "jira" ? input.jira_project_key : null,
        jira_issue_type:
          input.issue_hosting === "jira" ? input.jira_issue_type : null,
        github_repo:
          input.issue_hosting === "github" ? (input.github_repo ?? null) : null,
        labels: Array.isArray(input.labels) ? input.labels : [],
        title_spec: input.title_spec ?? "",
        description_spec: input.description_spec ?? "",
        split_subtasks: Boolean(input.split_subtasks),
        split_prompt: input.split_subtasks
          ? String(input.split_prompt ?? "").trim()
          : "",
        agent_id: input.agent_id ?? "claude",
        agent_model: input.agent_model ?? null,
        agent_effort: input.agent_effort ?? null,
        updated_at: nowIso(),
      };
      state.issueSpecs[idx] = updated;
      return updated;
    },

    delete_issue_spec: (args) => {
      const id = args?.id;
      const before = state.issueSpecs.length;
      state.issueSpecs = state.issueSpecs.filter((s) => s.id !== id);
      return state.issueSpecs.length < before;
    },

    // --- J. Personas (3) ---
    list_personas: () => sortByUpdatedDesc(state.personas),

    create_persona: (args) => {
      const input = args?.input ?? {};
      const name = String(input.name ?? "").trim();
      const prompt = String(input.prompt ?? "").trim();
      if (!name) {
        throw new Error("Persona name cannot be empty");
      }
      if (!prompt) {
        throw new Error("Persona prompt cannot be empty");
      }
      const timestamp = nowIso();
      const persona = {
        id: state.nextIds.persona++,
        name,
        prompt,
        updated_at: timestamp,
        created_at: timestamp,
      };
      state.personas.unshift(persona);
      return persona;
    },

    update_persona: (args) => {
      const id = args?.id;
      const input = args?.input ?? {};
      const name = String(input.name ?? "").trim();
      const prompt = String(input.prompt ?? "").trim();
      if (!name) {
        throw new Error("Persona name cannot be empty");
      }
      if (!prompt) {
        throw new Error("Persona prompt cannot be empty");
      }
      const idx = state.personas.findIndex((p) => p.id === id);
      if (idx === -1) {
        throw new Error(`Persona ${id} not found`);
      }
      const updated = {
        ...state.personas[idx],
        name,
        prompt,
        updated_at: nowIso(),
      };
      state.personas[idx] = updated;
      return updated;
    },

    list_atlassian_projects: () => state.jiraProjects,

    list_atlassian_issue_types: (args) => {
      const key = String(args?.projectKey ?? "").trim();
      return state.jiraIssueTypesByProject[key] ?? [];
    },

    generate_issue_draft: (args) => {
      const desc = String(args?.userDescription ?? "").trim();
      const firstLine = desc.split("\n")[0] || "Generated issue";
      const spec = state.issueSpecs.find((s) => s.id === args?.specId);
      if (spec?.split_subtasks) {
        return {
          title: `Draft: ${firstLine}`,
          description: `## Context\n${desc}\n\n## Acceptance Criteria\n- [ ] Works as expected`,
          subtasks: [
            {
              title: `Backend: ${firstLine}`,
              description: `## Backend Scope\nImplement backend support for ${firstLine}.`,
            },
            {
              title: `Frontend: ${firstLine}`,
              description: `## Frontend Scope\nImplement UI support for ${firstLine}.`,
            },
          ],
        };
      }
      return {
        title: `Draft: ${firstLine}`,
        description: `## Context\n${desc}\n\n## Acceptance Criteria\n- [ ] Works as expected`,
      };
    },

    cancel_issue_draft: () => true,

    refine_issue_draft: (args) => {
      const currentTitle = String(args?.currentTitle ?? "").trim();
      const currentDescription = String(args?.currentDescription ?? "");
      const feedback = String(args?.feedback ?? "").trim();
      const prevTitle = String(args?.previousDraft?.title ?? "").trim();
      const prevDesc = String(args?.previousDraft?.description ?? "");
      if (feedback) {
        return {
          needs_refinement: true,
          title: `${prevTitle || currentTitle} (Updated)`,
          description: `${prevDesc || currentDescription}\n\n## Feedback Applied\n${feedback}`,
        };
      }
      return {
        needs_refinement: true,
        title: `Refined: ${currentTitle}`,
        description: `## Refined Context\n${currentDescription}\n\n## Codebase Check\n- Aligned with latest implementation`,
      };
    },

    update_atlassian_issue_content: (args) => {
      const key = String(args?.issueKey ?? "").trim();
      const summary = String(args?.summary ?? "").trim();
      const description = String(args?.description ?? "");
      const baseUrl = (
        state.atlassianStatus?.tenant_url ?? "https://acme.atlassian.net"
      ).replace(/\/+$/, "");
      const url = `${baseUrl}/browse/${key}`;
      const existing = state.jiraIssues.find((i) => i.key === key);
      if (existing) {
        existing.summary = summary;
        existing.description = description;
      }
      if (state.jiraIssueDetails[key]) {
        state.jiraIssueDetails[key] = {
          ...state.jiraIssueDetails[key],
          summary,
          description,
        };
      }
      return { key, summary, url };
    },

    create_atlassian_issue: (args) => {
      const num = state.nextIds.createdIssue++;
      const key = `${args?.projectKey ?? "ENG"}-${num}`;
      const baseUrl =
        state.atlassianStatus?.tenant_url ?? "https://acme.atlassian.net";
      return {
        key,
        id: String(10000 + num),
        summary: String(args?.summary ?? ""),
        url: `${baseUrl.replace(/\/+$/, "")}/browse/${key}`,
      };
    },

    create_atlassian_issue_with_subtasks: (args) => {
      const mainNum = state.nextIds.createdIssue++;
      const projectKey = args?.projectKey ?? "ENG";
      const baseUrl = (
        state.atlassianStatus?.tenant_url ?? "https://acme.atlassian.net"
      ).replace(/\/+$/, "");
      const mainKey = `${projectKey}-${mainNum}`;
      const main_issue = {
        key: mainKey,
        id: String(10000 + mainNum),
        summary: String(args?.summary ?? ""),
        url: `${baseUrl}/browse/${mainKey}`,
      };
      const subtasks = (args?.subtasks ?? []).map((sub) => {
        const subNum = state.nextIds.createdIssue++;
        const subKey = `${projectKey}-${subNum}`;
        return {
          key: subKey,
          id: String(10000 + subNum),
          summary: String(sub?.title ?? ""),
          url: `${baseUrl}/browse/${subKey}`,
        };
      });
      return { main_issue, subtasks, failed_subtasks: [] };
    },

    create_github_issue: (args) => {
      const num = state.nextIds.createdIssue++;
      const repo = `${args?.owner ?? "acme"}/${args?.repo ?? "web"}`;
      const created = {
        number: num,
        key: `#${num}`,
        repo,
        summary: String(args?.title ?? ""),
        title: String(args?.title ?? ""),
        status: "open",
        priority: null,
        issue_type: null,
        assignee: null,
        reporter: "maintainer",
        labels: Array.isArray(args?.labels) ? [...args.labels] : [],
        description: String(args?.body ?? ""),
        comments: [],
        updated: new Date().toISOString(),
        url: `https://github.com/${repo}/issues/${num}`,
      };
      state.githubIssues.unshift(created);
      return {
        number: created.number,
        key: created.key,
        repo: created.repo,
        title: created.title,
        url: created.url,
      };
    },

    update_github_issue_content: (args) => {
      const owner = String(args?.owner ?? "acme").trim();
      const repoName = String(args?.repo ?? "web").trim();
      const repo = `${owner}/${repoName}`;
      const number = Number(args?.issueNumber);
      const title = String(args?.title ?? "").trim();
      const body = String(args?.body ?? "");
      const url = `https://github.com/${repo}/issues/${number}`;
      const existing = state.githubIssues.find(
        (i) => i.repo === repo && i.number === number,
      );
      if (existing) {
        existing.summary = title;
        existing.title = title;
        existing.description = body;
      }
      const detailKey = `${repo}#${number}`;
      if (state.githubIssueDetails[detailKey]) {
        state.githubIssueDetails[detailKey] = {
          ...state.githubIssueDetails[detailKey],
          summary: title,
          description: body,
        };
      }
      return {
        number,
        key: `#${number}`,
        repo,
        title,
        url,
      };
    },

    create_github_issue_with_subtasks: (args) => {
      const mainNum = state.nextIds.createdIssue++;
      const repo = `${args?.owner ?? "acme"}/${args?.repo ?? "web"}`;
      const labels = Array.isArray(args?.labels) ? [...args.labels] : [];
      const mainCreated = {
        id: 100000 + mainNum,
        number: mainNum,
        key: `#${mainNum}`,
        repo,
        summary: String(args?.title ?? ""),
        title: String(args?.title ?? ""),
        status: "open",
        priority: null,
        issue_type: null,
        assignee: null,
        reporter: "maintainer",
        labels,
        description: String(args?.body ?? ""),
        comments: [],
        updated: new Date().toISOString(),
        url: `https://github.com/${repo}/issues/${mainNum}`,
      };
      state.githubIssues.unshift(mainCreated);
      const subtasks = (args?.subtasks ?? []).map((sub) => {
        const subNum = state.nextIds.createdIssue++;
        const subCreated = {
          id: 100000 + subNum,
          number: subNum,
          key: `#${subNum}`,
          repo,
          summary: String(sub?.title ?? ""),
          title: String(sub?.title ?? ""),
          status: "open",
          priority: null,
          issue_type: null,
          assignee: null,
          reporter: "maintainer",
          labels,
          description: String(sub?.description ?? ""),
          comments: [],
          updated: new Date().toISOString(),
          url: `https://github.com/${repo}/issues/${subNum}`,
        };
        state.githubIssues.unshift(subCreated);
        return {
          id: subCreated.id,
          number: subCreated.number,
          key: subCreated.key,
          repo: subCreated.repo,
          title: subCreated.title,
          url: subCreated.url,
        };
      });
      return {
        main_issue: {
          id: mainCreated.id,
          number: mainCreated.number,
          key: mainCreated.key,
          repo: mainCreated.repo,
          title: mainCreated.title,
          url: mainCreated.url,
        },
        subtasks,
        failed_subtasks: [],
      };
    },
  };

  async function resolveOverride(cmd, args) {
    if (!overrides.has(cmd)) return { matched: false };
    const spec = overrides.get(cmd);
    if (typeof spec === "function") {
      return { matched: true, value: await spec(clone(args ?? {}), state) };
    }
    if (spec && Array.isArray(spec.sequence)) {
      if (spec.sequence.length === 0) {
        overrides.delete(cmd);
        return { matched: false };
      }
      const nextItem = spec.sequence.shift();
      if (spec.sequence.length === 0) {
        overrides.delete(cmd);
      }
      if (nextItem && typeof nextItem === "object" && "error" in nextItem) {
        throw new Error(String(nextItem.error));
      }
      if (nextItem && typeof nextItem === "object" && "result" in nextItem) {
        return { matched: true, value: clone(nextItem.result) };
      }
      return { matched: true, value: clone(nextItem) };
    }
    if (spec?.once) {
      overrides.delete(cmd);
    }
    if (spec && "error" in spec) {
      throw new Error(String(spec.error));
    }
    if (spec && "result" in spec) {
      return { matched: true, value: clone(spec.result) };
    }
    return { matched: true, value: clone(spec) };
  }

  async function invoke(cmd, args = {}) {
    const clonedArgs = clone(args ?? {});
    try {
      let result;
      const overrideResult = await resolveOverride(cmd, clonedArgs);
      if (overrideResult.matched) {
        result = overrideResult.value;
      } else if (Object.hasOwn(commandHandlers, cmd)) {
        result = await commandHandlers[cmd](clonedArgs);
      } else {
        throw new Error(`Unmocked Tauri command: ${cmd}`);
      }

      calls.push({
        cmd,
        args: clonedArgs,
        timestamp: Date.now(),
        ok: true,
        error: null,
      });
      return clone(result);
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : String(err ?? "Unknown error");
      calls.push({
        cmd,
        args: clonedArgs,
        timestamp: Date.now(),
        ok: false,
        error: errorMessage,
      });
      throw errorMessage;
    }
  }

  globalThis.isTauri = true;
  globalThis.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback,
    unregisterCallback,
    runCallback,
    callbacks,
    convertFileSrc: (filePath, protocol = "asset") =>
      `${protocol}://localhost/${encodeURIComponent(filePath)}`,
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
  };

  globalThis.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener,
  };

  globalThis.__SF_E2E__ = {
    seed(nextSeed = {}) {
      state = buildInitialState(nextSeed);
      return clone(state);
    },
    emit(eventName, payload) {
      if (eventName === "llm-download-progress" && payload?.modelId) {
        const model = state.llmModels.find((m) => m.id === payload.modelId);
        if (model) {
          if (payload.status === "completed") {
            model.status = "installed";
            model.installedBytes =
              payload.totalBytes || model.expectedSizeBytes;
            model.downloadedBytes = model.installedBytes;
          } else if (
            payload.status === "cancelled" ||
            payload.status === "error"
          ) {
            model.status = "not_installed";
            model.installedBytes = null;
            model.downloadedBytes = 0;
          } else if (payload.status === "downloading") {
            model.status = "downloading";
            model.downloadedBytes = payload.downloadedBytes ?? 0;
          }
        }
      }
      emitEvent(eventName, payload);
    },
    getCalls(cmdFilter) {
      const filtered = cmdFilter
        ? calls.filter((entry) => entry.cmd === cmdFilter)
        : calls;
      return clone(filtered);
    },
    clearCalls() {
      calls.length = 0;
    },
    failCommand(cmd, message, options = {}) {
      overrides.set(cmd, {
        error: message,
        once: Boolean(options?.once),
      });
    },
    overrideCommand(cmd, specOrFn) {
      if (
        specOrFn &&
        typeof specOrFn === "object" &&
        typeof specOrFn.__fnSource === "string"
      ) {
        const fn = new globalThis.Function(`return (${specOrFn.__fnSource})`)();
        overrides.set(cmd, fn);
        return;
      }
      overrides.set(cmd, clone(specOrFn));
    },
    clearOverrides(cmd) {
      if (cmd) {
        overrides.delete(cmd);
      } else {
        overrides.clear();
      }
    },
    setDialogResult(value) {
      state.dialogResult = clone(value);
    },
    getState() {
      return clone(state);
    },
  };
}

async function runOrQueueInit(page, fn, arg) {
  const hasBridge = await page
    .evaluate(() => Boolean(globalThis.__SF_E2E__))
    .catch(() => false);
  if (hasBridge) {
    return page.evaluate(fn, arg);
  }
  await page.addInitScript(fn, arg);
  return undefined;
}

export async function installTauriMock(page, initialSeed = {}) {
  await page.addInitScript(tauriMockInitScript, initialSeed);
}

export async function seedState(page, state = {}) {
  return runOrQueueInit(
    page,
    (nextState) => {
      globalThis.__SF_E2E__.seed(nextState);
    },
    state,
  );
}

export async function emitTauriEvent(page, eventName, payload) {
  await page.evaluate(
    ({ name, data }) => {
      globalThis.__SF_E2E__.emit(name, data);
    },
    { name: eventName, data: payload },
  );
}

export async function getCalls(page, cmd) {
  return page.evaluate((cmdFilter) => {
    return globalThis.__SF_E2E__.getCalls(cmdFilter);
  }, cmd);
}

export async function clearCalls(page) {
  await page.evaluate(() => {
    globalThis.__SF_E2E__.clearCalls();
  });
}

export async function failCommand(page, cmd, message, options = {}) {
  await runOrQueueInit(
    page,
    ({ targetCmd, errMsg, opts }) => {
      globalThis.__SF_E2E__.failCommand(targetCmd, errMsg, opts);
    },
    { targetCmd: cmd, errMsg: message, opts: options },
  );
}

export async function overrideCommand(page, cmd, specOrFn) {
  const serialized =
    typeof specOrFn === "function"
      ? { __fnSource: specOrFn.toString() }
      : specOrFn;
  await runOrQueueInit(
    page,
    ({ targetCmd, spec }) => {
      globalThis.__SF_E2E__.overrideCommand(targetCmd, spec);
    },
    { targetCmd: cmd, spec: serialized },
  );
}

export async function clearOverrides(page, cmd) {
  await runOrQueueInit(
    page,
    (targetCmd) => {
      globalThis.__SF_E2E__.clearOverrides(targetCmd);
    },
    cmd,
  );
}

export async function setDialogResult(page, value) {
  await runOrQueueInit(
    page,
    (dialogValue) => {
      globalThis.__SF_E2E__.setDialogResult(dialogValue);
    },
    value,
  );
}

export async function getMockState(page) {
  return page.evaluate(() => globalThis.__SF_E2E__.getState());
}
