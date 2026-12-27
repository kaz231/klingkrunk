<script lang="ts">
  import type { MakefileInfo } from "$lib/features/projects";
  import {
    applyMakefilePathChange,
    formatMakefileCommandPreview,
    formatMakefileDirectory,
    formatMakefilePath,
  } from "../stepSchema.js";
  import type { MakefileStepDraft } from "../types.js";

  interface Props {
    step: MakefileStepDraft;
    goMakefiles?: MakefileInfo[];
    onUpdate: (patch: Partial<MakefileStepDraft>) => void;
  }

  let { step, goMakefiles = [], onUpdate }: Props = $props();

  let makefileOptions = $derived(
    goMakefiles.map((mk) => ({
      path: formatMakefilePath(mk),
      label:
        mk.cwd === "." ? `${mk.filename} (root)` : `${mk.cwd}/${mk.filename}`,
      targets: mk.targets ?? [],
    })),
  );

  let selectedMakefile = $derived(
    step.makefilePath
      ? (makefileOptions.find((m) => m.path === step.makefilePath) ?? null)
      : (makefileOptions[0] ?? null),
  );

  let hasMissingMakefile = $derived(
    Boolean(step.makefilePath) &&
      makefileOptions.length > 0 &&
      !makefileOptions.some((m) => m.path === step.makefilePath),
  );

  let availableTargets = $derived(selectedMakefile?.targets ?? []);

  let hasMissingTarget = $derived(
    Boolean(step.target) &&
      makefileOptions.length > 0 &&
      !availableTargets.includes(step.target),
  );

  let previewDir = $derived(formatMakefileDirectory(step.makefilePath));
</script>

<div class="grid gap-ui-3 sm:grid-cols-2">
  <div>
    <label
      for="wf-step-label-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Label <span class="text-text-subtle">(optional)</span>
    </label>
    <input
      id="wf-step-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Run Go tests"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-mk-path-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Makefile
    </label>
    <select
      id="wf-mk-path-{step.localKey}"
      value={step.makefilePath}
      onchange={(e) =>
        onUpdate(
          applyMakefilePathChange(step, e.currentTarget.value, goMakefiles),
        )}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      {#if hasMissingMakefile}
        <option value={step.makefilePath}>
          {step.makefilePath} (not found)
        </option>
      {/if}
      {#each makefileOptions as mk (mk.path)}
        <option value={mk.path}>{mk.label}</option>
      {/each}
      {#if makefileOptions.length === 0 && !hasMissingMakefile}
        <option value={step.makefilePath || "Makefile"}>
          {step.makefilePath || "Makefile"}
        </option>
      {/if}
    </select>
  </div>

  <div>
    <label
      for="wf-mk-target-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Target
    </label>
    <select
      id="wf-mk-target-{step.localKey}"
      value={step.target}
      onchange={(e) => onUpdate({ target: e.currentTarget.value })}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      {#if hasMissingTarget}
        <option value={step.target}>
          {step.target} (not in Makefile)
        </option>
      {/if}
      {#each availableTargets as targetName (targetName)}
        <option value={targetName}>{targetName}</option>
      {/each}
      {#if availableTargets.length === 0 && !hasMissingTarget}
        <option value={step.target || ""}>
          {step.target || "No targets found"}
        </option>
      {/if}
    </select>
  </div>

  <div>
    <label
      for="wf-mk-args-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Additional Arguments <span class="text-text-subtle">(optional)</span>
    </label>
    <input
      id="wf-mk-args-{step.localKey}"
      type="text"
      value={step.args}
      oninput={(e) => onUpdate({ args: e.currentTarget.value })}
      placeholder="e.g. -j4 or GOFLAGS=-race"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>
</div>

<div
  class="rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3 py-ui-2 text-caption text-text-muted"
>
  <span class="font-medium text-text-subtle uppercase">Command:</span>
  <code class="ml-ui-1-5 font-ui-mono text-accent-info-text">
    {formatMakefileCommandPreview(step)}
  </code>
  {#if previewDir}
    <span class="ml-ui-2 text-text-subtle">
      in <code class="font-ui-mono text-text-secondary">{previewDir}</code>
    </span>
  {/if}
</div>
