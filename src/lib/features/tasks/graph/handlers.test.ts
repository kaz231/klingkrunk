import { Position } from "@xyflow/svelte";
import { afterEach, describe, expect, it } from "vitest";
import {
  ensureAvoidRouterReady,
  resetAvoidRouterCacheForTest,
} from "$lib/shared/graph";
import { GRAPH_LAYOUT_DIRECTION } from "$lib/shared/graph";
import TimelineArchiveStep from "../components/timeline/TimelineArchiveStep.svelte";
import TimelineEndNode from "../components/timeline/TimelineEndNode.svelte";
import TimelineEventEdge from "../components/timeline/TimelineEventEdge.svelte";
import TimelineIssueUpdateNode from "../components/timeline/TimelineIssueUpdateNode.svelte";
import TimelineLoopGroupNode from "../components/timeline/TimelineLoopGroupNode.svelte";
import TimelineSlackNode from "../components/timeline/TimelineSlackNode.svelte";
import TimelineStartNode from "../components/timeline/TimelineStartNode.svelte";
import TimelineStepCard from "../components/timeline/TimelineStepCard.svelte";
import { LOOP_EXIT_STATUS, type TimelineLoopGroupRun } from "../timeline.js";
import {
  ARCHIVE_NODE_ID,
  createTimelineGraphRegistry,
  createTimelineGraphService,
  formatTimelineEdgeClass,
  START_NODE_ID,
  TIMELINE_EDGE_TYPE,
  TIMELINE_FLOW_LAYOUT,
  TIMELINE_GRAPH_LAYOUT,
  TIMELINE_HANDLE,
  TIMELINE_NODE_TYPE,
  timelineArchiveEdgeHandler,
  timelineArchiveNodeHandler,
  timelineEndNodeHandler,
  timelineEventEdgeHandler,
  timelineGraphRegistry,
  timelineGraphService,
  timelineIssueUpdateNodeHandler,
  timelineLoopGroupNodeHandler,
  timelineNotificationEdgeHandler,
  timelineSequenceEdgeHandler,
  timelineSlackNodeHandler,
  timelineStartNodeHandler,
  timelineStepNodeHandler,
  type TimelineArchiveNodeData,
  type TimelineEndNodeData,
  type TimelineGraphContext,
  type TimelineLoopGroupNodeData,
  type TimelineSidekickNodeData,
  type TimelineStartNodeData,
  type TimelineStepNodeData,
} from "./index.js";

const graphContext: TimelineGraphContext = {
  layout: TIMELINE_GRAPH_LAYOUT,
  task: null,
};

const flowContext: TimelineGraphContext = {
  layout: TIMELINE_FLOW_LAYOUT,
  task: { id: 1, pr_url: "https://github.com/acme/web/pull/10" },
};

function makeLoopGroup(withRuns = true): TimelineLoopGroupRun {
  return {
    id: "loop_group_fix",
    groupKey: "fix",
    label: "Fix Loop",
    iterationLimit: 3,
    entryNodeKey: "test",
    loopStep: {
      step_key: "loop_group_fix",
      step_type: "loop_group",
      title: "Fix Loop",
      status: "completed",
    },
    iterationCount: withRuns ? 2 : 0,
    exitStatus: LOOP_EXIT_STATUS.EXITED,
    exitLabel: "Exited at iteration 2 of 3",
    totalCost: 0.15,
    duration: "30s",
    startedAt: "2026-12-20T10:00:00Z",
    completedAt: "2026-12-20T10:00:30Z",
    iterations: withRuns
      ? [
          {
            iterationNumber: 1,
            runs: [
              {
                id: "workflow_step_1",
                stepKey: "workflow_step_1",
                nodeKey: "test",
                node: {
                  node_key: "test",
                  node_type: "script",
                  label: "Run tests",
                },
                iterationNumber: 1,
                loopGroupKey: "fix",
                loopContainerId: "loop_group_fix",
                prEventPrefix: null,
                step: {
                  step_key: "workflow_step_1",
                  step_type: "script",
                  title: "Run tests",
                  status: "failed",
                },
                telemetry: null,
                slackNotifyStep: {
                  step_key: "workflow_step_1_notify",
                  step_type: "slack_notification",
                  title: "Notify #eng",
                  status: "completed",
                },
                issueUpdateStep: null,
                prEventStep: null,
              },
            ],
          },
          {
            iterationNumber: 2,
            runs: [
              {
                id: "workflow_step_2",
                stepKey: "workflow_step_2",
                nodeKey: "test",
                node: {
                  node_key: "test",
                  node_type: "script",
                  label: "Run tests",
                },
                iterationNumber: 2,
                loopGroupKey: "fix",
                loopContainerId: "loop_group_fix",
                prEventPrefix: null,
                step: {
                  step_key: "workflow_step_2",
                  step_type: "script",
                  title: "Run tests",
                  status: "completed",
                },
                telemetry: null,
                slackNotifyStep: null,
                issueUpdateStep: null,
                prEventStep: null,
              },
            ],
          },
        ]
      : [],
  };
}

