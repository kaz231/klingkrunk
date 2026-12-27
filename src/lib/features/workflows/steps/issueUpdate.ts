import {
  isProjectGithubHosting,
  projectSupportsIssueUpdate,
} from "$lib/shared/utils/issueHosting.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import IssueUpdateStepFields from "../components/IssueUpdateStepFields.svelte";
import { validateIssueUpdate } from "../stepSchema.js";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
} from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return validateIssueUpdate(step) === null;
}

export const issueUpdateStep: StepDefinition = Object.freeze({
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
  getFieldProps: (
    _context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({ project }),
  isValid,
  summarize(
    step: WorkflowStepAny,
    {
      project = null,
    }: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
  ) {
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
