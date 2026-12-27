import { describe, expect, it } from "vitest";
import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
import {
  makeAiAgentStep,
  makeCommitPushStep,
  makeCreatePrStep,
  makeGithubMcpStep,
  makeIssueUpdate,
  makeIssueUpdateStep,
  makeJsInstallStep,
  makeJsScriptStep,
  makeScriptStep,
  makeSlackNotification,
} from "./stepSchema.js";
import type {
  CreatePrStepDraft,
  WorkflowProjectLike,
  WorkflowStepContext,
  WorkflowStepDraft,
} from "./types.js";
import {
  ADD_ELEMENT_KIND,
  ADD_MAIN_NODE_ID,
  ADD_TARGET_KIND,
  actionFailureStepNodeId,
  actionFailureTriggerNodeId,
  addActionFailureNodeId,
  addFailureNodeId,
  addReviewNodeId,
  addStepNodeId,
  applyAddOption,
  buildWorkflowGraph,
  failureStepNodeId,
  failureTriggerNodeId,
  getAddableOptionsForTarget,
  getSelectedNodeTitle,
  issueUpdateNodeId,
  mergedStepNodeId,
  mergedTriggerNodeId,
  moveActionFailureStepInList,
  moveFailureStepInList,
  moveMergedStepInList,
  moveReviewStepInList,
  moveSelectedNodeStepInList,
  removeActionFailureStepFromList,
  removeActionFailureSubWorkflowInList,
  removeFailureStepFromList,
  removeFailureSubWorkflowInList,
  removeMergedStepFromList,
  removeMergedSubWorkflowInList,
  removeReviewStepFromList,
  removeReviewSubWorkflowInList,
  removeSelectedNodeStepFromList,
  removeStepFromList,
  resolveSelectedNode,
  reviewStepNodeId,
  reviewTriggerNodeId,
  SELECTED_NODE_KIND,
  slackNodeId,
  stepNodeId,
  summarizeWorkflowStep,
  updateActionFailureSubWorkflowInList,
  updateReviewStepInList,
  updateSelectedNodeStepInList,
  updateStepInList,
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_NODE_TYPE,
  WORKFLOW_STEP_TYPE,
  WORKTREE_NODE_ID,
  type ActionFailureTriggerNodeData,
  type AddNodeData,
  type FailureTriggerNodeData,
  type ManualTriggerNodeData,
  type StepNodeData,
} from "./workflowGraph.js";

const baseContext: WorkflowStepContext = {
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
  remoteBranches: ["main", "develop"],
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
};

const baseProject: WorkflowProjectLike = {
  id: 1,
  name: "KlingKrunk",
  issue_source: ISSUE_HOSTING.JIRA,
  github_connector_id: "gh-1",
};

