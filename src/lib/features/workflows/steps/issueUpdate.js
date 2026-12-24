// @ts-check
import {
  isProjectGithubHosting,
  projectSupportsIssueUpdate,
} from "$lib/shared/utils/issueHosting.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import IssueUpdateStepFields from "../components/IssueUpdateStepFields.svelte";
import { validateIssueUpdate } from "../stepSchema.js";
import { WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return validateIssueUpdate(step) === null;
}

export const issueUpdateStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
  allowInMainWorkflow: true,
  allowInReviewSubWorkflow: false,
  allowInMergedSubWorkflow: true,
  isSupportedForProject: projectSupportsIssueUpdate,
  catalog: Object.freeze({
    label: "Issue Update",
    description:
      "Update the linked Jira or GitHub issue status and optionally assign it to you.",
    badgeVariant: BADGE_VARIANT.ACCENT,
  }),
  FieldsComponent: IssueUpdateStepFields,
  /**
   * @param {Record<string, any>} [_context]
   * @param {Record<string, any> | null} [project]
   */
  getFieldProps: (_context = {}, project = null) => ({ project }),
  isValid,
  /**
   * @param {Record<string, any>} step
   * @param {{ project?: Record<string, any> | null }} [opts]
   */
  summarize(step, { project = null } = {}) {
    const label = String(step?.label ?? "").trim();
    const isGithub = isProjectGithubHosting(project);
    const typeLabel = isGithub ? "GitHub Issue Update" : "Jira Issue Update";
    const statusText = String(step?.status ?? "").trim();
    const subtitle = statusText
      ? `Status: ${statusText}${step?.assignToMe ? " · Assign to me" : ""}`
      : "Target status required";
    return {
      typeLabel,
      badgeVariant: BADGE_VARIANT.ACCENT,
      title: label || typeLabel,
      subtitle,
      warning: !projectSupportsIssueUpdate(project)
        ? "Project issue source does not support issue updates"
        : "",
      isValid: isValid(step),
    };
  },
});
