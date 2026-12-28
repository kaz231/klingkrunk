import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { expect, test as baseTest } from "@playwright/test";
import { AppPage } from "../pages/AppPage.js";

const DEFAULT_TIMESTAMP = "2026-11-28T10:00:00Z";
const DEFAULT_PORT = 4173;
const HELPER_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIST_ROOT = path.resolve(HELPER_DIR, "../../../dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

const installedRouteTargets = new WeakSet();

function resolvePort(rawValue, fallback = DEFAULT_PORT) {
  if (rawValue === undefined || rawValue === null) return fallback;
  const trimmed = String(rawValue).trim();
  if (trimmed === "") return fallback;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid PLAYWRIGHT_PORT "${rawValue}": expected integer 1..65535`,
    );
  }
  const port = Number(trimmed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid PLAYWRIGHT_PORT "${rawValue}": must be between 1 and 65535`,
    );
  }
  return port;
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

function isWithinRoot(targetPath, rootPath) {
  return targetPath === rootPath || targetPath.startsWith(rootPath + path.sep);
}

export async function installSandboxDistRoute(pageOrContext, options = {}) {
  if (process.env.PLAYWRIGHT_SANDBOX_STATIC !== "1") {
    return false;
  }
  if (installedRouteTargets.has(pageOrContext)) {
    return true;
  }

  const port = resolvePort(
    options.port ?? process.env.PLAYWRIGHT_PORT,
    DEFAULT_PORT,
  );
  const distRoot = path.resolve(options.distDir ?? DEFAULT_DIST_ROOT);
  const indexHtmlPath = path.join(distRoot, "index.html");

  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(
      `Missing compiled frontend bundle at "${indexHtmlPath}". Run "pnpm build" before executing Playwright with PLAYWRIGHT_SANDBOX_STATIC=1.`,
    );
  }

  const realDistRoot = fs.realpathSync(distRoot);
  const realIndexHtmlPath = fs.realpathSync(indexHtmlPath);

  await pageOrContext.route(`http://127.0.0.1:${port}/**`, async (route) => {
    const request = route.request();
    const rawUrl = request.url();
    const schemeSep = rawUrl.indexOf("://");
    let rawPathname = "";
    if (schemeSep >= 0) {
      const afterScheme = rawUrl.slice(schemeSep + 3);
      const pathStart = afterScheme.indexOf("/");
      if (pathStart >= 0) {
        const afterAuthority = afterScheme.slice(pathStart);
        rawPathname = afterAuthority.split(/[?#]/, 1)[0];
      }
    }

    let decodedRawPathname;
    try {
      decodedRawPathname = decodeURIComponent(rawPathname);
    } catch {
      await route.fulfill({
        status: 400,
        contentType: "text/plain; charset=utf-8",
        body: "Bad Request",
      });
      return;
    }

    if (
      decodedRawPathname.includes("\0") ||
      decodedRawPathname
        .split(/[\\/]/)
        .filter(Boolean)
        .some((segment) => segment === "..")
    ) {
      await route.fulfill({
        status: 403,
        contentType: "text/plain; charset=utf-8",
        body: "Forbidden",
      });
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      await route.fulfill({
        status: 400,
        contentType: "text/plain; charset=utf-8",
        body: "Bad Request",
      });
      return;
    }

    let decodedPathname;
    try {
      decodedPathname = decodeURIComponent(parsedUrl.pathname);
    } catch {
      await route.fulfill({
        status: 400,
        contentType: "text/plain; charset=utf-8",
        body: "Bad Request",
      });
      return;
    }

    if (decodedPathname.includes("\0")) {
      await route.fulfill({
        status: 403,
        contentType: "text/plain; charset=utf-8",
        body: "Forbidden",
      });
      return;
    }

    const segments = decodedPathname.split("/").filter(Boolean);
    if (segments.some((segment) => segment === "..")) {
      await route.fulfill({
        status: 403,
        contentType: "text/plain; charset=utf-8",
        body: "Forbidden",
      });
      return;
    }

    const relativePath = segments.join("/");
    let candidatePath =
      relativePath === ""
        ? realIndexHtmlPath
        : path.resolve(realDistRoot, relativePath);

    if (!isWithinRoot(candidatePath, realDistRoot)) {
      await route.fulfill({
        status: 403,
        contentType: "text/plain; charset=utf-8",
        body: "Forbidden",
      });
      return;
    }

    if (fs.existsSync(candidatePath)) {
      let realTarget = fs.realpathSync(candidatePath);
      if (!isWithinRoot(realTarget, realDistRoot)) {
        await route.fulfill({
          status: 403,
          contentType: "text/plain; charset=utf-8",
          body: "Forbidden",
        });
        return;
      }

      let stat = fs.statSync(realTarget);
      if (stat.isDirectory()) {
        const dirIndex = path.join(realTarget, "index.html");
        if (fs.existsSync(dirIndex)) {
          realTarget = fs.realpathSync(dirIndex);
          if (!isWithinRoot(realTarget, realDistRoot)) {
            await route.fulfill({
              status: 403,
              contentType: "text/plain; charset=utf-8",
              body: "Forbidden",
            });
            return;
          }
          stat = fs.statSync(realTarget);
        }
      }

      if (stat.isFile()) {
        await route.fulfill({
          status: 200,
          contentType: getContentType(realTarget),
          body: fs.readFileSync(realTarget),
        });
        return;
      }
    }

    const hasExtension = path.posix.extname(relativePath) !== "";
    const isAssetPath =
      relativePath === "assets" || relativePath.startsWith("assets/");
    if (
      request.resourceType() === "document" &&
      !hasExtension &&
      !isAssetPath
    ) {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: fs.readFileSync(realIndexHtmlPath),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: "text/plain; charset=utf-8",
      body: "Not Found",
    });
  });

  installedRouteTargets.add(pageOrContext);
  return true;
}

