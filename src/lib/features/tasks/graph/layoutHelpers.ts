import { isRecord } from "$lib/shared/guards.js";
import {
  STEP_TYPE_CREATE_PR,
  type TimelineLoopGroupRun,
  type TimelineStepLike,
} from "../timeline.js";
import type { Task } from "../types.js";
import { TIMELINE_GRAPH_LAYOUT, type TimelineGraphLayout } from "./types.js";

function finiteNumberOr(
  value: unknown,
  fallback: number,
  { min = -Infinity }: { min?: number } = {},
): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min
    ? value
    : fallback;
}

/**
 * Normalizes optional partial timeline layout overrides against the default layout metrics.
 */
export function normalizeLayoutConfig(
  overrides: Partial<TimelineGraphLayout> | null | undefined,
): TimelineGraphLayout {
  if (!isRecord(overrides)) return TIMELINE_GRAPH_LAYOUT;
  return {
    mainX: finiteNumberOr(overrides.mainX, TIMELINE_GRAPH_LAYOUT.mainX),
    startY: finiteNumberOr(overrides.startY, TIMELINE_GRAPH_LAYOUT.startY),
    startWidth: finiteNumberOr(
      overrides.startWidth,
      TIMELINE_GRAPH_LAYOUT.startWidth,
      { min: 1 },
    ),
    startHeight: finiteNumberOr(
      overrides.startHeight,
      TIMELINE_GRAPH_LAYOUT.startHeight,
      { min: 1 },
    ),
    stepWidth: finiteNumberOr(
      overrides.stepWidth,
      TIMELINE_GRAPH_LAYOUT.stepWidth,
      { min: 1 },
    ),
    stepHeight: finiteNumberOr(
      overrides.stepHeight,
      TIMELINE_GRAPH_LAYOUT.stepHeight,
      { min: 1 },
    ),
    prStepExtraHeight: finiteNumberOr(
      overrides.prStepExtraHeight,
      TIMELINE_GRAPH_LAYOUT.prStepExtraHeight,
      { min: 0 },
    ),
    verticalGap: finiteNumberOr(
      overrides.verticalGap,
      TIMELINE_GRAPH_LAYOUT.verticalGap,
      { min: 0 },
    ),
    horizontalGap: finiteNumberOr(
      overrides.horizontalGap,
      TIMELINE_GRAPH_LAYOUT.horizontalGap,
      { min: 0 },
    ),
    notifyWidth: finiteNumberOr(
      overrides.notifyWidth,
      TIMELINE_GRAPH_LAYOUT.notifyWidth,
      { min: 1 },
    ),
    notifyHeight: finiteNumberOr(
      overrides.notifyHeight,
      TIMELINE_GRAPH_LAYOUT.notifyHeight,
      { min: 1 },
    ),
    branchHorizontalGap: finiteNumberOr(
      overrides.branchHorizontalGap,
      TIMELINE_GRAPH_LAYOUT.branchHorizontalGap,
      { min: 0 },
    ),
    branchVerticalGap: finiteNumberOr(
      overrides.branchVerticalGap,
      TIMELINE_GRAPH_LAYOUT.branchVerticalGap,
      { min: 0 },
    ),
    loopHeaderHeight: finiteNumberOr(
      overrides.loopHeaderHeight,
      TIMELINE_GRAPH_LAYOUT.loopHeaderHeight,
      { min: 1 },
    ),
    loopPaddingX: finiteNumberOr(
      overrides.loopPaddingX,
      TIMELINE_GRAPH_LAYOUT.loopPaddingX,
      { min: 0 },
    ),
    loopPaddingTop: finiteNumberOr(
      overrides.loopPaddingTop,
      TIMELINE_GRAPH_LAYOUT.loopPaddingTop,
      { min: 0 },
    ),
    loopPaddingBottom: finiteNumberOr(
      overrides.loopPaddingBottom,
      TIMELINE_GRAPH_LAYOUT.loopPaddingBottom,
      { min: 0 },
    ),
    loopStepGapY: finiteNumberOr(
      overrides.loopStepGapY,
      TIMELINE_GRAPH_LAYOUT.loopStepGapY,
      { min: 0 },
    ),
    loopIterGapX: finiteNumberOr(
      overrides.loopIterGapX,
      TIMELINE_GRAPH_LAYOUT.loopIterGapX,
      { min: 0 },
    ),
    loopEmptyBodyHeight: finiteNumberOr(
      overrides.loopEmptyBodyHeight,
      TIMELINE_GRAPH_LAYOUT.loopEmptyBodyHeight,
      { min: 1 },
    ),
    endWidth: finiteNumberOr(
      overrides.endWidth,
      TIMELINE_GRAPH_LAYOUT.endWidth,
      { min: 1 },
    ),
    endHeight: finiteNumberOr(
      overrides.endHeight,
      TIMELINE_GRAPH_LAYOUT.endHeight,
      { min: 1 },
    ),
    archiveWidth: finiteNumberOr(
      overrides.archiveWidth,
      TIMELINE_GRAPH_LAYOUT.archiveWidth,
      { min: 1 },
    ),
    archiveHeight: finiteNumberOr(
      overrides.archiveHeight,
      TIMELINE_GRAPH_LAYOUT.archiveHeight,
      { min: 1 },
    ),
  };
}

