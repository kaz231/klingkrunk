<script lang="ts">
  import { useSvelteFlow } from "@xyflow/svelte";

  type FitViewOptions = Parameters<
    ReturnType<typeof useSvelteFlow>["fitView"]
  >[0];

  interface Props {
    containerEl?: HTMLElement | null;
    nodeIdsKey?: string;
    fitViewOptions?: FitViewOptions | undefined;
  }

  let {
    containerEl = null,
    nodeIdsKey = "",
    fitViewOptions = undefined,
  }: Props = $props();

  const { fitView } = useSvelteFlow();

  let previousNodeIdsKey: string | undefined;

  $effect(() => {
    const el = containerEl;
    if (!el || typeof ResizeObserver === "undefined") return;

    let lastWidth = el.clientWidth;
    let lastHeight = el.clientHeight;
    let rafId = 0;

    const scheduleFitView = (): void => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        fitView(fitViewOptions);
      });
    };

    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const nextWidth = Math.round(entry?.contentRect?.width ?? el.clientWidth);
      const nextHeight = Math.round(
        entry?.contentRect?.height ?? el.clientHeight,
      );
      if (nextWidth <= 0 || nextHeight <= 0) return;
      if (
        lastWidth > 0 &&
        lastHeight > 0 &&
        nextWidth === lastWidth &&
        nextHeight === lastHeight
      ) {
        return;
      }
      const hadSize = lastWidth > 0 && lastHeight > 0;
      lastWidth = nextWidth;
      lastHeight = nextHeight;
      if (hadSize) {
        scheduleFitView();
      }
    });

    observer.observe(el);

    return () => {
      observer.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  });

  $effect(() => {
    const key = nodeIdsKey;
    if (previousNodeIdsKey === undefined) {
      previousNodeIdsKey = key;
      return;
    }
    if (key === previousNodeIdsKey) return;
    previousNodeIdsKey = key;

    const rafId = requestAnimationFrame(() => {
      fitView(fitViewOptions);
    });

    return () => {
      cancelAnimationFrame(rafId);
    };
  });
</script>