describe("workflowGraph", () => {
  it("builds a minimal graph for an empty workflow with worktree and main add node", () => {
    const graph = buildWorkflowGraph({
      form: { branchTemplate: "feat/{key}", baseBranch: "main", steps: [] },
      project: baseProject,
      context: baseContext,
    });

    expect(graph.nodes.map((n) => n.id)).toEqual([
      WORKTREE_NODE_ID,
      ADD_MAIN_NODE_ID,
    ]);
    expect(graph.nodes[0].type).toBe(WORKFLOW_NODE_TYPE.WORKTREE);
    expect(graph.nodes[0].data).toMatchObject({
      branchTemplate: "feat/{key}",
      baseBranch: "main",
      isValid: true,
    });
    expect(graph.nodes[1].type).toBe(WORKFLOW_NODE_TYPE.ADD_NODE);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({
      source: WORKTREE_NODE_ID,
      target: ADD_MAIN_NODE_ID,
      type: WORKFLOW_EDGE_TYPE.ADD,
    });
  });

  it("renders main steps, Slack, issue updates, review sub-workflows, and plus nodes", () => {
    const scriptStep = {
      ...makeScriptStep("Run tests", "pnpm test", { localKey: 10 }),
      slackNotification: makeSlackNotification({
        channel_id: "C123",
        message_template: "Done",
      }),
      issueUpdate: makeIssueUpdate({ status: "In Progress" }),
    };
    const subStep = {
      ...makeScriptStep("Verify fix", "pnpm lint", { localKey: 30 }),
      slackNotification: makeSlackNotification({
        channel_id: "C456",
        message_template: "Fixed",
      }),
    };
    const prStep = {
      ...makeCreatePrStep("Open PR", null, { ...baseContext, localKey: 20 }),
      reviewSubWorkflow: [subStep],
    };

    const graph = buildWorkflowGraph({
      form: {
        branchTemplate: "{key}-{title}",
        baseBranch: "",
        steps: [scriptStep, prStep],
      },
      project: baseProject,
      context: baseContext,
    });

    const nodeIds = graph.nodes.map((n) => n.id);
    expect(nodeIds).toEqual([
      WORKTREE_NODE_ID,
      stepNodeId(10),
      slackNodeId(10),
      issueUpdateNodeId(10),
      addStepNodeId(10),
      stepNodeId(20),
      reviewTriggerNodeId(20),
      reviewStepNodeId(20, 30),
      slackNodeId(30),
      addReviewNodeId(20),
      addStepNodeId(20),
      ADD_MAIN_NODE_ID,
    ]);

    const byId = Object.fromEntries(graph.nodes.map((n) => [n.id, n]));
    // Attached nodes sit to the right of their parent step
    expect(byId[slackNodeId(10)].position.x).toBeGreaterThan(
      byId[stepNodeId(10)].position.x,
    );
    expect(byId[issueUpdateNodeId(10)].position.y).toBeGreaterThan(
      byId[slackNodeId(10)].position.y,
    );
    // Review sub-workflow lays out horizontally
    expect(byId[reviewStepNodeId(20, 30)].position.x).toBeGreaterThan(
      byId[reviewTriggerNodeId(20)].position.x,
    );
    expect(byId[addReviewNodeId(20)].position.x).toBeGreaterThan(
      byId[reviewStepNodeId(20, 30)].position.x,
    );
    // Next main step sits below all attached nodes of step 10
    expect(byId[stepNodeId(20)].position.y).toBeGreaterThan(
      byId[addStepNodeId(10)].position.y,
    );
  });

  it("summarizes all 7 step types and surfaces warnings", () => {
    const ai = summarizeWorkflowStep(
      makeAiAgentStep("", { agent: "codex", prompt: "Fix {key}" }),
      { project: baseProject, context: baseContext },
    );
    expect(ai.typeLabel).toBe("AI Agent");
    expect(ai.warning).toBe("Not detected on this machine");
    expect(ai.isValid).toBe(true);

    const gh = summarizeWorkflowStep(makeGithubMcpStep("", null), {
      project: { ...baseProject, github_connector_id: null },
      context: baseContext,
    });
    expect(gh.typeLabel).toBe("GitHub MCP");
    expect(gh.warning).toBe("No GitHub account assigned to project");

    const cp = summarizeWorkflowStep(
      makeCommitPushStep("", null, baseContext),
      {
        project: baseProject,
        context: baseContext,
      },
    );
    expect(cp.typeLabel).toBe("Commit & Push");
    expect(cp.subtitle).toContain("{task.key}");

    const pr = summarizeWorkflowStep(
      makeCreatePrStep(
        "Ship",
        { draft: true, base_branch: "develop" },
        baseContext,
      ),
      { project: baseProject, context: baseContext },
    );
    expect(pr.title).toBe("Ship");
    expect(pr.subtitle).toBe("Draft PR → develop");

    const jsInstall = summarizeWorkflowStep(
      makeJsInstallStep("", null, baseContext),
      { project: baseProject, context: baseContext },
    );
    expect(jsInstall.subtitle).toBe("pnpm install");

    const jsScript = summarizeWorkflowStep(
      makeJsScriptStep("", null, baseContext),
      { project: baseProject, context: baseContext },
    );
    expect(jsScript.subtitle).toBe("pnpm run test");
  });

  it("filters valid addable options by target position and existing attachments", () => {
    const scriptStep = makeScriptStep("Test", "pnpm test", { localKey: 1 });
    const prStep = makeCreatePrStep("PR", null, {
      ...baseContext,
      localKey: 2,
    });
    const form = { steps: [scriptStep, prStep] };

    // Main end: all core steps (including issue_update for Jira/GitHub) + 2 JS steps, no attachments
    const mainOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.MAIN_END },
      form,
      project: baseProject,
      context: baseContext,
    });
    expect(mainOpts.attachmentOptions).toEqual([]);
    expect(mainOpts.stepOptions.map((o) => o.stepType)).toEqual([
      "script",
      "ai_agent",
      "github_mcp",
      "commit_push",
      "create_pull_request",
      "issue_update",
      "js_install",
      "js_script",
    ]);

    const unsupportedMainOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.MAIN_END },
      form,
      project: { ...baseProject, issue_source: "unsupported" },
      context: baseContext,
    });
    expect(
      unsupportedMainOpts.stepOptions.map((o) => o.stepType),
    ).not.toContain("issue_update");

    const standaloneIssueStep = makeIssueUpdateStep(
      "Mark In Review",
      { status: "In Review" },
      { localKey: 3 },
    );
    const standaloneIssueOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 3 },
      form: { steps: [standaloneIssueStep] },
      project: baseProject,
      context: baseContext,
    });
    expect(standaloneIssueOpts.attachmentOptions.map((o) => o.kind)).toEqual([
      ADD_ELEMENT_KIND.SLACK_NOTIFICATION,
    ]);

    // Script step: Slack + Jira Issue Update, NO PR Review Sub-Workflow
    const scriptOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 1 },
      form,
      project: baseProject,
      context: baseContext,
    });
    expect(scriptOpts.attachmentOptions.map((o) => o.kind)).toEqual([
      ADD_ELEMENT_KIND.SLACK_NOTIFICATION,
      ADD_ELEMENT_KIND.ISSUE_UPDATE,
      ADD_ELEMENT_KIND.FAILURE_SUB_WORKFLOW,
    ]);
    expect(scriptOpts.attachmentOptions[1].label).toBe("Jira Issue Update");

    // PR step with GitHub hosting: includes Slack, GitHub Issue Update, and PR Review Sub-Workflow
    const prOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 2 },
      form,
      project: { ...baseProject, issue_source: ISSUE_HOSTING.GITHUB },
      context: baseContext,
    });
    expect(prOpts.attachmentOptions.map((o) => o.kind)).toEqual([
      ADD_ELEMENT_KIND.SLACK_NOTIFICATION,
      ADD_ELEMENT_KIND.ISSUE_UPDATE,
      ADD_ELEMENT_KIND.REVIEW_SUB_WORKFLOW,
      ADD_ELEMENT_KIND.CONFLICT_SUB_WORKFLOW,
      ADD_ELEMENT_KIND.MERGED_SUB_WORKFLOW,
      ADD_ELEMENT_KIND.ACTION_FAILURE_SUB_WORKFLOW,
      ADD_ELEMENT_KIND.MANUAL_SUB_WORKFLOW,
    ]);
    expect(prOpts.attachmentOptions[1].label).toBe("GitHub Issue Update");

    // Once Slack, review, conflict, merged, and action failure sub-workflows are enabled, manual sub-workflow remains available (multiple allowed)
    prStep.slackNotification = makeSlackNotification();
    prStep.reviewSubWorkflowEnabled = true;
    prStep.conflictSubWorkflowEnabled = true;
    prStep.mergedSubWorkflowEnabled = true;
    prStep.actionFailureSubWorkflow = {
      watchedWorkflows: [],
      autoRetry: false,
      steps: [],
    };
    const prOptsAfter = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 2 },
      form,
      project: { ...baseProject, issue_source: "unsupported" },
      context: baseContext,
    });
    expect(prOptsAfter.attachmentOptions.map((o) => o.kind)).toEqual([
      ADD_ELEMENT_KIND.MANUAL_SUB_WORKFLOW,
    ]);

    // Review branch end: excludes create_pull_request
    const reviewOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.REVIEW_END, parentLocalKey: 2 },
      form,
      project: baseProject,
      context: baseContext,
    });
    expect(reviewOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "create_pull_request",
    );
    expect(reviewOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "issue_update",
    );
    expect(reviewOpts.stepOptions.map((o) => o.stepType)).toContain("ai_agent");
    expect(reviewOpts.stepOptions.map((o) => o.stepType)).toContain(
      "commit_push",
    );
    expect(reviewOpts.stepOptions.map((o) => o.stepType)).toContain(
      "update_pr_description",
    );
    expect(mainOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "update_pr_description",
    );

    // Manual branch end: includes update_pr_description
    prStep.manualSubWorkflows = [
      { localKey: 99, id: "sync", name: "Sync PR", steps: [] },
    ];
    const manualOpts = getAddableOptionsForTarget({
      target: {
        kind: ADD_TARGET_KIND.MANUAL_END,
        parentLocalKey: 2,
        manualLocalKey: 99,
      },
      form,
      project: baseProject,
      context: baseContext,
    });
    expect(manualOpts.stepOptions.map((o) => o.stepType)).toContain(
      "update_pr_description",
    );
    expect(manualOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "create_pull_request",
    );
    expect(manualOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "issue_update",
    );
  });

  it("applies confirmed add options and returns the inserted node ID for selection", () => {
    const first = makeScriptStep("First", "echo 1", { localKey: 100 });
    const pr = makeCreatePrStep("PR", null, { ...baseContext, localKey: 200 });

    // 1. Insert AI Agent after first step
    const afterInsert = applyAddOption({
      steps: [first, pr],
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 100 },
      option: { kind: ADD_ELEMENT_KIND.STEP, stepType: "ai_agent" },
      context: baseContext,
    });
    expect(afterInsert.steps).toHaveLength(3);
    expect(afterInsert.steps[1].stepType).toBe("ai_agent");
    expect(afterInsert.selectedNodeId).toBe(
      stepNodeId(afterInsert.steps[1].localKey),
    );

    // 2. Attach Slack notification to first step
    const afterSlack = applyAddOption({
      steps: afterInsert.steps,
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 100 },
      option: { kind: ADD_ELEMENT_KIND.SLACK_NOTIFICATION },
      context: baseContext,
    });
    expect(afterSlack.steps[0].slackNotification).toBeTruthy();
    expect(afterSlack.selectedNodeId).toBe(slackNodeId(100));

    // 3. Attach Issue Update to first step
    const afterIssue = applyAddOption({
      steps: afterSlack.steps,
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 100 },
      option: { kind: ADD_ELEMENT_KIND.ISSUE_UPDATE },
      context: baseContext,
    });
    expect(afterIssue.steps[0].issueUpdate).toBeTruthy();
    expect(afterIssue.selectedNodeId).toBe(issueUpdateNodeId(100));

    // 4. Enable PR Review Sub-Workflow on PR step
    const afterReviewEnable = applyAddOption({
      steps: afterIssue.steps,
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 200 },
      option: { kind: ADD_ELEMENT_KIND.REVIEW_SUB_WORKFLOW },
      context: baseContext,
    });
    expect(
      (afterReviewEnable.steps[2] as CreatePrStepDraft)
        .reviewSubWorkflowEnabled,
    ).toBe(true);
    expect(afterReviewEnable.selectedNodeId).toBe(reviewTriggerNodeId(200));

    // 5. Add review sub-step to PR step
    const afterSubStep = applyAddOption({
      steps: afterReviewEnable.steps,
      target: { kind: ADD_TARGET_KIND.REVIEW_END, parentLocalKey: 200 },
      option: { kind: ADD_ELEMENT_KIND.REVIEW_STEP, stepType: "script" },
      context: baseContext,
    });
    const prAfterSub = afterSubStep.steps[2] as CreatePrStepDraft;
    expect(prAfterSub.reviewSubWorkflow).toHaveLength(1);
    const subKey = prAfterSub.reviewSubWorkflow[0].localKey;
    expect(afterSubStep.selectedNodeId).toBe(reviewStepNodeId(200, subKey));

    // 6. Reject create_pull_request and issue_update inside review/manual sub-workflows
    const rejected = applyAddOption({
      steps: afterSubStep.steps,
      target: { kind: ADD_TARGET_KIND.REVIEW_END, parentLocalKey: 200 },
      option: {
        kind: ADD_ELEMENT_KIND.REVIEW_STEP,
        stepType: "create_pull_request",
      },
      context: baseContext,
    });
    expect(rejected.selectedNodeId).toBeNull();
    expect(
      (rejected.steps[2] as CreatePrStepDraft).reviewSubWorkflow,
    ).toHaveLength(1);

    const rejectedReviewIssue = applyAddOption({
      steps: afterSubStep.steps,
      target: { kind: ADD_TARGET_KIND.REVIEW_END, parentLocalKey: 200 },
      option: {
        kind: ADD_ELEMENT_KIND.REVIEW_STEP,
        stepType: "issue_update",
      },
      context: baseContext,
    });
    expect(rejectedReviewIssue.selectedNodeId).toBeNull();

    const afterStandaloneIssue = applyAddOption({
      steps: afterSubStep.steps,
      target: { kind: ADD_TARGET_KIND.MAIN_END },
      option: {
        kind: ADD_ELEMENT_KIND.STEP,
        stepType: "issue_update",
      },
      context: baseContext,
    });
    expect(afterStandaloneIssue.steps).toHaveLength(4);
    expect(afterStandaloneIssue.steps[3].stepType).toBe("issue_update");
    expect(afterStandaloneIssue.selectedNodeId).toBe(
      stepNodeId(afterStandaloneIssue.steps[3].localKey),
    );
    const graphWithStandalone = buildWorkflowGraph({
      form: {
        branchTemplate: "feat/{key}",
        steps: afterStandaloneIssue.steps,
      },
      project: baseProject,
      context: baseContext,
    });
    expect(
      graphWithStandalone.nodes.find(
        (n) => n.id === stepNodeId(afterStandaloneIssue.steps[3].localKey),
      )?.type,
    ).toBe(WORKFLOW_NODE_TYPE.STEP);
    expect(
      graphWithStandalone.nodes.find(
        (n) =>
          n.id === issueUpdateNodeId(afterStandaloneIssue.steps[3].localKey),
      ),
    ).toBeUndefined();

    // Reject attaching an issue_update sidekick onto a standalone issue_update step
    const rejectedAttachOnStandalone = applyAddOption({
      steps: afterStandaloneIssue.steps,
      target: {
        kind: ADD_TARGET_KIND.STEP,
        stepLocalKey: afterStandaloneIssue.steps[3].localKey,
      },
      option: { kind: ADD_ELEMENT_KIND.ISSUE_UPDATE },
      context: baseContext,
    });
    expect(rejectedAttachOnStandalone.selectedNodeId).toBeNull();
    expect(rejectedAttachOnStandalone.steps[3].issueUpdate).toBeUndefined();
  });

  it("resolves selected nodes across worktree, steps, attachments, and review sub-steps", () => {
    const sub = {
      ...makeScriptStep("Sub", "pnpm test", { localKey: 3 }),
      slackNotification: makeSlackNotification({ channel_id: "C1" }),
    };
    const pr = {
      ...makeCreatePrStep("PR", null, { ...baseContext, localKey: 2 }),
      slackNotification: makeSlackNotification({ channel_id: "C2" }),
      issueUpdate: makeIssueUpdate({ status: "Done" }),
      reviewSubWorkflow: [sub],
    };
    const form = { steps: [pr] };

    expect(resolveSelectedNode(form, WORKTREE_NODE_ID)?.kind).toBe(
      SELECTED_NODE_KIND.WORKTREE,
    );
    expect(resolveSelectedNode(form, stepNodeId(2))?.kind).toBe(
      SELECTED_NODE_KIND.STEP,
    );
    expect(resolveSelectedNode(form, slackNodeId(2))?.kind).toBe(
      SELECTED_NODE_KIND.SLACK,
    );
    expect(resolveSelectedNode(form, issueUpdateNodeId(2))?.kind).toBe(
      SELECTED_NODE_KIND.ISSUE_UPDATE,
    );
    expect(resolveSelectedNode(form, reviewTriggerNodeId(2))?.kind).toBe(
      SELECTED_NODE_KIND.REVIEW_TRIGGER,
    );
    expect(resolveSelectedNode(form, reviewStepNodeId(2, 3))?.kind).toBe(
      SELECTED_NODE_KIND.REVIEW_STEP,
    );
    const subSlack = resolveSelectedNode(form, slackNodeId(3));
    expect(
      subSlack?.kind === SELECTED_NODE_KIND.SLACK
        ? subSlack.subStepIndex
        : undefined,
    ).toBe(0);
    expect(resolveSelectedNode(form, "step:999")).toBeNull();
  });

  it("mutates main steps and review sub-workflow steps immutably", () => {
    const s1 = makeScriptStep("One", "echo 1", { localKey: 1 });
    const sub1 = makeScriptStep("Sub1", "echo s1", { localKey: 11 });
    const sub2 = makeScriptStep("Sub2", "echo s2", { localKey: 12 });
    const pr = {
      ...makeCreatePrStep("PR", null, { ...baseContext, localKey: 2 }),
      reviewSubWorkflowEnabled: true,
      reviewSubWorkflow: [sub1, sub2],
    };

    const updated = updateStepInList([s1, pr], 0, { command: "echo 1b" });
    expect(updated[0].command).toBe("echo 1b");
    expect(s1.command).toBe("echo 1");

    const removed = removeStepFromList(updated, 0);
    expect(removed).toHaveLength(1);
    expect(removed[0].stepType).toBe(WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST);

    const updatedSub = updateReviewStepInList([s1, pr], 1, 0, {
      label: "Sub1-edited",
    });
    expect(
      (updatedSub[1] as CreatePrStepDraft).reviewSubWorkflow[0].label,
    ).toBe("Sub1-edited");

    const movedSub = moveReviewStepInList(updatedSub, 1, 0, 1);
    expect(
      (movedSub[1] as CreatePrStepDraft).reviewSubWorkflow.map(
        (s) => s.localKey,
      ),
    ).toEqual([12, 11]);

    const removedSub = removeReviewStepFromList(movedSub, 1, 0);
    expect(
      (removedSub[1] as CreatePrStepDraft).reviewSubWorkflow.map(
        (s) => s.localKey,
      ),
    ).toEqual([11]);

    const clearedReview = removeReviewSubWorkflowInList(removedSub, 1);
    expect((clearedReview[1] as CreatePrStepDraft).reviewSubWorkflow).toEqual(
      [],
    );
    expect(
      (clearedReview[1] as CreatePrStepDraft).reviewSubWorkflowEnabled,
    ).toBe(false);
  });

  it("computes selected node titles and dispatches selected-node step mutations", () => {
    const s1 = makeScriptStep("Build", "pnpm build", { localKey: 1 });
    const sub1 = {
      ...makeScriptStep("Lint", "pnpm lint", { localKey: 11 }),
      slackNotification: makeSlackNotification({ channel_id: "C1" }),
    };
    const sub2 = makeScriptStep("Test", "pnpm test", { localKey: 12 });
    const pr = {
      ...makeCreatePrStep("PR", null, { ...baseContext, localKey: 2 }),
      reviewSubWorkflowEnabled: true,
      reviewSubWorkflow: [sub1, sub2],
    };
    const form = { steps: [s1, pr] };

    const selectedWorktree = resolveSelectedNode(form, WORKTREE_NODE_ID);
    const selectedStep = resolveSelectedNode(form, stepNodeId(1));
    const selectedSub = resolveSelectedNode(form, reviewStepNodeId(2, 11));
    const selectedSubSlack = resolveSelectedNode(form, slackNodeId(11));
    const selectedTrigger = resolveSelectedNode(form, reviewTriggerNodeId(2));

    expect(getSelectedNodeTitle(null)).toBe("");
    expect(getSelectedNodeTitle(selectedWorktree)).toBe("Create Worktree");
    expect(getSelectedNodeTitle(selectedStep)).toBe("Build");
    expect(getSelectedNodeTitle(selectedSub)).toBe("Lint");
    expect(getSelectedNodeTitle(selectedSubSlack)).toBe("Slack Notification");
    expect(getSelectedNodeTitle(selectedTrigger)).toBe(
      "PR Review Sub-Workflow",
    );

    const patchedMain = updateSelectedNodeStepInList(form.steps, selectedStep, {
      command: "pnpm build:prod",
    });
    expect(patchedMain[0].command).toBe("pnpm build:prod");

    const patchedSubAttachment = updateSelectedNodeStepInList(
      patchedMain,
      selectedSubSlack,
      { slackNotification: null },
    );
    expect(
      (patchedSubAttachment[1] as CreatePrStepDraft).reviewSubWorkflow[0]
        .slackNotification,
    ).toBeNull();

    const movedSub = moveSelectedNodeStepInList(
      patchedSubAttachment,
      selectedSub,
      1,
    );
    expect(
      (movedSub[1] as CreatePrStepDraft).reviewSubWorkflow.map(
        (s) => s.localKey,
      ),
    ).toEqual([12, 11]);

    const removedMain = removeSelectedNodeStepFromList(movedSub, selectedStep);
    expect(removedMain).toHaveLength(1);
    const removedSub = removeSelectedNodeStepFromList(
      movedSub,
      resolveSelectedNode({ steps: movedSub }, reviewStepNodeId(2, 12)),
    );
    expect(
      (removedSub[1] as CreatePrStepDraft).reviewSubWorkflow.map(
        (s) => s.localKey,
      ),
    ).toEqual([11]);
  });

  it("supports multiple manual sub-workflows, selection, mutations, and name-required validation metadata", () => {
    const pr = makeCreatePrStep("PR", null, { ...baseContext, localKey: 50 });

    // Add first manual sub-workflow
    const afterFirst = applyAddOption({
      steps: [pr],
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 50 },
      option: { kind: ADD_ELEMENT_KIND.MANUAL_SUB_WORKFLOW },
      context: baseContext,
    });
    expect(afterFirst.steps[0].manualSubWorkflows).toHaveLength(1);
    const mw1 = afterFirst.steps[0].manualSubWorkflows[0];
    expect(afterFirst.selectedNodeId).toBe(`manual_trigger:50:${mw1.localKey}`);

    // Add an AI agent step into the first manual sub-workflow
    const afterStep = applyAddOption({
      steps: afterFirst.steps,
      target: {
        kind: ADD_TARGET_KIND.MANUAL_END,
        parentLocalKey: 50,
        manualLocalKey: mw1.localKey,
      },
      option: { kind: ADD_ELEMENT_KIND.MANUAL_STEP, stepType: "ai_agent" },
      context: baseContext,
    });
    expect(afterStep.steps[0].manualSubWorkflows[0].steps).toHaveLength(1);

    // Reject create_pull_request inside manual sub-workflow
    const rejected = applyAddOption({
      steps: afterStep.steps,
      target: {
        kind: ADD_TARGET_KIND.MANUAL_END,
        parentLocalKey: 50,
        manualLocalKey: mw1.localKey,
      },
      option: {
        kind: ADD_ELEMENT_KIND.MANUAL_STEP,
        stepType: "create_pull_request",
      },
      context: baseContext,
    });
    expect(rejected.steps[0].manualSubWorkflows[0].steps).toHaveLength(1);

    // Add second manual sub-workflow -> both trigger nodes now require non-empty names
    const afterSecond = applyAddOption({
      steps: afterStep.steps,
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 50 },
      option: { kind: ADD_ELEMENT_KIND.MANUAL_SUB_WORKFLOW },
      context: baseContext,
    });
    const graph = buildWorkflowGraph({
      form: { branchTemplate: "{key}", steps: afterSecond.steps },
      project: baseProject,
      context: baseContext,
    });
    const triggers = graph.nodes.filter(
      (n) => n.type === WORKFLOW_NODE_TYPE.MANUAL_TRIGGER,
    );
    expect(triggers).toHaveLength(2);
    expect((triggers[0].data as ManualTriggerNodeData).nameRequired).toBe(true);
    expect((triggers[0].data as ManualTriggerNodeData).isValid).toBe(false);
    expect((triggers[1].data as ManualTriggerNodeData).nameRequired).toBe(true);
    expect((triggers[1].data as ManualTriggerNodeData).isValid).toBe(false);
  });

  it("supports attaching, extending, configuring, and removing failure sub-workflows on script steps", () => {
    const scriptStep = makeScriptStep("Tests", "cargo test", { localKey: 70 });
    const afterTrigger = applyAddOption({
      steps: [scriptStep],
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 70 },
      option: { kind: ADD_ELEMENT_KIND.FAILURE_SUB_WORKFLOW },
      context: baseContext,
    });
    expect(afterTrigger.selectedNodeId).toBe(failureTriggerNodeId(70));
    expect(afterTrigger.steps[0].failureSubWorkflowEnabled).toBe(true);

    // Filter out create_pull_request and update_pr_description inside failure sub-workflows
    const addFailureOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.FAILURE_END, parentLocalKey: 70 },
      form: { branchTemplate: "{key}", steps: afterTrigger.steps },
      project: baseProject,
      context: baseContext,
    });
    const addTypes = addFailureOpts.stepOptions.map((o) => o.stepType);
    expect(addTypes).not.toContain(WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST);
    expect(addTypes).not.toContain(WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION);
    expect(addTypes).toContain("ai_agent");

    const afterFirst = applyAddOption({
      steps: afterTrigger.steps,
      target: { kind: ADD_TARGET_KIND.FAILURE_END, parentLocalKey: 70 },
      option: { kind: ADD_ELEMENT_KIND.FAILURE_STEP, stepType: "ai_agent" },
      context: baseContext,
    });
    const afterSecond = applyAddOption({
      steps: afterFirst.steps,
      target: { kind: ADD_TARGET_KIND.FAILURE_END, parentLocalKey: 70 },
      option: { kind: ADD_ELEMENT_KIND.FAILURE_STEP, stepType: "script" },
      context: baseContext,
    });

    const subSteps = afterSecond.steps[0].failureSubWorkflow;
    expect(subSteps).toHaveLength(2);

    const graph = buildWorkflowGraph({
      form: { branchTemplate: "{key}", steps: afterSecond.steps },
      project: baseProject,
      context: baseContext,
    });
    expect(
      graph.nodes.find((n) => n.id === failureTriggerNodeId(70))
        ?.data as FailureTriggerNodeData,
    ).toMatchObject({ retryLimit: 3, subStepCount: 2, isValid: true });
    expect(
      graph.nodes.find(
        (n) => n.id === failureStepNodeId(70, subSteps[0].localKey),
      )?.data as StepNodeData,
    ).toMatchObject({ badge: "F1", isFailureSubWorkflow: true });
    expect(
      (
        graph.nodes.find((n) => n.id === addFailureNodeId(70))
          ?.data as AddNodeData
      ).testId,
    ).toBe("workflow-add-node-failure");
    expect(
      graph.edges.some((e) => e.type === WORKFLOW_EDGE_TYPE.FAILURE_BRANCH),
    ).toBe(true);
    expect(
      graph.edges.some((e) => e.type === WORKFLOW_EDGE_TYPE.FAILURE_SEQUENCE),
    ).toBe(true);

    // Resolve and mutate selected trigger & failure step
    const form = { branchTemplate: "{key}", steps: afterSecond.steps };
    const selectedTrigger = resolveSelectedNode(form, failureTriggerNodeId(70));
    expect(selectedTrigger?.kind).toBe(SELECTED_NODE_KIND.FAILURE_TRIGGER);
    expect(getSelectedNodeTitle(selectedTrigger)).toBe("Failure Sub-Workflow");

    const selectedSub = resolveSelectedNode(
      form,
      failureStepNodeId(70, subSteps[0].localKey),
    );
    expect(selectedSub?.kind).toBe(SELECTED_NODE_KIND.FAILURE_STEP);

    const updated = updateSelectedNodeStepInList(form.steps, selectedSub, {
      label: "Fix failures",
    });
    expect(updated[0].failureSubWorkflow[0].label).toBe("Fix failures");

    const moved = moveFailureStepInList(updated, 0, 0, 1);
    expect(moved[0].failureSubWorkflow[1].label).toBe("Fix failures");

    const removedStep = removeFailureStepFromList(moved, 0, 1);
    expect(removedStep[0].failureSubWorkflow).toHaveLength(1);

    const removedSubWf = removeFailureSubWorkflowInList(removedStep, 0);
    expect(removedSubWf[0].failureSubWorkflowEnabled).toBe(false);
    expect(removedSubWf[0].failureSubWorkflow).toEqual([]);
  });

  it("supports adding, laying out, and removing conflict sub-workflow branches while blocking nested PR steps", () => {
    const prStep = {
      ...makeCreatePrStep("Create PR", null, baseContext),
      localKey: 60,
    };

    const enabled = applyAddOption({
      steps: [prStep],
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 60 },
      option: { kind: ADD_ELEMENT_KIND.CONFLICT_SUB_WORKFLOW },
      context: baseContext,
    });
    expect(enabled.steps[0].conflictSubWorkflowEnabled).toBe(true);
    expect(enabled.selectedNodeId).toBe("conflict_trigger:60");

    const conflictOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.CONFLICT_END, parentLocalKey: 60 },
      form: { branchTemplate: "{key}", steps: enabled.steps },
      project: baseProject,
      context: baseContext,
    });
    expect(conflictOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "create_pull_request",
    );
    expect(conflictOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "issue_update",
    );
    expect(conflictOpts.stepOptions.map((o) => o.stepType)).toContain(
      "ai_agent",
    );

    const added = applyAddOption({
      steps: enabled.steps,
      target: { kind: ADD_TARGET_KIND.CONFLICT_END, parentLocalKey: 60 },
      option: { kind: ADD_ELEMENT_KIND.CONFLICT_STEP, stepType: "ai_agent" },
      context: baseContext,
    });
    expect(added.steps[0].conflictSubWorkflow).toHaveLength(1);

    const rejected = applyAddOption({
      steps: added.steps,
      target: { kind: ADD_TARGET_KIND.CONFLICT_END, parentLocalKey: 60 },
      option: {
        kind: ADD_ELEMENT_KIND.CONFLICT_STEP,
        stepType: "create_pull_request",
      },
      context: baseContext,
    });
    expect(rejected.steps[0].conflictSubWorkflow).toHaveLength(1);

    const rejectedIssueUpdate = applyAddOption({
      steps: added.steps,
      target: { kind: ADD_TARGET_KIND.CONFLICT_END, parentLocalKey: 60 },
      option: {
        kind: ADD_ELEMENT_KIND.CONFLICT_STEP,
        stepType: "issue_update",
      },
      context: baseContext,
    });
    expect(rejectedIssueUpdate.steps[0].conflictSubWorkflow).toHaveLength(1);

    const graph = buildWorkflowGraph({
      form: { branchTemplate: "{key}", steps: added.steps },
      project: baseProject,
      context: baseContext,
    });
    expect(graph.nodes.some((n) => n.id === "conflict_trigger:60")).toBe(true);
    const conflictStepNode = graph.nodes.find((n) =>
      n.id.startsWith("conflict_step:60:"),
    );
    expect((conflictStepNode?.data as StepNodeData).badge).toBe("C1");
    expect(
      graph.edges.some(
        (e) =>
          e.source === "step:60" &&
          e.target === "conflict_trigger:60" &&
          e.type === WORKFLOW_EDGE_TYPE.CONFLICT_BRANCH,
      ),
    ).toBe(true);
  });

  it("limits merged sub-workflow step options to issue_update, slack_notification, script, and ai_agent", () => {
    const prStep = {
      ...makeCreatePrStep("Open PR", null, baseContext),
      localKey: 70,
      agent: "claude",
      model: "claude-sonnet-4-5",
      customTemplate: "Body",
      mergedSubWorkflow: [] as WorkflowStepDraft[],
      mergedSubWorkflowEnabled: true,
    };

    const dialog = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.MERGED_END, parentLocalKey: 70 },
      form: { branchTemplate: "{key}", steps: [prStep] },
      project: { ...baseProject, issue_source: "github" },
      context: baseContext,
    });
    expect(dialog.stepOptions.map((o) => o.stepType).sort()).toEqual([
      "ai_agent",
      "issue_update",
      "script",
      "slack_notification",
    ]);

    const addedSlack = applyAddOption({
      steps: [prStep],
      target: { kind: ADD_TARGET_KIND.MERGED_END, parentLocalKey: 70 },
      option: {
        kind: ADD_ELEMENT_KIND.MERGED_STEP,
        stepType: "slack_notification",
      },
      context: baseContext,
    });
    expect(addedSlack.steps[0].mergedSubWorkflow).toHaveLength(1);
    expect(addedSlack.steps[0].mergedSubWorkflow[0].stepType).toBe(
      "slack_notification",
    );

    const rejectedCommitPush = applyAddOption({
      steps: addedSlack.steps,
      target: { kind: ADD_TARGET_KIND.MERGED_END, parentLocalKey: 70 },
      option: {
        kind: ADD_ELEMENT_KIND.MERGED_STEP,
        stepType: "commit_push",
      },
      context: baseContext,
    });
    expect(rejectedCommitPush.steps[0].mergedSubWorkflow).toHaveLength(1);

    const graph = buildWorkflowGraph({
      form: { branchTemplate: "{key}", steps: addedSlack.steps },
      project: baseProject,
      context: baseContext,
    });
    expect(graph.nodes.some((n) => n.id === "merged_trigger:70")).toBe(true);
    const mergedStepNode = graph.nodes.find((n) =>
      n.id.startsWith("merged_step:70:"),
    );
    expect((mergedStepNode?.data as StepNodeData).badge).toBe("G1");
    expect(
      graph.edges.some(
        (e) =>
          e.source === "step:70" &&
          e.target === "merged_trigger:70" &&
          e.type === WORKFLOW_EDGE_TYPE.MERGED_BRANCH,
      ),
    ).toBe(true);
  });

  it("updates, reorders, resolves, and removes merged sub-workflow steps and trigger", () => {
    const prStep = {
      ...makeCreatePrStep("Open PR", null, baseContext),
      localKey: 71,
      agent: "claude",
      model: "claude-sonnet-4-5",
      customTemplate: "Body",
      mergedSubWorkflow: [] as WorkflowStepDraft[],
      mergedSubWorkflowEnabled: true,
    };

    const withSlack = applyAddOption({
      steps: [prStep],
      target: { kind: ADD_TARGET_KIND.MERGED_END, parentLocalKey: 71 },
      option: {
        kind: ADD_ELEMENT_KIND.MERGED_STEP,
        stepType: "slack_notification",
      },
      context: baseContext,
    });
    const withScript = applyAddOption({
      steps: withSlack.steps,
      target: { kind: ADD_TARGET_KIND.MERGED_END, parentLocalKey: 71 },
      option: {
        kind: ADD_ELEMENT_KIND.MERGED_STEP,
        stepType: "script",
      },
      context: baseContext,
    });

    const [slackSub, scriptSub] = withScript.steps[0].mergedSubWorkflow;
    const triggerSelected = resolveSelectedNode(
      { branchTemplate: "{key}", steps: withScript.steps },
      mergedTriggerNodeId(71),
    );
    expect(triggerSelected?.kind).toBe(SELECTED_NODE_KIND.MERGED_TRIGGER);
    expect(
      getSelectedNodeTitle(triggerSelected, {
        project: baseProject,
        context: baseContext,
      }),
    ).toBe("PR Merged Sub-Workflow");

    const scriptSelected = resolveSelectedNode(
      { branchTemplate: "{key}", steps: withScript.steps },
      mergedStepNodeId(71, scriptSub.localKey),
    );
    expect(scriptSelected?.kind).toBe(SELECTED_NODE_KIND.MERGED_STEP);

    const moved = moveMergedStepInList(withScript.steps, 0, 1, -1);
    expect(moved[0].mergedSubWorkflow.map((s) => s.localKey)).toEqual([
      scriptSub.localKey,
      slackSub.localKey,
    ]);

    const afterRemoveOne = removeMergedStepFromList(moved, 0, 0);
    expect(afterRemoveOne[0].mergedSubWorkflow.map((s) => s.localKey)).toEqual([
      slackSub.localKey,
    ]);
    expect(afterRemoveOne[0].mergedSubWorkflowEnabled).toBe(true);

    const afterRemoveAll = removeMergedSubWorkflowInList(afterRemoveOne, 0);
    expect(afterRemoveAll[0].mergedSubWorkflow).toEqual([]);
    expect(afterRemoveAll[0].mergedSubWorkflowEnabled).toBe(false);
  });

  it("attaches, configures, reorders, resolves, and removes action failure sub-workflows on create_pull_request steps", () => {
    const prStep = {
      ...makeCreatePrStep("Open PR", null, baseContext),
      localKey: 80,
      agent: "claude",
      model: "claude-sonnet-4-5",
      customTemplate: "Body",
    };

    const attached = applyAddOption({
      steps: [prStep],
      target: { kind: ADD_TARGET_KIND.STEP, stepLocalKey: 80 },
      option: { kind: ADD_ELEMENT_KIND.ACTION_FAILURE_SUB_WORKFLOW },
      context: baseContext,
    });
    expect(attached.selectedNodeId).toBe(actionFailureTriggerNodeId(80));
    expect(attached.steps[0].actionFailureSubWorkflow).toEqual({
      watchedWorkflows: [],
      autoRetry: false,
      steps: [],
    });

    const configured = updateActionFailureSubWorkflowInList(attached.steps, 0, {
      watchedWorkflows: [".github/workflows/ci.yml"],
      autoRetry: true,
    });
    expect(configured[0].actionFailureSubWorkflow?.watchedWorkflows).toEqual([
      ".github/workflows/ci.yml",
    ]);
    expect(configured[0].actionFailureSubWorkflow?.autoRetry).toBe(true);

    // Sub-workflow add options disallow nested create_pull_request
    const endOpts = getAddableOptionsForTarget({
      target: { kind: ADD_TARGET_KIND.ACTION_FAILURE_END, parentLocalKey: 80 },
      form: { branchTemplate: "{key}", steps: configured },
      project: baseProject,
      context: baseContext,
    });
    expect(endOpts.stepOptions.map((o) => o.stepType)).not.toContain(
      "create_pull_request",
    );

    const withAi = applyAddOption({
      steps: configured,
      target: { kind: ADD_TARGET_KIND.ACTION_FAILURE_END, parentLocalKey: 80 },
      option: {
        kind: ADD_ELEMENT_KIND.ACTION_FAILURE_STEP,
        stepType: "ai_agent",
      },
      context: baseContext,
    });
    const withCommit = applyAddOption({
      steps: withAi.steps,
      target: { kind: ADD_TARGET_KIND.ACTION_FAILURE_END, parentLocalKey: 80 },
      option: {
        kind: ADD_ELEMENT_KIND.ACTION_FAILURE_STEP,
        stepType: "commit_push",
      },
      context: baseContext,
    });
    const [aiSub, commitSub] =
      withCommit.steps[0].actionFailureSubWorkflow!.steps;

    const graph = buildWorkflowGraph({
      form: { branchTemplate: "{key}", steps: withCommit.steps },
      project: baseProject,
      context: baseContext,
    });
    const triggerNode = graph.nodes.find(
      (n) => n.id === actionFailureTriggerNodeId(80),
    );
    expect(triggerNode?.type).toBe(WORKFLOW_NODE_TYPE.ACTION_FAILURE_TRIGGER);
    expect(
      (triggerNode?.data as ActionFailureTriggerNodeData).watchedCount,
    ).toBe(1);
    expect((triggerNode?.data as ActionFailureTriggerNodeData).autoRetry).toBe(
      true,
    );
    expect(
      graph.nodes.find((n) => n.id === addActionFailureNodeId(80)),
    ).toBeTruthy();
    expect(
      (
        graph.nodes.find(
          (n) => n.id === actionFailureStepNodeId(80, aiSub.localKey),
        )?.data as StepNodeData
      ).badge,
    ).toBe("A1");
    expect(
      graph.edges.some(
        (e) =>
          e.source === "step:80" &&
          e.target === actionFailureTriggerNodeId(80) &&
          e.type === WORKFLOW_EDGE_TYPE.ACTION_FAILURE_BRANCH,
      ),
    ).toBe(true);

    const resolvedTrigger = resolveSelectedNode(
      { branchTemplate: "{key}", steps: withCommit.steps },
      actionFailureTriggerNodeId(80),
    );
    expect(resolvedTrigger?.kind).toBe(
      SELECTED_NODE_KIND.ACTION_FAILURE_TRIGGER,
    );
    expect(
      getSelectedNodeTitle(resolvedTrigger, {
        project: baseProject,
        context: baseContext,
      }),
    ).toBe("GitHub Action Failure Sub-Workflow");

    const resolvedStep = resolveSelectedNode(
      { branchTemplate: "{key}", steps: withCommit.steps },
      actionFailureStepNodeId(80, aiSub.localKey),
    );
    expect(resolvedStep?.kind).toBe(SELECTED_NODE_KIND.ACTION_FAILURE_STEP);

    const moved = moveActionFailureStepInList(withCommit.steps, 0, 1, -1);
    expect(
      moved[0].actionFailureSubWorkflow!.steps.map((s) => s.localKey),
    ).toEqual([commitSub.localKey, aiSub.localKey]);

    const afterRemoveStep = removeActionFailureStepFromList(moved, 0, 0);
    expect(
      afterRemoveStep[0].actionFailureSubWorkflow!.steps.map((s) => s.localKey),
    ).toEqual([aiSub.localKey]);

    const afterRemoveAll = removeActionFailureSubWorkflowInList(
      afterRemoveStep,
      0,
    );
    expect(afterRemoveAll[0].actionFailureSubWorkflow).toBeNull();
  });
});
