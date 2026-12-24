// @ts-check
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import GithubMcpStepFields from "../components/GithubMcpStepFields.svelte";
import { GITHUB_MCP_TOOLS } from "../stepSchema.js";
import { WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return String(step?.tool ?? "").trim().length > 0;
}

export const githubMcpStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.GITHUB_MCP,
  allowInReviewSubWorkflow: true,
  catalog: Object.freeze({
    label: "GitHub MCP",
    description: "Call a GitHub MCP tool with issue or PR parameters.",
    badgeVariant: BADGE_VARIANT.SUCCESS,
  }),
  FieldsComponent: GithubMcpStepFields,
  /**
   * @param {Record<string, any>} [_context]
   * @param {Record<string, any> | null} [project]
   */
  getFieldProps: (_context = {}, project = null) => ({
    projectId: project?.id ?? null,
  }),
  isValid,
  /**
   * @param {Record<string, any>} step
   * @param {{ project?: Record<string, any> | null }} [opts]
   */
  summarize(step, { project = null } = {}) {
    const label = String(step?.label ?? "").trim();
    const toolInfo = GITHUB_MCP_TOOLS.find((t) => t.id === step?.tool);
    const toolLabel = toolInfo?.label ?? (step?.tool || "Select tool");

    return {
      typeLabel: "GitHub MCP",
      badgeVariant: BADGE_VARIANT.SUCCESS,
      title: label || toolLabel,
      subtitle: label
        ? toolLabel
        : step?.repo
          ? `${step.owner || ""}/${step.repo}`
          : toolLabel,
      warning: !project?.github_connector_id
        ? "No GitHub account assigned to project"
        : "",
      isValid: isValid(step),
    };
  },
});