describe("timeline graph node handlers", () => {
  it("binds the expected Svelte components and structural flags on all 7 node handlers", () => {
    expect(timelineStartNodeHandler.type).toBe(TIMELINE_NODE_TYPE.START);
    expect(timelineStartNodeHandler.canvasComponent).toBe(TimelineStartNode);
    expect(timelineStartNodeHandler.isRoot).toBe(true);
    expect(timelineStartNodeHandler.canBeOrphaned).toBe(false);

    expect(timelineStepNodeHandler.type).toBe(TIMELINE_NODE_TYPE.STEP);
    expect(timelineStepNodeHandler.canvasComponent).toBe(TimelineStepCard);

    expect(timelineSlackNodeHandler.type).toBe(
      TIMELINE_NODE_TYPE.SLACK_NOTIFICATION,
    );
    expect(timelineSlackNodeHandler.canvasComponent).toBe(TimelineSlackNode);

    expect(timelineIssueUpdateNodeHandler.type).toBe(
      TIMELINE_NODE_TYPE.ISSUE_UPDATE,
    );
    expect(timelineIssueUpdateNodeHandler.canvasComponent).toBe(
      TimelineIssueUpdateNode,
    );

    expect(timelineLoopGroupNodeHandler.type).toBe(
      TIMELINE_NODE_TYPE.LOOP_GROUP,
    );
    expect(timelineLoopGroupNodeHandler.canvasComponent).toBe(
      TimelineLoopGroupNode,
    );
    expect(timelineLoopGroupNodeHandler.isContainer).toBe(true);

    expect(timelineEndNodeHandler.type).toBe(TIMELINE_NODE_TYPE.END);
    expect(timelineEndNodeHandler.canvasComponent).toBe(TimelineEndNode);
    expect(timelineEndNodeHandler.canBridgeOnRemove).toBe(false);

    expect(timelineArchiveNodeHandler.type).toBe(TIMELINE_NODE_TYPE.ARCHIVE);
    expect(timelineArchiveNodeHandler.canvasComponent).toBe(
      TimelineArchiveStep,
    );
    expect(timelineArchiveNodeHandler.canBridgeOnRemove).toBe(false);
  });

  it("computes layout sizes from context and node payloads", () => {
    const startData: TimelineStartNodeData = {
      task: { id: 1 },
      issueKey: "SF-10",
      issueSummary: "Migrate graph",
      issueProvider: "github",
    };
    expect(
      timelineStartNodeHandler.getLayoutSize(startData, graphContext),
    ).toEqual({
      width: TIMELINE_GRAPH_LAYOUT.startWidth,
      height: TIMELINE_GRAPH_LAYOUT.startHeight,
    });
    expect(
      timelineStartNodeHandler.getLayoutSize(startData, flowContext),
    ).toEqual({
      width: TIMELINE_FLOW_LAYOUT.startWidth,
      height: TIMELINE_FLOW_LAYOUT.startHeight,
    });

    const regularStep: TimelineStepNodeData = {
      step: {
        step_key: "s1",
        step_type: "script",
        title: "Test",
        status: "completed",
      },
      stepKey: "s1",
      telemetry: null,
      isWorktree: false,
      isPrStep: false,
    };
    const prStep: TimelineStepNodeData = {
      step: {
        step_key: "s2",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      stepKey: "s2",
      telemetry: null,
      isWorktree: false,
      isPrStep: true,
    };

    expect(
      timelineStepNodeHandler.getLayoutSize(regularStep, flowContext),
    ).toEqual({
      width: TIMELINE_FLOW_LAYOUT.stepWidth,
      height: TIMELINE_FLOW_LAYOUT.stepHeight,
    });
    expect(timelineStepNodeHandler.getLayoutSize(prStep, flowContext)).toEqual({
      width: TIMELINE_FLOW_LAYOUT.stepWidth,
      height:
        TIMELINE_FLOW_LAYOUT.stepHeight +
        TIMELINE_FLOW_LAYOUT.prStepExtraHeight,
    });
    expect(
      timelineStepNodeHandler.getLayoutSize(prStep, {
        layout: TIMELINE_FLOW_LAYOUT,
        task: { id: 1, pr_url: null },
      }),
    ).toEqual({
      width: TIMELINE_FLOW_LAYOUT.stepWidth,
      height: TIMELINE_FLOW_LAYOUT.stepHeight,
    });

    const sidekickData: TimelineSidekickNodeData = {
      step: { step_key: "s1_notify", title: "Notify", status: "completed" },
      stepKey: "s1_notify",
      parentStepKey: "s1",
    };
    expect(
      timelineSlackNodeHandler.getLayoutSize(sidekickData, flowContext),
    ).toEqual({
      width: TIMELINE_FLOW_LAYOUT.notifyWidth,
      height: TIMELINE_FLOW_LAYOUT.notifyHeight,
    });
    expect(
      timelineIssueUpdateNodeHandler.getLayoutSize(sidekickData, flowContext),
    ).toEqual({
      width: TIMELINE_FLOW_LAYOUT.notifyWidth,
      height: TIMELINE_FLOW_LAYOUT.notifyHeight,
    });

    const emptyLoopData: TimelineLoopGroupNodeData = {
      loopGroup: makeLoopGroup(false),
      step: null,
      stepKey: "loop_group_fix",
      groupKey: "fix",
      label: "Fix Loop",
      iterationCount: 0,
      iterationLimit: 3,
      exitStatus: LOOP_EXIT_STATUS.LIMIT_EXPIRED,
      exitLabel: "",
      duration: "",
      totalCost: 0,
    };
    expect(
      timelineLoopGroupNodeHandler.getLayoutSize(emptyLoopData, graphContext),
    ).toEqual({
      width: TIMELINE_GRAPH_LAYOUT.stepWidth,
      height:
        TIMELINE_GRAPH_LAYOUT.loopHeaderHeight +
        TIMELINE_GRAPH_LAYOUT.loopEmptyBodyHeight,
    });

    const populatedLoopData: TimelineLoopGroupNodeData = {
      ...emptyLoopData,
      loopGroup: makeLoopGroup(true),
      iterationCount: 2,
    };
    const measuredPopulated = timelineLoopGroupNodeHandler.getLayoutSize(
      populatedLoopData,
      flowContext,
    );
    expect(measuredPopulated.width).toBeGreaterThan(
      TIMELINE_FLOW_LAYOUT.stepWidth * 2,
    );
    expect(measuredPopulated.height).toBeGreaterThan(
      TIMELINE_FLOW_LAYOUT.loopHeaderHeight + TIMELINE_FLOW_LAYOUT.stepHeight,
    );
    expect(
      timelineLoopGroupNodeHandler.getContainerLayoutConfig(
        populatedLoopData,
        flowContext,
      ),
    ).toMatchObject({
      direction: GRAPH_LAYOUT_DIRECTION.HORIZONTAL,
      headerHeight: TIMELINE_FLOW_LAYOUT.loopHeaderHeight,
      paddingX: TIMELINE_FLOW_LAYOUT.loopPaddingX,
    });

    const endData: TimelineEndNodeData = {
      nodeKey: "end_ok",
      label: "Completed",
      reachedStatus: "completed",
      reachedFromRunIds: ["s2"],
    };
    expect(timelineEndNodeHandler.getLayoutSize(endData, flowContext)).toEqual({
      width: TIMELINE_FLOW_LAYOUT.endWidth,
      height: TIMELINE_FLOW_LAYOUT.endHeight,
    });

    const archiveData: TimelineArchiveNodeData = {
      task: null,
      isArchived: false,
      isPrMerged: true,
    };
    expect(
      timelineArchiveNodeHandler.getLayoutSize(archiveData, flowContext),
    ).toEqual({
      width: TIMELINE_FLOW_LAYOUT.archiveWidth,
      height: TIMELINE_FLOW_LAYOUT.archiveHeight,
    });
  });

  it("validates payloads, resolves titles, actions, and highlight states", () => {
    expect(
      timelineStartNodeHandler.getTitle({
        task: null,
        issueKey: " SF-12 ",
        issueSummary: "Ignored when key present",
        issueProvider: "jira",
      }),
    ).toBe("SF-12");
    expect(
      timelineStartNodeHandler.validate(
        null as unknown as TimelineStartNodeData,
      ).isValid,
    ).toBe(false);
    expect(
      timelineStartNodeHandler.getHighlightState(
        { nodeId: START_NODE_ID },
        { layout: TIMELINE_GRAPH_LAYOUT, isTaskSelected: true },
      ).isSelected,
    ).toBe(true);

    expect(
      timelineStepNodeHandler.validate({
        step: null as unknown as Record<string, unknown>,
        stepKey: "s1",
        telemetry: null,
        isWorktree: false,
        isPrStep: false,
      }).isValid,
    ).toBe(false);
    expect(
      timelineStepNodeHandler.getHighlightState(
        {
          nodeId: "s1",
          data: {
            step: { step_key: "s1" },
            stepKey: "s1",
            telemetry: null,
            isWorktree: false,
            isPrStep: false,
          },
        },
        { layout: TIMELINE_GRAPH_LAYOUT, selectedStepKey: "s1" },
      ).isHighlighted,
    ).toBe(true);

    expect(
      timelineSlackNodeHandler.validate({} as TimelineSidekickNodeData).isValid,
    ).toBe(false);
    expect(
      timelineIssueUpdateNodeHandler.validate({} as TimelineSidekickNodeData)
        .isValid,
    ).toBe(false);

    expect(
      timelineLoopGroupNodeHandler.validate({
        groupKey: " ",
      } as TimelineLoopGroupNodeData).isValid,
    ).toBe(false);
    expect(
      timelineEndNodeHandler.validate({
        nodeKey: "",
        label: "Done",
        reachedStatus: "completed",
        reachedFromRunIds: [],
      }).isValid,
    ).toBe(false);
    expect(
      timelineArchiveNodeHandler.getTitle({
        task: null,
        isArchived: true,
        isPrMerged: true,
      }),
    ).toBe("Task archived & worktree removed");
    expect(
      timelineArchiveNodeHandler.validate(
        null as unknown as TimelineArchiveNodeData,
      ).isValid,
    ).toBe(false);

    expect(timelineStartNodeHandler.getActions()).toEqual([]);
    expect(timelineStepNodeHandler.getActions()).toEqual([]);
    expect(timelineSlackNodeHandler.getActions()).toEqual([]);
    expect(timelineIssueUpdateNodeHandler.getActions()).toEqual([]);
    expect(timelineLoopGroupNodeHandler.getActions()).toEqual([]);
    expect(timelineEndNodeHandler.getActions()).toEqual([]);
    expect(timelineArchiveNodeHandler.getActions()).toEqual([]);
  });
});

describe("timeline graph edge handlers", () => {
  afterEach(() => {
    resetAvoidRouterCacheForTest();
  });

  it("binds TimelineEventEdge for all timeline edge types so every edge uses routePath", () => {
    expect(timelineSequenceEdgeHandler.type).toBe(TIMELINE_EDGE_TYPE.SEQUENCE);
    expect(timelineSequenceEdgeHandler.canvasComponent).toBe(TimelineEventEdge);

    expect(timelineEventEdgeHandler.type).toBe(TIMELINE_EDGE_TYPE.EVENT);
    expect(timelineEventEdgeHandler.canvasComponent).toBe(TimelineEventEdge);
    expect(timelineEventEdgeHandler.allowParallel).toBe(true);

    expect(timelineNotificationEdgeHandler.type).toBe(
      TIMELINE_EDGE_TYPE.NOTIFICATION,
    );
    expect(timelineNotificationEdgeHandler.canvasComponent).toBe(
      TimelineEventEdge,
    );

    expect(timelineArchiveEdgeHandler.type).toBe(TIMELINE_EDGE_TYPE.ARCHIVE);
    expect(timelineArchiveEdgeHandler.canvasComponent).toBe(TimelineEventEdge);
  });

  it("routes all timeline edge types via libavoid-js when loaded and falls back to getSmoothStepPath when unavailable", async () => {
    resetAvoidRouterCacheForTest();
    const fallbackRouted = timelineSequenceEdgeHandler.routePath({
      edgeId: "edge:sequence:start->step_1",
      sourceX: 100,
      sourceY: 100,
      targetX: 200,
      targetY: 240,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: {},
    });
    expect(fallbackRouted.path).toContain("M100 100");

    await ensureAvoidRouterReady();
    for (const handler of [
      timelineSequenceEdgeHandler,
      timelineEventEdgeHandler,
      timelineNotificationEdgeHandler,
      timelineArchiveEdgeHandler,
    ]) {
      const routed = handler.routePath({
        edgeId: `edge:${handler.type}:s1->s3`,
        sourceX: 150,
        sourceY: 96,
        targetX: 150,
        targetY: 360,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: { sourceNodeKey: "s1", targetNodeKey: "s3" },
        obstacles: [
          { id: "s1", x: 0, y: 0, width: 300, height: 96 },
          { id: "s2", x: 0, y: 180, width: 300, height: 96 },
          { id: "s3", x: 0, y: 360, width: 300, height: 96 },
        ],
      });
      expect(routed.path).toMatch(/^M 150 96 /);
      expect(routed.path).toContain(" Q ");
      expect(Number.isFinite(routed.labelX)).toBe(true);
      expect(Number.isFinite(routed.labelY)).toBe(true);
    }
  });

  it("routes paths, resolves layout hints, checks equivalence, validates, and resolves highlights", () => {
    const routed = timelineEventEdgeHandler.routePath({
      sourceX: 100,
      sourceY: 100,
      targetX: 100,
      targetY: 240,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: { event: "completed", eventLabel: "Completed" },
    });
    expect(routed.path).toContain("M100");
    expect(Number.isFinite(routed.labelX)).toBe(true);
    expect(Number.isFinite(routed.labelY)).toBe(true);

    expect(timelineSequenceEdgeHandler.getLayoutHints()).toEqual({
      sourceHandle: TIMELINE_HANDLE.BOTTOM,
      targetHandle: TIMELINE_HANDLE.TOP,
    });
    expect(timelineNotificationEdgeHandler.getLayoutHints()).toEqual({
      participateInLayout: false,
      sourceHandle: TIMELINE_HANDLE.RIGHT,
      targetHandle: TIMELINE_HANDLE.LEFT,
    });
    expect(timelineArchiveEdgeHandler.getLayoutHints()).toEqual({
      sourceHandle: TIMELINE_HANDLE.BOTTOM,
      targetHandle: TIMELINE_HANDLE.TOP,
    });
    expect(
      timelineEventEdgeHandler.getLayoutHints({
        edgeId: "e1",
        sourceId: "s1",
        targetId: "s2",
        sourceParentId: null,
        targetParentId: null,
        isBackEdge: true,
        data: { event: "failed" },
      }),
    ).toEqual({
      sourceHandle: TIMELINE_HANDLE.BOTTOM,
      targetHandle: TIMELINE_HANDLE.TOP,
      isBackEdge: true,
    });

    expect(
      timelineEventEdgeHandler.getTitle({
        event: "failed",
        eventLabel: "Failed",
      }),
    ).toBe("Failed");
    expect(
      timelineEventEdgeHandler.isEquivalent(
        { event: "completed" },
        { event: "completed" },
      ),
    ).toBe(true);
    expect(
      timelineEventEdgeHandler.isEquivalent(
        { event: "completed" },
        { event: "failed" },
      ),
    ).toBe(false);

    expect(
      timelineEventEdgeHandler.getHighlightState({
        edgeId: "e1",
        sourceId: "s1",
        targetId: "s2",
        hoveredNodeIds: new Set(["s1"]),
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: true,
      isHighlighted: true,
    });
    expect(
      timelineEventEdgeHandler.getHighlightState({
        edgeId: "e1",
        sourceId: "s1",
        targetId: "s2",
        hoveredNodeIds: new Set(["other"]),
      }).isHighlighted,
    ).toBe(false);

    expect(
      timelineEventEdgeHandler.validate({ event: "completed" }).isValid,
    ).toBe(true);
    expect(
      timelineEventEdgeHandler.validate(
        "invalid" as unknown as Record<string, unknown>,
      ).isValid,
    ).toBe(false);
    expect(timelineEventEdgeHandler.getActions()).toEqual([]);

    expect(
      formatTimelineEdgeClass(TIMELINE_EDGE_TYPE.EVENT, { event: "failed" }),
    ).toBe("timeline-edge timeline-edge--event timeline-edge--event-failed");
    expect(formatTimelineEdgeClass(TIMELINE_EDGE_TYPE.ARCHIVE, {})).toBe(
      "timeline-edge timeline-edge--archive",
    );
  });
});

describe("timeline graph registry and shared service", () => {
  it("registers all node and edge handlers and exposes Svelte Flow component maps", () => {
    const registry = createTimelineGraphRegistry();
    expect(registry.listNodeHandlers()).toHaveLength(7);
    expect(registry.listEdgeHandlers()).toHaveLength(4);

    expect(timelineGraphRegistry.getNodeTypes()).toEqual({
      [TIMELINE_NODE_TYPE.START]: TimelineStartNode,
      [TIMELINE_NODE_TYPE.STEP]: TimelineStepCard,
      [TIMELINE_NODE_TYPE.SLACK_NOTIFICATION]: TimelineSlackNode,
      [TIMELINE_NODE_TYPE.ISSUE_UPDATE]: TimelineIssueUpdateNode,
      [TIMELINE_NODE_TYPE.LOOP_GROUP]: TimelineLoopGroupNode,
      [TIMELINE_NODE_TYPE.END]: TimelineEndNode,
      [TIMELINE_NODE_TYPE.ARCHIVE]: TimelineArchiveStep,
    });

    expect(timelineGraphRegistry.getEdgeTypes()).toEqual({
      [TIMELINE_EDGE_TYPE.SEQUENCE]: TimelineEventEdge,
      [TIMELINE_EDGE_TYPE.EVENT]: TimelineEventEdge,
      [TIMELINE_EDGE_TYPE.NOTIFICATION]: TimelineEventEdge,
      [TIMELINE_EDGE_TYPE.ARCHIVE]: TimelineEventEdge,
    });

    const service = createTimelineGraphService(registry);
    expect(service.isEditable).toBe(false);
    expect(timelineGraphService.getNodeTypes()).toEqual(
      timelineGraphRegistry.getNodeTypes(),
    );
    expect(timelineGraphService.getEdgeTypes()).toEqual(
      timelineGraphRegistry.getEdgeTypes(),
    );
  });

  it("builds graphs, computes handler sizing, and resolves edge highlights through GraphService", () => {
    const result = timelineGraphService.buildGraph(
      {
        nodes: [
          {
            id: START_NODE_ID,
            type: TIMELINE_NODE_TYPE.START,
            position: { x: 0, y: 0 },
            data: {
              task: { id: 1 },
              issueKey: "SF-1",
              issueSummary: "Start",
              issueProvider: "github",
            },
          },
          {
            id: "loop_group_fix",
            type: TIMELINE_NODE_TYPE.LOOP_GROUP,
            position: { x: 0, y: 180 },
            data: {
              loopGroup: makeLoopGroup(false),
              step: null,
              stepKey: "loop_group_fix",
              groupKey: "fix",
              label: "Fix Loop",
              iterationCount: 0,
              iterationLimit: 3,
              exitStatus: LOOP_EXIT_STATUS.EXITED,
              exitLabel: "",
              duration: "",
              totalCost: 0,
            },
          },
          {
            id: ARCHIVE_NODE_ID,
            type: TIMELINE_NODE_TYPE.ARCHIVE,
            position: { x: 0, y: 380 },
            data: { task: null, isArchived: false, isPrMerged: true },
          },
        ],
        edges: [
          {
            id: "edge:sequence:start->loop",
            type: TIMELINE_EDGE_TYPE.SEQUENCE,
            source: START_NODE_ID,
            target: "loop_group_fix",
            data: {},
          },
          {
            id: "edge:archive:loop->archive",
            type: TIMELINE_EDGE_TYPE.ARCHIVE,
            source: "loop_group_fix",
            target: ARCHIVE_NODE_ID,
            data: {},
          },
        ],
      },
      { preservePositions: true },
      flowContext,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.isValid).toBe(true);
    // Container node is emitted first by GraphService.buildGraph
    expect(result.value.nodes[0].id).toBe("loop_group_fix");
    expect(result.value.nodes[0].isContainer).toBe(true);
    expect(result.value.nodes[0].width).toBe(TIMELINE_FLOW_LAYOUT.stepWidth);

    const startNode = result.value.nodes.find((n) => n.id === START_NODE_ID)!;
    expect(startNode.isRoot).toBe(true);
    expect(startNode.width).toBe(TIMELINE_FLOW_LAYOUT.startWidth);
    expect(startNode.height).toBe(TIMELINE_FLOW_LAYOUT.startHeight);

    const highlights = timelineGraphService.resolveHighlights(
      result.value,
      { hoveredNodeIds: new Set([START_NODE_ID]) },
      flowContext,
    );
    expect(highlights.ok).toBe(true);
    if (!highlights.ok) return;
    expect(
      highlights.value.edges.get("edge:sequence:start->loop")?.isHighlighted,
    ).toBe(true);
    expect(
      highlights.value.edges.get("edge:archive:loop->archive")?.isHighlighted,
    ).toBe(false);
  });
});
