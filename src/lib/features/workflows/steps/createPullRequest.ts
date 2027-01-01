import { isSupportedCodingAgent } from "$lib/shared/utils/codingAgents.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import CreatePrStepFields from "../components/CreatePrStepFields.svelte";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
} from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  const agent = String(step?.agent ?? "").trim();
  return (
    isSupportedCodingAgent(agent) &&
    (String(step?.templatePath ?? "").trim().length > 0 ||
      String(step?.customTemplate ?? "").trim().length > 0)
  );
}

export const createPullRequestStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
  catalog: Object.freeze({
    label: "Create Pull Request",
    description:
      "Open a GitHub pull request and wire downstream PR lifecycle events.",
    badgeVariant: BADGE_VARIANT.INFO,
  }),
  FieldsComponent: CreatePrStepFields,
  getFieldProps: (
    context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({
    detectedAgents: context.detectedAgents ?? [],
    agentModels: context.agentModels ?? {},
    prTemplates: context.prTemplates ?? [],
    remoteBranches: context.remoteBranches ?? [],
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
    const mode = step?.draft ? "Draft PR" : "Pull Request";
    const target = String(step?.baseBranch ?? "").trim() || "main";
    return {
      typeLabel: "Create Pull Request",
      badgeVariant: BADGE_VARIANT.INFO,
      title: label || "Create Pull Request",
      subtitle: `${mode} → ${target}`,
      warning: !project?.github_connector_id
        ? "No GitHub account assigned to project"
        : "",
      isValid: isValid(step),
    };
  },
});
