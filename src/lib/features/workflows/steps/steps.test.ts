import { describe, expect, it } from "vitest";
import {
  makeAiAgentStep,
  makeCommitPushStep,
  makeCreatePrStep,
  makeGithubMcpStep,
  makeIssueUpdateStep,
  makeJsInstallStep,
  makeJsScriptStep,
  makeMakefileStep,
  makeScriptStep,
  makeUpdatePrDescriptionStep,
} from "../stepSchema.js";
import type { WorkflowStepContext } from "../types.js";
import {
  buildStepAddOptions,
  getStepDefinition,
  hasVisibleReviewSubWorkflow,
  isStepConfigValid,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
} from "./index.js";

const context: WorkflowStepContext = {
  detectedAgents: [{ id: "claude", name: "Claude Code" }],
  llmModels: [
    {
      id: "qwen3-4b-instruct-2507",
      name: "Qwen 3",
      description: "",
      filename: "",
      expectedSizeBytes: 0,
      sha256: "",
      status: "installed",
      installedBytes: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      localPath: "",
    },
  ],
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
    expect(
      isStepConfigValid(makeUpdatePrDescriptionStep("", null, context)),
    ).toBe(true);
    expect(
      isStepConfigValid({
        stepType: WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
        agent: "  ",
      }),
    ).toBe(false);
    expect(
      summarizeWorkflowStep(
        makeUpdatePrDescriptionStep(
          "Sync PR",
          { agent: "claude", base_branch: "main" },
          context,
        ),
        { project: { github_connector_id: "gh-1" }, context },
      ),
    ).toMatchObject({
      typeLabel: "Update PR Description",
      title: "Sync PR",
      subtitle: "Claude Code → main",
      warning: "",
      isValid: true,
    });
    expect(
      summarizeWorkflowStep(makeUpdatePrDescriptionStep("", null, context), {
        project: null,
        context,
      }).warning,
    ).toBe("No GitHub account assigned to project");

    expect(
      isStepConfigValid(makeIssueUpdateStep("", { status: "" }, context)),
    ).toBe(false);
    expect(
      isStepConfigValid(
        makeIssueUpdateStep(
          "Move to Done",
          { status: "Done", assign_to_me: true },
          context,
        ),
      ),
    ).toBe(true);
    expect(
      summarizeWorkflowStep(
        makeIssueUpdateStep(
          "Shipped",
          { status: "Done", assign_to_me: true },
          context,
        ),
        { project: { issue_source: "github" }, context },
      ),
    ).toMatchObject({
      typeLabel: "GitHub Issue Update",
      title: "Shipped",
      subtitle: "Status: Done · Assign to me",
      warning: "",
      isValid: true,
    });
  });

  it("excludes create_pull_request from review step options, restricts update_pr_description to sub-workflows, and scopes issue_update to supported main workflows", () => {
    const mainOptions = buildStepAddOptions({
      includeCreatePr: true,
      project: { issue_source: "jira" },
      context,
      kind: "step",
    });
    expect(mainOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
    );
    expect(mainOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
    );
    expect(mainOptions.map((o) => o.stepType)).not.toContain(
      WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
    );

    const unsupportedMainOptions = buildStepAddOptions({
      includeCreatePr: true,
      project: { issue_source: "unsupported" },
      context,
      kind: "step",
    });
    expect(unsupportedMainOptions.map((o) => o.stepType)).not.toContain(
      WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
    );

    const reviewOptions = buildStepAddOptions({
      includeCreatePr: false,
      project: { issue_source: "jira" },
      context,
      kind: "review_step",
    });
    expect(reviewOptions.map((o) => o.stepType)).not.toContain(
      WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
    );
    expect(reviewOptions.map((o) => o.stepType)).not.toContain(
      WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
    );
    expect(reviewOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
    );

    const manualOptions = buildStepAddOptions({
      includeCreatePr: false,
      project: { issue_source: "github" },
      context,
      kind: "manual_step",
    });
    expect(manualOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
    );
    expect(manualOptions.map((o) => o.stepType)).not.toContain(
      WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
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
