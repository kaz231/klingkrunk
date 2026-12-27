import { describe, expect, it } from "vitest";
import {
  PENDING_SPEC_TASK_STATUS,
  PENDING_SPEC_TASK_STATUS_LABEL,
  type PendingSpecTaskStatus,
  buildPendingSpecTasks,
  createSpecTabDraftState,
  formatPendingSpecTaskStatusLabel,
  resolvePendingSpecTaskStatus,
} from "./issueSpecDrafts.js";

describe("issueSpecDrafts", () => {
  it("creates clean initial draft state", () => {
    expect(createSpecTabDraftState()).toEqual({
      userDescription: "",
      reviewDraftFirst: true,
      generating: false,
      activeRequestId: null,
      progressLog: [],
      showProgressDetails: true,
      draft: null,
      draftTitle: "",
      draftDescription: "",
      draftSubtasks: [],
      regenFeedback: "",
      creating: false,
      errorMsg: "",
      epoch: 0,
      editIssue: null,
    });
  });

  it("maps draft states to describing, generating, waiting_for_approval, and regenerating", () => {
    expect(resolvePendingSpecTaskStatus(null)).toBe(
      PENDING_SPEC_TASK_STATUS.DESCRIBING,
    );
    expect(resolvePendingSpecTaskStatus(createSpecTabDraftState())).toBe(
      PENDING_SPEC_TASK_STATUS.DESCRIBING,
    );
    expect(
      resolvePendingSpecTaskStatus({
        ...createSpecTabDraftState(),
        userDescription: "Add rate limiting",
      }),
    ).toBe(PENDING_SPEC_TASK_STATUS.DESCRIBING);

    expect(
      resolvePendingSpecTaskStatus({
        ...createSpecTabDraftState(),
        generating: true,
        draft: null,
      }),
    ).toBe(PENDING_SPEC_TASK_STATUS.GENERATING);

    expect(
      resolvePendingSpecTaskStatus({
        ...createSpecTabDraftState(),
        generating: false,
        draft: { title: "Draft title", description: "Draft body" },
      }),
    ).toBe(PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL);

    expect(
      resolvePendingSpecTaskStatus({
        ...createSpecTabDraftState(),
        generating: true,
        draft: { title: "Draft title", description: "Draft body" },
      }),
    ).toBe(PENDING_SPEC_TASK_STATUS.REGENERATING);
  });

  it("formats human-readable labels for all statuses with fallback", () => {
    expect(
      formatPendingSpecTaskStatusLabel(PENDING_SPEC_TASK_STATUS.DESCRIBING),
    ).toBe(PENDING_SPEC_TASK_STATUS_LABEL[PENDING_SPEC_TASK_STATUS.DESCRIBING]);
    expect(
      formatPendingSpecTaskStatusLabel(PENDING_SPEC_TASK_STATUS.GENERATING),
    ).toBe("Generating");
    expect(
      formatPendingSpecTaskStatusLabel(
        PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL,
      ),
    ).toBe("Waiting for approval");
    expect(
      formatPendingSpecTaskStatusLabel(PENDING_SPEC_TASK_STATUS.REGENERATING),
    ).toBe("Regenerating");
    expect(
      formatPendingSpecTaskStatusLabel("unknown" as PendingSpecTaskStatus),
    ).toBe("Describing");
  });

  it("builds pending spec tasks across multiple projects and resolves titles/statuses", () => {
    expect(buildPendingSpecTasks()).toEqual([]);

    const items = buildPendingSpecTasks({
      issueTabs: [
        { id: "tab-1", projectId: 1, specId: 10, title: "Old Title" },
        { id: "tab-2", projectId: 2, specId: 20, title: "Bug Spec" },
        { id: "tab-3", projectId: 3, specId: 99, title: "Fallback Tab" },
        { id: "tab-4", projectId: 1, specId: 11, title: "Regen Spec" },
      ],
      issueTabDrafts: {
        "tab-1": { generating: false, draft: null },
        "tab-2": { generating: true, draft: null },
        "tab-3": {
          generating: false,
          draft: { title: "T", description: "D" },
        },
        "tab-4": {
          generating: true,
          draft: { title: "T2", description: "D2" },
        },
      },
      projects: [
        { id: 1, name: "alpha" },
        { id: 2, name: "beta" },
      ],
      issueSpecs: [
        { id: 10, title: "Updated Title", project_name: "alpha" },
        { id: 11, title: "Regen Spec", project_name: "alpha" },
      ],
    });

    expect(items).toEqual([
      {
        tabId: "tab-1",
        projectId: 1,
        specId: 10,
        specTitle: "Updated Title",
        projectName: "alpha",
        status: PENDING_SPEC_TASK_STATUS.DESCRIBING,
        statusLabel: "Describing",
      },
      {
        tabId: "tab-2",
        projectId: 2,
        specId: 20,
        specTitle: "Bug Spec",
        projectName: "beta",
        status: PENDING_SPEC_TASK_STATUS.GENERATING,
        statusLabel: "Generating",
      },
      {
        tabId: "tab-3",
        projectId: 3,
        specId: 99,
        specTitle: "Fallback Tab",
        projectName: "Untitled project",
        status: PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL,
        statusLabel: "Waiting for approval",
      },
      {
        tabId: "tab-4",
        projectId: 1,
        specId: 11,
        specTitle: "Regen Spec",
        projectName: "alpha",
        status: PENDING_SPEC_TASK_STATUS.REGENERATING,
        statusLabel: "Regenerating",
      },
    ]);
  });
});