export function attachErrorGuards(page) {
  const errors = [];
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

export const test = baseTest.extend({
  page: async ({ page }, use) => {
    await installSandboxDistRoute(page);
    await use(page);
  },
  app: async ({ page }, use) => {
    const errors = attachErrorGuards(page);
    const app = new AppPage(page);
    await use(app);
    const relevant = app._consoleErrorsAllowed
      ? errors.filter((e) => e.startsWith("pageerror:"))
      : errors;
    expect(relevant).toEqual([]);
  },
  openAppPage: async ({ context }, use) => {
    const opened = [];
    const factory = async () => {
      const page = await context.newPage();
      await installSandboxDistRoute(page);
      const errors = attachErrorGuards(page);
      const app = new AppPage(page);
      opened.push({ page, app, errors });
      return app;
    };
    await use(factory);
    for (const entry of opened) {
      if (!entry.page.isClosed()) {
        await entry.page.close();
      }
      const relevant = entry.app._consoleErrorsAllowed
        ? entry.errors.filter((e) => e.startsWith("pageerror:"))
        : entry.errors;
      expect(relevant).toEqual([]);
    }
  },
});

export { expect };

export function createUnifiedDiff(options = {}) {
  const { extraLines = 0 } = options;
  const extraHunkLines =
    extraLines > 0
      ? Array.from(
          { length: extraLines },
          (_, index) =>
            `+export const generatedLine${index + 1} = ${index + 1};`,
        ).join("\n")
      : "";

  const extraHunk =
    extraLines > 0
      ? `\n@@ -50,2 +50,${2 + extraLines} @@\n const footer = true;\n${extraHunkLines}\n return footer;`
      : "";

  return [
    "diff --git a/src/lib/authRedirect.js b/src/lib/authRedirect.js",
    "new file mode 100644",
    "index 0000000..1a2b3c4",
    "--- /dev/null",
    "+++ b/src/lib/authRedirect.js",
    "@@ -0,0 +1,5 @@",
    "+export function preserveQueryParams(url, search) {",
    "+  if (!search) return url;",
    "+  const parsed = new URL(url);",
    "+  return `${parsed.origin}${parsed.pathname}${search}`;",
    "+}",
    "diff --git a/src/auth.js b/src/auth.js",
    "index 1111111..2222222 100644",
    "--- a/src/auth.js",
    "+++ b/src/auth.js",
    "@@ -10,4 +10,5 @@ export function handleCallback(req) {",
    "   const nextUrl = req.target;",
    "-  return redirectTo(nextUrl);",
    "+  const target = preserveQueryParams(nextUrl, req.search);",
    "+  return redirectTo(target);",
    " }",
    "@@ -28,3 +29,4 @@ export function validateRedirect(target) {",
    "   if (!target) return false;",
    "+  if (target.startsWith('//')) return false;",
    "   return true;" + extraHunk,
    "diff --git a/src/legacyAuth.js b/src/legacyAuth.js",
    "deleted file mode 100644",
    "index 3333333..0000000",
    "--- a/src/legacyAuth.js",
    "+++ /dev/null",
    "@@ -1,3 +0,0 @@",
    "-export function deprecatedRedirect() {",
    "-  return '/';",
    "-}",
    "diff --git a/src/oldSession.js b/src/sessionStore.js",
    "similarity index 92%",
    "rename from src/oldSession.js",
    "rename to src/sessionStore.js",
    "index 4444444..5555555 100644",
    "--- a/src/oldSession.js",
    "+++ b/src/sessionStore.js",
    "@@ -1,3 +1,3 @@",
    " export function getSessionKey() {",
    "-  return 'old-session';",
    "+  return 'sf-session';",
    " }",
  ].join("\n");
}

export function createProject(overrides = {}) {
  return {
    id: 1,
    name: "klingkrunk",
    path: "/Users/dev/Projects/klingkrunk",
    issue_source: "jira",
    jira_jql: null,
    github_connector_id: null,
    slack_connector_id: null,
    updated_at: DEFAULT_TIMESTAMP,
    created_at: DEFAULT_TIMESTAMP,
    ...overrides,
  };
}

export function createGitInfo(overrides = {}) {
  return {
    is_repo: true,
    branch: "main",
    is_detached: false,
    ...overrides,
  };
}

export function createProjectTechnologies(overrides = {}) {
  const defaultJavascript = {
    detected: true,
    primary_package_manager: "pnpm",
    packages: [
      {
        cwd: ".",
        name: "klingkrunk",
        package_manager: "pnpm",
        scripts: [
          { name: "test", command: "vitest run" },
          { name: "build", command: "vite build" },
          { name: "lint", command: "eslint --max-warnings=0 ." },
        ],
      },
    ],
    install_targets: [
      {
        cwd: ".",
        name: "klingkrunk",
        package_manager: "pnpm",
      },
    ],
  };

  if (overrides.javascript === null) {
    return {
      javascript: null,
      go: overrides.go ?? null,
    };
  }

  return {
    javascript: {
      ...defaultJavascript,
      ...(overrides.javascript ?? {}),
    },
    go: overrides.go ?? null,
  };
}

export function createCodingAgents(
  agents = [
    {
      id: "claude",
      name: "Claude Code",
      path: "/opt/homebrew/bin/claude",
    },
  ],
) {
  return agents.map((agent) => ({ ...agent }));
}

function convertLegacyStepsToGraph(workflowId, rawSteps = []) {
  let nextId = workflowId * 1000 + 1;
  const makeNode = (nodeKey, nodeType, step = {}) => ({
    id: step.id ?? nextId++,
    workflow_id: workflowId,
    node_key: nodeKey,
    node_type: nodeType,
    label: step.label ?? null,
    command: step.command ?? "",
    loop_group_key: step.loop_group_key ?? null,
    start_config: nodeType === "start" ? {} : null,
    end_config: nodeType === "end" ? {} : null,
    config: step.config ?? null,
    github_config: step.github_config ?? null,
    commit_push_config: step.commit_push_config ?? null,
    create_pr_config: step.create_pr_config ?? null,
    update_pr_description_config: step.update_pr_description_config ?? null,
    js_script_config: step.js_script_config ?? null,
    js_install_config: step.js_install_config ?? null,
    makefile_config: step.makefile_config ?? null,
    slack_notification: step.slack_notification ?? null,
    issue_update: step.issue_update ?? null,
    retry_limit: step.retry_limit ?? null,
  });

  const nodes = [makeNode("start", "start")];
  const edges = [];
  const loopGroups = [];
  let edgeOrder = 0;
  let prevKey = "start";

  rawSteps.forEach((step, idx) => {
    const nodeKey = `step_${idx + 1}`;
    const failureSteps = Array.isArray(step.failure_sub_workflow)
      ? step.failure_sub_workflow
      : [];
    const loopGroupKey = failureSteps.length > 0 ? `loop_${nodeKey}` : null;
    nodes.push(
      makeNode(nodeKey, step.step_type, {
        ...step,
        loop_group_key: loopGroupKey,
      }),
    );
    edges.push({
      id: nextId++,
      workflow_id: workflowId,
      source_node_key: prevKey,
      event: "completed",
      target_node_key: nodeKey,
      edge_order: edgeOrder++,
    });
    if (loopGroupKey) {
      loopGroups.push({
        id: nextId++,
        workflow_id: workflowId,
        group_key: loopGroupKey,
        label: step.label ?? null,
        iteration_limit: step.retry_limit ?? 3,
        entry_node_key: nodeKey,
      });
      let failPrev = nodeKey;
      let failEvent = "failed";
      failureSteps.forEach((sub, subIdx) => {
        const subKey = `${nodeKey}_failure_${subIdx + 1}`;
        nodes.push(
          makeNode(subKey, sub.step_type, {
            ...sub,
            loop_group_key: loopGroupKey,
          }),
        );
        edges.push({
          id: nextId++,
          workflow_id: workflowId,
          source_node_key: failPrev,
          event: failEvent,
          target_node_key: subKey,
          edge_order: edgeOrder++,
        });
        failPrev = subKey;
        failEvent = "completed";
      });
      edges.push({
        id: nextId++,
        workflow_id: workflowId,
        source_node_key: failPrev,
        event: "completed",
        target_node_key: nodeKey,
        edge_order: edgeOrder++,
      });
    }
    prevKey = nodeKey;
  });

  nodes.push(makeNode("end", "end"));
  edges.push({
    id: nextId++,
    workflow_id: workflowId,
    source_node_key: prevKey,
    event: "completed",
    target_node_key: "end",
    edge_order: edgeOrder++,
  });

  return { nodes, edges, loop_groups: loopGroups };
}

export function createWorkflow(overrides = {}) {
  const workflowId = overrides.id ?? 1;
  const projectId = overrides.project_id ?? 1;
  const { steps: overrideSteps, ...restOverrides } = overrides;
  const defaultSteps = [
    {
      id: 101,
      workflow_id: workflowId,
      step_order: 0,
      step_type: "script",
      label: "Lint",
      command: "pnpm lint",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: null,
      slack_notification: {
        channel_id: "C0123456789",
        message_template: "✅ *{step_label}* done for `{issue_key}`",
      },
    },
    {
      id: 102,
      workflow_id: workflowId,
      step_order: 1,
      step_type: "js_install",
      label: "Install dependencies",
      command: "pnpm install --frozen-lockfile",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: {
        package_manager: "pnpm",
        cwd: ".",
        args: "--frozen-lockfile",
      },
      makefile_config: null,
      slack_notification: null,
    },
    {
      id: 103,
      workflow_id: workflowId,
      step_order: 2,
      step_type: "js_script",
      label: "Run tests",
      command: "pnpm run test",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_install_config: null,
      js_script_config: {
        package_manager: "pnpm",
        script: "test",
        cwd: ".",
        args: "",
      },
      makefile_config: null,
      slack_notification: null,
    },
    {
      id: 104,
      workflow_id: workflowId,
      step_order: 3,
      step_type: "ai_agent",
      label: "Implement ticket",
      command: "claude: Implement {key}",
      config: {
        agent: "claude",
        model: "sonnet",
        effort: "high",
        permission_mode: "acceptEdits",
        interactive: false,
        prompt: "Implement {key}: {title}\n{description}",
      },
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: null,
      slack_notification: null,
    },
    {
      id: 105,
      workflow_id: workflowId,
      step_order: 4,
      step_type: "github_mcp",
      label: "Comment on issue",
      command: "github_mcp: add_issue_comment",
      config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      github_config: {
        tool: "add_issue_comment",
        owner: "acme",
        repo: "klingkrunk",
        title: null,
        body: "Automated update for {key}",
        head: null,
        base: null,
        draft: null,
        pull_number: null,
        issue_number: 42,
        event: null,
        workflow_id: null,
        ref_name: null,
        run_id: null,
        job_id: null,
        extra_args_json: null,
      },
      slack_notification: null,
    },
    {
      id: 106,
      workflow_id: workflowId,
      step_order: 5,
      step_type: "commit_push",
      label: "Commit & Push",
      command: "commit_push: {issue_key}: {ai_summary}",
      config: null,
      github_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      commit_push_config: {
        message_template: "{issue_key}: {ai_summary}",
        summary_prompt: "Write a concise commit summary.",
        agent: "local",
        model: "qwen3-4b-instruct-2507",
        effort: null,
      },
      slack_notification: null,
    },
    {
      id: 107,
      workflow_id: workflowId,
      step_order: 6,
      step_type: "create_pull_request",
      label: "Open Pull Request",
      command: "create_pull_request: main",
      config: null,
      github_config: null,
      commit_push_config: null,
      js_script_config: null,
      js_install_config: null,
      create_pr_config: {
        template_path: ".github/pull_request_template.md",
        custom_template: "",
        prompt: "Generate PR title and body.",
        agent: "local",
        model: "qwen3-4b-instruct-2507",
        effort: null,
        base_branch: "main",
        draft: false,
      },
      slack_notification: null,
    },
  ];

  const graph =
    restOverrides.nodes !== undefined
      ? {
          nodes: restOverrides.nodes,
          edges: restOverrides.edges ?? [],
          loop_groups: restOverrides.loop_groups ?? [],
        }
      : convertLegacyStepsToGraph(workflowId, overrideSteps ?? defaultSteps);

  return {
    id: workflowId,
    project_id: projectId,
    name: "Full Delivery Pipeline",
    is_default: true,
    branch_template: "feat/{key}-{title}",
    base_branch: "main",
    ...graph,
    updated_at: DEFAULT_TIMESTAMP,
    created_at: DEFAULT_TIMESTAMP,
    ...restOverrides,
  };
}

export function createJiraIssue(overrides = {}) {
  return {
    key: "SF-101",
    summary: "Fix authentication redirect",
    status: "In Progress",
    priority: "High",
    issue_type: "Bug",
    assignee: "Ada Lovelace",
    updated: "2026-11-28T09:00:00Z",
    url: "https://acme.atlassian.net/browse/SF-101",
    ...overrides,
  };
}

export function createJiraIssueDetail(overrides = {}) {
  const summary = createJiraIssue(overrides);
  return {
    ...summary,
    reporter: "Grace Hopper",
    labels: ["auth", "p1"],
    created: "2026-11-27T12:00:00Z",
    description: "## Context\nRedirect drops query params.",
    comments: [
      {
        author: "Grace Hopper",
        created: "2026-11-28T08:00:00Z",
        body: "Reproduced on macOS.",
      },
    ],
    ...overrides,
  };
}

export function createGithubIssue(overrides = {}) {
  const number = overrides.number ?? 42;
  const repo = overrides.repo ?? "acme/klingkrunk";
  return {
    key: `#${number}`,
    number,
    repo,
    summary: "Add OAuth retry backoff",
    status: "open",
    priority: null,
    issue_type: "enhancement",
    assignee: "octocat",
    labels: ["enhancement", "backend"],
    updated: "2026-11-28T09:00:00Z",
    url: `https://github.com/${repo}/issues/${number}`,
    ...overrides,
  };
}

export function createGithubIssueDetail(overrides = {}) {
  const summary = createGithubIssue(overrides);
  return {
    ...summary,
    reporter: "maintainer",
    created: "2026-11-27T10:00:00Z",
    description: "Need exponential backoff for **429** responses.",
    comments: [
      {
        author: "maintainer",
        created: "2026-11-28T08:30:00Z",
        body: "Please include unit tests.",
      },
    ],
    ...overrides,
  };
}

export function createTask(overrides = {}) {
  return {
    id: 1,
    project_id: 1,
    project_name: "klingkrunk",
    project_path: "/Users/dev/Projects/klingkrunk",
    issue_provider: "jira",
    issue_repo: null,
    issue_key: "SF-101",
    issue_summary: "Fix authentication redirect",
    issue_status: "In Progress",
    issue_priority: "High",
    issue_type: "Bug",
    issue_assignee: "Ada Lovelace",
    issue_description: "## Context\nRedirect drops query params.",
    issue_url: "https://acme.atlassian.net/browse/SF-101",
    worktree_name: "feat-SF-101-fix-auth-redirect",
    worktree_path:
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    additional_context: null,
    pr_url: "https://github.com/acme/klingkrunk/pull/88",
    archived_at: null,
    updated_at: "2026-11-28T10:05:00Z",
    created_at: DEFAULT_TIMESTAMP,
    has_in_progress_step: false,
    ...overrides,
  };
}

export function createTaskSteps(taskId = 1, overrides = {}) {
  if (Array.isArray(overrides)) {
    return overrides.map((step, index) => ({
      id: 10 + index,
      task_id: taskId,
      step_key: `workflow_step_${index + 1}`,
      step_type: "script",
      title: `Step ${index + 1}`,
      status: "completed",
      subtitle: null,
      logs: "",
      config_json: null,
      started_at: DEFAULT_TIMESTAMP,
      completed_at: "2026-11-28T10:01:00Z",
      created_at: DEFAULT_TIMESTAMP,
      ...step,
    }));
  }

  return [
    {
      id: 10,
      task_id: taskId,
      step_key: "worktree_created",
      step_type: "worktree",
      title: "Worktree created",
      status: "completed",
      subtitle: "feat/SF-101-fix-auth-redirect",
      logs: "",
      config_json: null,
      started_at: "2026-11-28T10:00:00Z",
      completed_at: "2026-11-28T10:00:05Z",
      created_at: "2026-11-28T10:00:00Z",
      ...(overrides.worktree_created ?? {}),
    },
    {
      id: 11,
      task_id: taskId,
      step_key: "workflow_step_1",
      step_type: "ai_agent",
      title: "Implement ticket",
      status: "completed",
      subtitle: "Claude Code · sonnet",
      logs: "Analyzing repository...\nUpdated auth.js\nDone.\n",
      config_json: null,
      started_at: "2026-11-28T10:01:00Z",
      completed_at: "2026-11-28T10:02:30Z",
      created_at: "2026-11-28T10:00:05Z",
      ...(overrides.workflow_step_1 ?? {}),
    },
    {
      id: 12,
      task_id: taskId,
      step_key: "workflow_step_1_notify",
      step_type: "slack_notification",
      title: "Slack notification",
      status: "completed",
      subtitle: "#eng-builds",
      logs: "Posted notification to #eng-builds",
      config_json: globalThis.JSON.stringify({
        channel_id: "C0123456789",
        workspace_name: "Acme Eng",
        message_template: "✅ *{step_label}* done for `{issue_key}`",
        sent_message: "✅ *Implement ticket* done for `SF-101`",
      }),
      started_at: "2026-11-28T10:02:30Z",
      completed_at: "2026-11-28T10:02:32Z",
      created_at: "2026-11-28T10:00:05Z",
      ...(overrides.workflow_step_1_notify ?? {}),
    },
    {
      id: 13,
      task_id: taskId,
      step_key: "workflow_step_2",
      step_type: "create_pull_request",
      title: "Open Pull Request",
      status: "completed",
      subtitle: "Pull Request #88",
      logs: "Created PR #88 against main\n",
      config_json: null,
      started_at: "2026-11-28T10:03:00Z",
      completed_at: "2026-11-28T10:03:30Z",
      created_at: "2026-11-28T10:00:05Z",
      ...(overrides.workflow_step_2 ?? {}),
    },
  ];
}

export function createCommitPushStep(overrides = {}) {
  return {
    id: 14,
    task_id: 1,
    step_key: "workflow_step_3",
    step_type: "commit_push",
    title: "Commit changes",
    status: "completed",
    subtitle: "git commit & push",
    logs: "Committed and pushed changes.\n",
    config_json: null,
    started_at: "2026-11-28T10:02:35Z",
    completed_at: "2026-11-28T10:02:45Z",
    created_at: "2026-11-28T10:00:05Z",
    ...overrides,
  };
}

export function createTelemetry(overrides = {}) {
  return {
    id: 21,
    task_id: 1,
    step_key: "workflow_step_1",
    claude_session_id: "sess-claude-abc123",
    cost_usd: 0.1425,
    skills: [
      { name: "svelte-5", trigger: "invoked", failed: false },
      { name: "playwright-e2e", trigger: "auto", failed: false },
    ],
    mcp_used: true,
    base_commit: "a1b2c3d4",
    diff_snapshot: createUnifiedDiff(),
    updated_at: "2026-11-28T10:02:30Z",
    created_at: "2026-11-28T10:01:05Z",
    ...overrides,
  };
}

export function createPrDetails(overrides = {}) {
  return {
    number: 88,
    title: "SF-101: Fix authentication redirect",
    url: "https://github.com/acme/klingkrunk/pull/88",
    state: "open",
    author: "octocat",
    head_ref: "feat/SF-101-fix-auth-redirect",
    base_ref: "main",
    checks_status: "failed",
    checks: [
      {
        name: "CI / unit-tests",
        status: "passed",
        raw_status: "completed",
        conclusion: "success",
        details_url: "https://github.com/acme/klingkrunk/actions/runs/1",
      },
      {
        name: "CI / unit-tests",
        status: "failed",
        raw_status: "completed",
        conclusion: "failure",
        details_url: "https://github.com/acme/klingkrunk/actions/runs/2",
      },
    ],
    review_status: "approved",
    approvals_count: 1,
    changes_requested_count: 0,
    reviews: [
      {
        id: 501,
        author: "reviewer1",
        state: "APPROVED",
        body: "LGTM!",
        submitted_at: "2026-11-28T10:15:00Z",
        html_url:
          "https://github.com/acme/klingkrunk/pull/88#pullrequestreview-501",
      },
    ],
    comments_count: 2,
    resolved_comments_count: 0,
    review_threads_count: 1,
    comments: [
      {
        id: 601,
        author: "reviewer1",
        body: "Nice catch on query params.",
        created_at: "2026-11-28T10:14:00Z",
        html_url: "https://github.com/acme/klingkrunk/pull/88#issuecomment-601",
        path: null,
        line: null,
        kind: "issue",
        is_resolved: null,
      },
      {
        id: 602,
        author: "reviewer2",
        body: "Consider adding a regression test here.",
        created_at: "2026-11-28T10:16:00Z",
        html_url: "https://github.com/acme/klingkrunk/pull/88#discussion_r602",
        path: "src/auth.js",
        line: 42,
        kind: "review",
        is_resolved: false,
      },
    ],
    ...overrides,
  };
}

export function createAtlassianStatus(overrides = {}) {
  const connected = overrides.status !== "disconnected";
  return {
    id: "atlassian",
    provider: "atlassian",
    endpoint: "https://mcp.atlassian.com/v2/mcp",
    status: "connected",
    account_name: connected ? "Ada Lovelace" : null,
    account_email: connected ? "ada@acme.dev" : null,
    tenant_id: connected ? "t-1" : null,
    tenant_name: connected ? "Acme" : null,
    tenant_url: connected ? "https://acme.atlassian.net" : null,
    sites: connected
      ? [{ id: "s-1", name: "Acme", url: "https://acme.atlassian.net" }]
      : [],
    has_jira_write_scope: connected,
    last_error: null,
    updated_at: connected ? "2026-11-28T09:00:00Z" : null,
    ...overrides,
  };
}

export function createGithubAccount(overrides = {}) {
  return {
    id: "gh-1",
    provider: "github",
    endpoint: "https://api.githubcopilot.com/mcp",
    status: "connected",
    account_name: "octocat",
    account_email: "octocat@github.com",
    account_id: "1",
    scope: "repo",
    client_id: "Iv1.test",
    assigned_project_count: 1,
    last_error: null,
    updated_at: "2026-11-28T09:00:00Z",
    ...overrides,
  };
}

export function createSlackAccount(overrides = {}) {
  return {
    id: "slack-1",
    provider: "slack",
    endpoint: "https://mcp.slack.com/mcp",
    status: "connected",
    account_name: "ada",
    account_id: "U01",
    workspace_id: "T01",
    workspace_name: "Acme Eng",
    workspace_url: "https://acme.slack.com",
    scope: "chat:write",
    client_id: "slack-cid",
    assigned_project_count: 1,
    last_error: null,
    updated_at: "2026-11-28T09:00:00Z",
    ...overrides,
  };
}

export function createLlmModel(overrides = {}) {
  const status = overrides.status ?? "not_installed";
  const expectedSizeBytes = overrides.expectedSizeBytes ?? 2497281120;
  return {
    id: "qwen3-4b-instruct-2507",
    name: "Qwen3-4B-Instruct-2507",
    description: "Fast local instruction model for branch & commit summaries.",
    filename: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    expectedSizeBytes,
    sha256: "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
    status,
    installedBytes: status === "installed" ? expectedSizeBytes : null,
    downloadedBytes: status === "installed" ? expectedSizeBytes : 0,
    totalBytes: expectedSizeBytes,
    localPath: "/Users/dev/.sfapp/llms/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    ...overrides,
  };
}

export function createLlmUsageLog(overrides = {}) {
  return {
    id: 1,
    modelId: "qwen3-4b-instruct-2507",
    taskType: "branch_title",
    coldLoad: true,
    modelLoadMs: 420,
    inferenceMs: 185,
    totalMs: 605,
    promptChars: 140,
    promptTokens: 38,
    completionTokens: 8,
    outputText: "fix-auth-redirect",
    error: null,
    createdAt: DEFAULT_TIMESTAMP,
    ...overrides,
  };
}

export function createTerminalBacklog(text = "KlingKrunk PTY ready\r\n") {
  return Array.from(new globalThis.TextEncoder().encode(text));
}

export function createEmptySeed(overrides = {}) {
  return {
    projects: [],
    workflows: [],
    tasks: [],
    stepsByTask: {},
    telemetryByTask: {},
    prDetailsByTask: {},
    prDetailsByUrl: {},
    trackedPrStatuses: [],
    prPollStatus: {
      status: "idle",
      completed: 0,
      total: 0,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    },
    gitInfoByPath: {},
    techInfoByPath: {},
    githubRepoByPath: {},
    prTemplatesByProject: {},
    githubWorkflowsByProject: {},
    remoteBranchesByProject: {},
    localBranchesByProject: {},
    pullStatusByProject: {},
    codingAgents: [],
    personas: [],
    atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
    jiraIssues: [],
    jiraIssueDetails: {},
    githubAccounts: [],
    githubIssues: [],
    githubIssueDetails: {},
    slackAccounts: [],
    llmModels: [createLlmModel({ status: "not_installed" })],
    llmUsageLogs: [],
    notifications: { prReady: true, prMerged: true },
    osSettings: { preventSystemSleep: false, preventDisplaySleep: false },
    dirtyTaskIds: [],
    dialogResult: null,
    ...overrides,
  };
}

export function createPopulatedSeed(overrides = {}) {
  const project = createProject({
    id: 1,
    github_connector_id: "gh-1",
    slack_connector_id: "slack-1",
  });
  const workflow = createWorkflow({ id: 1, project_id: project.id });
  const task = createTask({
    id: 1,
    project_id: project.id,
    project_name: project.name,
    project_path: project.path,
  });
  const steps = createTaskSteps(task.id);
  const telemetry = createTelemetry({ task_id: task.id });
  const prDetails = createPrDetails({ url: task.pr_url });
  const jiraIssue = createJiraIssue();
  const jiraIssueDetail = createJiraIssueDetail();
  const githubIssue = createGithubIssue();
  const githubIssueDetail = createGithubIssueDetail();

  return {
    projects: [project],
    workflows: [workflow],
    tasks: [task],
    stepsByTask: { [task.id]: steps },
    telemetryByTask: { [task.id]: [telemetry] },
    prDetailsByTask: { [task.id]: prDetails },
    prDetailsByUrl: { [task.pr_url]: prDetails },
    prPollStatus: {
      status: "idle",
      completed: 0,
      total: 1,
      lastPolledAtMs: 1764324000000,
      rateLimitedUntilMs: null,
    },
    gitInfoByPath: {
      [project.path]: createGitInfo({ branch: "main" }),
      [task.worktree_path]: createGitInfo({
        branch: "feat/SF-101-fix-auth-redirect",
      }),
    },
    techInfoByPath: {
      [project.path]: createProjectTechnologies(),
    },
    githubRepoByPath: {
      [project.path]: ["acme", "klingkrunk"],
    },
    prTemplatesByProject: {
      [project.id]: [
        {
          name: "pull_request_template.md",
          relative_path: ".github/pull_request_template.md",
        },
      ],
    },
    githubWorkflowsByProject: {
      [project.id]: [
        {
          name: "CI",
          filename: "ci.yml",
          relative_path: ".github/workflows/ci.yml",
        },
        {
          name: "Lint & Typecheck",
          filename: "lint.yaml",
          relative_path: ".github/workflows/lint.yaml",
        },
      ],
    },
    remoteBranchesByProject: {
      [project.id]: ["main", "develop"],
    },
    codingAgents: createCodingAgents(),
    personas: [],
    atlassianStatus: createAtlassianStatus(),
    jiraIssues: [jiraIssue],
    jiraIssueDetails: { [jiraIssue.key]: jiraIssueDetail },
    githubAccounts: [createGithubAccount()],
    githubIssues: [githubIssue],
    githubIssueDetails: {
      [`${githubIssue.repo}#${githubIssue.number}`]: githubIssueDetail,
    },
    slackAccounts: [createSlackAccount()],
    llmModels: [createLlmModel({ status: "installed" })],
    llmUsageLogs: [createLlmUsageLog()],
    notifications: { prReady: true, prMerged: true },
    osSettings: { preventSystemSleep: false, preventDisplaySleep: false },
    dirtyTaskIds: [],
    dialogResult: null,
    ...overrides,
  };
}
