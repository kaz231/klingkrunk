import { describe, expect, it } from "vitest";
import {
  makeAiAgentStep,
  makeCommitPushStep,
  makeCreatePrStep,
  makeGithubMcpStep,
  makeJsInstallStep,
  makeJsScriptStep,
  makeMakefileStep,
  makeScriptStep,
} from "../stepSchema.js";
import {
  buildStepAddOptions,
  getStepDefinition,
  hasVisibleReviewSubWorkflow,
  isStepConfigValid,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
} from "./index.js";

const context = {
  detectedAgents: [{ id: "claude", name: "Claude Code" }],
  llmModels: [{ id: "qwen3-4b-instruct-2507", name: "Qwen 3" }],
  prTemplates: [{ name: "Default", relative_path: ".github/PR.md" }],
  remoteBranches: ["main"],
  jsPackages: [
    {
      cwd: ".",
      name: "root",
      package_manager: "pnpm",
      scripts: [{ name: "test", command: "vitest run" }],
    },
  ],
  jsInstallTargets: [{ cwd: ".", name: "root", package_manager: "pnpm" }],
  primaryJsPm: "pnpm",
  goMakefiles: [{ cwd: ".", filename: "Makefile", targets: ["build", "test"] }],
};

describe("workflows/steps", () => {
  it("resolves every step type definition with a FieldsComponent and validator", () => {
    for (const stepType of Object.values(WORKFLOW_STEP_TYPE)) {
      const def = getStepDefinition(stepType);
      expect(def.stepType).toBe(stepType);
      expect(def.FieldsComponent).toBeTruthy();
      expect(typeof def.isValid).toBe("function");
      expect(typeof def.summarize).toBe("function");
    }
    expect(getStepDefinition("unknown_type").stepType).toBe(
      WORKFLOW_STEP_TYPE.SCRIPT,
    );
  });

  it("validates step configurations per step module", () => {
    expect(isStepConfigValid(null)).toBe(false);
    expect(isStepConfigValid(makeScriptStep("", ""))).toBe(false);
    expect(isStepConfigValid(makeScriptStep("", "pnpm test"))).toBe(true);
    expect(
      isStepConfigValid(makeAiAgentStep("", { agent: "claude", prompt: "" })),
    ).toBe(false);
    expect(
      isStepConfigValid(makeAiAgentStep("", { agent: "claude", prompt: "Go" })),
    ).toBe(true);
    expect(isStepConfigValid(makeGithubMcpStep("", { tool: "" }))).toBe(false);
    expect(
      isStepConfigValid(
        makeCommitPushStep(
          "",
          { message_template: "chore: {ai_summary}", agent: "local" },
          context,
        ),
      ),
    ).toBe(true);
    expect(
      isStepConfigValid({
        stepType: WORKFLOW_STEP_TYPE.COMMIT_PUSH,
        messageTemplate: "{ai_summary}",
        agent: "",
      }),
    ).toBe(false);
    expect(isStepConfigValid(makeCreatePrStep("", null, context))).toBe(true);
    expect(isStepConfigValid(makeJsInstallStep("", null, context))).toBe(true);
    expect(isStepConfigValid(makeJsScriptStep("", null, context))).toBe(true);
    expect(isStepConfigValid(makeMakefileStep("", null, context))).toBe(true);
    expect(
      isStepConfigValid(
        makeMakefileStep("", { makefile_path: "Makefile", target: "" }, {}),
      ),
    ).toBe(false);
    expect(
      summarizeWorkflowStep(makeMakefileStep("", null, context)),
    ).toMatchObject({
      typeLabel: "Run Makefile target",
      subtitle: "make build",
      isValid: true,
      isGo: true,
    });
  });

  it("excludes create_pull_request from review step options and detects review sub-workflows", () => {
    const mainOptions = buildStepAddOptions({
      includeCreatePr: true,
      context,
      kind: "step",
    });
    expect(mainOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
    );

    const reviewOptions = buildStepAddOptions({
      includeCreatePr: false,
      context,
      kind: "review_step",
    });
    expect(reviewOptions.map((o) => o.stepType)).not.toContain(
      WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
    );

    const pr = makeCreatePrStep("PR", null, context);
    expect(hasVisibleReviewSubWorkflow(pr)).toBe(false);
    expect(
      hasVisibleReviewSubWorkflow({ ...pr, reviewSubWorkflowEnabled: true }),
    ).toBe(true);
    expect(
      summarizeWorkflowStep(pr, {
        project: { github_connector_id: "gh-1" },
        context,
      }).warning,
    ).toBe("");
  });
});
