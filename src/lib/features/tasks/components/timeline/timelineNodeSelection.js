// @ts-check

/**
 * Shared Tailwind classes applied to selected timeline node containers,
 * matching the canonical highlight of `TimelineStartNode.svelte`.
 */
export const TIMELINE_SELECTED_NODE_CLASSES =
  "border-accent-primary bg-surface-base/95 ring-2 ring-accent-primary/40";

/**
 * Activates a `role="button"` timeline node container on Enter or Space when
 * the event originates on the container itself rather than a nested control.
 * @param {KeyboardEvent} event
 * @param {(() => void) | undefined} onActivate
 */
export function handleTimelineNodeKeydown(event, onActivate) {
  if (event.target !== event.currentTarget) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    onActivate?.();
  }
}
