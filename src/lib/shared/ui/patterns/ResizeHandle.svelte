<script>
  import { RESIZE_EDGE } from "./panelResize.js";

  const EDGE_POSITION_CLASSES = Object.freeze({
    [RESIZE_EDGE.LEFT]: "left-0 justify-start",
    [RESIZE_EDGE.RIGHT]: "right-0 justify-end",
  });

  let {
    edge = RESIZE_EDGE.LEFT,
    isResizing = false,
    enabled = true,
    ariaLabel = "Resize panel",
    title = "Drag to resize panel (ArrowLeft / ArrowRight to adjust)",
    testId = undefined,
    onpointerdown = undefined,
    onkeydown = undefined,
  } = $props();

  let edgeClass = $derived(
    EDGE_POSITION_CLASSES[edge] ?? EDGE_POSITION_CLASSES[RESIZE_EDGE.LEFT],
  );
</script>

<button
  type="button"
  aria-label={ariaLabel}
  {title}
  tabindex={enabled ? 0 : -1}
  data-testid={testId}
  {onpointerdown}
  {onkeydown}
  class="group absolute inset-y-0 z-10 flex w-2 cursor-ew-resize touch-none bg-transparent p-0 select-none focus-visible:outline-none {edgeClass}"
>
  <span
    aria-hidden="true"
    class="block h-full w-0.5 transition-colors {isResizing
      ? 'bg-accent-primary'
      : 'bg-transparent group-hover:bg-accent-primary/60 group-focus-visible:bg-accent-primary'}"
  ></span>
</button>

<style>
  :global(body[data-resizing-panel]) {
    -webkit-user-select: none;
    user-select: none;
    cursor: ew-resize;
  }
</style>
