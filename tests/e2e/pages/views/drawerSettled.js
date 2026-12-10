/**
 * Waits for any active CSS animations/transitions on a side drawer to finish,
 * followed by two animation frames so adjacent ResizeObserver / fitView layout
 * updates settle before clicking canvas elements.
 */
export async function waitForSideDrawerSettled(drawerLocator) {
  await drawerLocator.evaluate(async (el) => {
    await new Promise((resolve) =>
      globalThis.requestAnimationFrame(() => resolve()),
    );
    const animations = el.getAnimations?.() ?? [];
    if (animations.length > 0) {
      await Promise.allSettled(animations.map((a) => a.finished));
    }
    await new Promise((resolve) =>
      globalThis.requestAnimationFrame(() =>
        globalThis.requestAnimationFrame(() => resolve()),
      ),
    );
  });
}
