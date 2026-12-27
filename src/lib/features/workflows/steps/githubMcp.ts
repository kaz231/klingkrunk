import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import GithubMcpStepFields from "../components/GithubMcpStepFields.svelte";
import { GITHUB_MCP_TOOLS } from "../stepSchema.js";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
} from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return String(step?.tool ?? "").trim().length > 0;
}

export const githubMcpStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.GITHUB_MCP,
  allowInReviewSubWorkflow: true,
  catalog: Object.freeze({
    label: "GitHub MCP",
    description: "Call a GitHub MCP tool with issue or PR parameters.",
    badgeVariant: BADGE_VARIANT.SUCCESS,
  }),
  FieldsComponent: GithubMcpStepFields,
  getFieldProps: (
    _context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({
    projectId: project?.id ?? null,
  }),
  isValid,
  summarize(
    step: WorkflowStepAny,
    {
      project = null,
    }: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
  ) {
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