/**
 * Computes stacked sidekick block visibility and vertical span for Slack/issue update nodes.
 */
export function computeSidekickBlockDimensions(
  slackStep: TimelineStepLike | null | undefined,
  issueUpdateStep: TimelineStepLike | null | undefined,
  layout: TimelineGraphLayout,
): { hasSidekick: boolean; totalHeight: number } {
  const count =
    (isRecord(slackStep) ? 1 : 0) + (isRecord(issueUpdateStep) ? 1 : 0);
  if (count === 0) return { hasSidekick: false, totalHeight: 0 };
  return {
    hasSidekick: true,
    totalHeight:
      count * layout.notifyHeight + (count - 1) * layout.branchVerticalGap,
  };
}

export interface LoopGroupRunDimensions {
  width: number;
  height: number;
  sidekickHeight: number;
}

export interface LoopGroupMeasuredLayout {
  width: number;
  height: number;
  iterWidths: number[];
  iterHeights: number[];
  runDimensions: Map<string, LoopGroupRunDimensions>;
}

/**
 * Measures a loop group container's dimensions and per-iteration column metrics.
 */
export function measureLoopGroupUnit(
  loopGroup: TimelineLoopGroupRun | null | undefined,
  task: Task | Record<string, unknown> | null | undefined,
  layout: TimelineGraphLayout,
): LoopGroupMeasuredLayout {
  const runDimensions = new Map<string, LoopGroupRunDimensions>();
  if (
    !loopGroup ||
    !Array.isArray(loopGroup.iterations) ||
    loopGroup.iterations.length === 0
  ) {
    return {
      width: layout.stepWidth,
      height: layout.loopHeaderHeight + layout.loopEmptyBodyHeight,
      iterWidths: [],
      iterHeights: [],
      runDimensions,
    };
  }

  const iterWidths: number[] = [];
  const iterHeights: number[] = [];

  for (const iter of loopGroup.iterations) {
    let colWidth = layout.stepWidth;
    let colHeight = 0;

    for (let i = 0; i < iter.runs.length; i += 1) {
      const run = iter.runs[i];
      const isPrStep = run.step.step_type === STEP_TYPE_CREATE_PR;
      const baseHeight =
        layout.stepHeight +
        (isPrStep && isRecord(task) && task.pr_url
          ? layout.prStepExtraHeight
          : 0);
      const sidekick = computeSidekickBlockDimensions(
        run.slackNotifyStep,
        run.issueUpdateStep,
        layout,
      );
      const rowHeight = Math.max(baseHeight, sidekick.totalHeight);
      const rowWidth = sidekick.hasSidekick
        ? layout.stepWidth + layout.horizontalGap + layout.notifyWidth
        : layout.stepWidth;

      colWidth = Math.max(colWidth, rowWidth);
      colHeight += rowHeight + (i > 0 ? layout.loopStepGapY : 0);
      runDimensions.set(run.id, {
        width: layout.stepWidth,
        height: baseHeight,
        sidekickHeight: sidekick.totalHeight,
      });
    }

    iterWidths.push(colWidth);
    iterHeights.push(colHeight);
  }

  const bodyWidth =
    iterWidths.reduce((sum, w) => sum + w, 0) +
    Math.max(0, iterWidths.length - 1) * layout.loopIterGapX;
  const bodyHeight = Math.max(0, ...iterHeights);

  return {
    width: Math.max(layout.stepWidth, bodyWidth + layout.loopPaddingX * 2),
    height:
      layout.loopHeaderHeight +
      layout.loopPaddingTop +
      bodyHeight +
      layout.loopPaddingBottom,
    iterWidths,
    iterHeights,
    runDimensions,
  };
}
