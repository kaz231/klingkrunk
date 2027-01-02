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
  isStepConfigValid,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
} from "./index.js";

const context: WorkflowStepContext = {
  detectedAgents: [{ id: "claude", name: "Claude Code" }],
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
          { message_template: "chore: {ai_summary}", agent: "claude" },
          context,
        ),
      ),
    ).toBe(true);
    expect(
      isStepConfigValid(
        makeCommitPushStep(
          "",
          { message_template: "chore: {ai_summary}", agent: "local" },
          context,
        ),
      ),
    ).toBe(false);
    expect(
      isStepConfigValid(
        makeCommitPushStep(
          "",
          { message_template: "chore: static", agent: "unsupported" },
          context,
        ),
      ),
    ).toBe(false);
    expect(
      isStepConfigValid(
        makeCommitPushStep(
          "",
          { message_template: "chore: static" },
          {
            detectedAgents: [],
            prTemplates: [],
          },
        ),
      ),
    ).toBe(true);
    expect(
      isStepConfigValid(
        makeCreatePrStep("", { agent: "local", prompt: "Write PR" }, context),
      ),
    ).toBe(false);
    expect(
      isStepConfigValid(
        makeUpdatePrDescriptionStep(
          "",
          { agent: "local", prompt: "Update PR" },
          context,
        ),
      ),
    ).toBe(false);
    expect(
      isStepConfigValid(
        makeAiAgentStep("", { agent: "local", prompt: "Go" }, context),
      ),
    ).toBe(false);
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

  it("lists all unified graph step options and filters issue_update by project support", () => {
    const jiraOptions = buildStepAddOptions({
      project: { issue_source: "jira" },
      context,
      kind: "step",
    });
    expect(jiraOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
    );
    expect(jiraOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
    );
    expect(jiraOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
    );
    expect(jiraOptions.map((o) => o.stepType)).toContain(
      WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION,
    );

    const unsupportedOptions = buildStepAddOptions({
      project: { issue_source: "unsupported" },
      context,
      kind: "step",
    });
    expect(unsupportedOptions.map((o) => o.stepType)).not.toContain(
      WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
    );

    const pr = makeCreatePrStep("PR", null, context);
    expect(
      summarizeWorkflowStep(pr, {
        project: { github_connector_id: "gh-1" },
        context,
      }).warning,
    ).toBe("");
  });
});
