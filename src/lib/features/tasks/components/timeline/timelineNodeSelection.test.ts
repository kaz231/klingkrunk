// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  handleTimelineNodeKeydown,
  TIMELINE_SELECTED_NODE_CLASSES,
  type TimelineNodeKeyEventLike,
} from "./timelineNodeSelection.js";

function makeKeyEvent(
  key: string,
  { sameTarget = true }: { sameTarget?: boolean } = {},
): TimelineNodeKeyEventLike {
  const container = {};
  return {
    key,
    target: sameTarget ? container : {},
    currentTarget: container,
    preventDefault: vi.fn(),
  };
}

describe("timelineNodeSelection", () => {
  it("defines canonical selected node ring-2 and accent border classes", () => {
    const tokens = TIMELINE_SELECTED_NODE_CLASSES.split(/\s+/);
    expect(tokens).toContain("border-accent-primary");
    expect(tokens).toContain("bg-surface-base/95");
    expect(tokens).toContain("ring-2");
    expect(tokens).toContain("ring-accent-primary/40");
  });

  it("activates on Enter and Space when triggered directly on the container", () => {
    const onActivate = vi.fn();

    const enterEvent = makeKeyEvent("Enter");
    handleTimelineNodeKeydown(enterEvent, onActivate);
    expect(enterEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledTimes(1);

    const spaceEvent = makeKeyEvent(" ");
    handleTimelineNodeKeydown(spaceEvent, onActivate);
    expect(spaceEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it("ignores events originating from nested child controls", () => {
    const onActivate = vi.fn();

    for (const key of ["Enter", " "]) {
      const event = makeKeyEvent(key, { sameTarget: false });
      handleTimelineNodeKeydown(event, onActivate);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }

    expect(onActivate).not.toHaveBeenCalled();
  });

  it("ignores non-activation keys and handles missing callback safely", () => {
    const onActivate = vi.fn();

    for (const key of ["Escape", "Tab", "ArrowDown", "a"]) {
      const event = makeKeyEvent(key);
      handleTimelineNodeKeydown(event, onActivate);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }

    expect(onActivate).not.toHaveBeenCalled();

    const enterWithoutHandler = makeKeyEvent("Enter");
    expect(() =>
      handleTimelineNodeKeydown(enterWithoutHandler, undefined),
    ).not.toThrow();
    expect(enterWithoutHandler.preventDefault).toHaveBeenCalledTimes(1);
  });
});
