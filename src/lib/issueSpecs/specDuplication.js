// @ts-check

export const DUPLICATE_TITLE_SUFFIX = " - Copy";

/**
 * Formats the title for a duplicated issue spec by appending the ` - Copy` suffix.
 *
 * @param {string | null | undefined} title
 * @returns {string}
 */
export function formatDuplicateSpecTitle(title) {
  const base = String(title ?? "").trim();
  return base
    ? `${base}${DUPLICATE_TITLE_SUFFIX}`
    : `Issue Spec${DUPLICATE_TITLE_SUFFIX}`;
}

/**
 * Builds the `IssueSpecInput` payload for duplicating an existing issue spec.
 * Clones `labels` into a fresh plain array (safe for Svelte 5 `$state` proxies),
 * strips persistence/joined fields, and appends ` - Copy` to the title.
 *
 * @param {import("../api/issueSpecs.js").IssueSpec} spec
 * @returns {import("../api/issueSpecs.js").IssueSpecInput}
 */
export function buildDuplicateIssueSpecPayload(spec) {
  return {
    title: formatDuplicateSpecTitle(spec?.title),
    project_id: spec?.project_id,
    issue_hosting: spec?.issue_hosting,
    jira_project_key: spec?.jira_project_key ?? null,
    jira_issue_type: spec?.jira_issue_type ?? null,
    github_repo: spec?.github_repo ?? null,
    labels: Array.isArray(spec?.labels)
      ? spec.labels.map((label) => String(label))
      : [],
    title_spec: spec?.title_spec ?? "",
    description_spec: spec?.description_spec ?? "",
    split_subtasks: Boolean(spec?.split_subtasks),
    split_prompt: spec?.split_prompt ?? "",
    agent_id: spec?.agent_id ?? "",
    agent_model: spec?.agent_model ?? null,
    agent_effort: spec?.agent_effort ?? null,
  };
}

/**
 * Executes the issue spec duplication request through a `createSpec` callback
 * (backed by `create_issue_spec`).
 *
 * @param {(input: import("../api/issueSpecs.js").IssueSpecInput) => Promise<import("../api/issueSpecs.js").IssueSpec>} createSpec
 * @param {import("../api/issueSpecs.js").IssueSpec} spec
 * @returns {Promise<import("../api/issueSpecs.js").IssueSpec>}
 */
export function duplicateIssueSpecRequest(createSpec, spec) {
  return createSpec(buildDuplicateIssueSpecPayload(spec));
}
