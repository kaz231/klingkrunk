import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import SlackNotificationStepFields from "../components/SlackNotificationStepFields.svelte";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
} from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return (
    String(step?.channelId ?? "").trim().length > 0 &&
    String(step?.messageTemplate ?? "").trim().length > 0
  );
}

export const slackNotificationStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION,
  allowInMainWorkflow: false,
  allowInReviewSubWorkflow: false,
  allowInMergedSubWorkflow: true,
  catalog: Object.freeze({
    label: "Slack Notification",
    description: "Send a Slack message to a channel after the PR merges.",
    badgeVariant: BADGE_VARIANT.NOTIFY,
  }),
  FieldsComponent: SlackNotificationStepFields,
  getFieldProps: (
    _context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({
    projectId: project?.id ?? null,
  }),
  isValid,
  summarize(step: WorkflowStepAny) {
    const label = String(step?.label ?? "").trim();
    const channelId = String(step?.channelId ?? "").trim();
    return {
      typeLabel: "Slack Notification",
      badgeVariant: BADGE_VARIANT.NOTIFY,
      title: label || "Slack Notification",
      subtitle: channelId ? `Channel: ${channelId}` : "Channel ID required",
      warning: "",
      isValid: isValid(step),
    };
  },
});
