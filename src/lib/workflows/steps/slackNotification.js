// @ts-check
import { BADGE_VARIANT } from "../../ui/components/Badge.svelte";
import SlackNotificationStepFields from "../SlackNotificationStepFields.svelte";
import { WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return (
    String(step?.channelId ?? "").trim().length > 0 &&
    String(step?.messageTemplate ?? "").trim().length > 0
  );
}

export const slackNotificationStep = Object.freeze({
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
  /**
   * @param {Record<string, any>} [_context]
   * @param {Record<string, any> | null} [_project]
   * @param {{ subWorkflowPlaceholders?: string[] }} [options]
   */
  getFieldProps: (_context = {}, _project = null, options = {}) => ({
    subWorkflowPlaceholders: options?.subWorkflowPlaceholders ?? [],
  }),
  isValid,
  /** @param {Record<string, any>} step */
  summarize(step) {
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
