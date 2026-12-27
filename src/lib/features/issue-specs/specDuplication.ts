import type { IssueSpec, IssueSpecInput } from "./types.js";

export const DUPLICATE_TITLE_SUFFIX = " - Copy";

export type DuplicateIssueSpecSource = Partial<IssueSpec> &
  Pick<IssueSpec, "project_id" | "issue_hosting">;

/**
 * Formats the title for a duplicated issue spec by appending the ` - Copy` suffix.
 */
export function formatDuplicateSpecTitle(
  title: string | null | undefined,
): string {
  const base = String(title ?? "").trim();
  return base
    ? `${base}${DUPLICATE_TITLE_SUFFIX}`
    : `Issue Spec${DUPLICATE_TITLE_SUFFIX}`;
}

/**
 * Builds the `IssueSpecInput` payload for duplicating an existing issue spec.
 * Clones `labels` into a fresh plain array (safe for Svelte 5 `$state` proxies),
 * strips persistence/joined fields, and appends ` - Copy` to the title.
 */
export function buildDuplicateIssueSpecPayload(
  spec: DuplicateIssueSpecSource,
): IssueSpecInput {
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
 */
export function duplicateIssueSpecRequest<T = IssueSpec>(
  createSpec: (input: IssueSpecInput) => Promise<T>,
  spec: DuplicateIssueSpecSource,
): Promise<T> {
  return createSpec(buildDuplicateIssueSpecPayload(spec));
}
