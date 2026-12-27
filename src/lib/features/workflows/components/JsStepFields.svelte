<script lang="ts">
  import type { JsInstallTarget, JsPackageInfo } from "$lib/features/projects";
  import {
    applyJsInstallCwdChange,
    applyJsScriptCwdChange,
    formatJsCommandPreview,
    formatJsInstallPreview,
  } from "../stepSchema.js";
  import type { JsInstallStepDraft, JsScriptStepDraft } from "../types.js";

  type JsStepDraft = JsScriptStepDraft | JsInstallStepDraft;

  interface Props {
    step: JsStepDraft;
    jsPackages?: JsPackageInfo[];
    jsInstallTargets?: JsInstallTarget[];
    onUpdate: (
      patch: Partial<JsScriptStepDraft> | Partial<JsInstallStepDraft>,
    ) => void;
  }

  let {
    step,
    jsPackages = [],
    jsInstallTargets = [],
    onUpdate,
  }: Props = $props();

  let selectedPkg = $derived(
    jsPackages.find((p) => p.cwd === step.cwd) ?? jsPackages[0] ?? null,
  );
  let pkgScripts = $derived(selectedPkg?.scripts ?? []);
  let hasMissingScript = $derived(
    step.stepType === "js_script" &&
      Boolean(step.script) &&
      jsPackages.length > 0 &&
      !pkgScripts.some((s) => s.name === step.script),
  );
</script>

{#if step.stepType === "js_script"}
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
        placeholder="e.g. Run unit tests"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </div>

    {#if jsPackages.length > 1}
      <div>
        <label
          for="wf-js-cwd-{step.localKey}"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Working Directory <span class="text-text-subtle">(cwd)</span>
        </label>
        <select
          id="wf-js-cwd-{step.localKey}"
          value={step.cwd}
          onchange={(e) =>
            onUpdate(
              applyJsScriptCwdChange(step, e.currentTarget.value, jsPackages),
            )}
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        >
          {#each jsPackages as pkg (pkg.cwd)}
            <option value={pkg.cwd}>
              {pkg.cwd === "." ? ". (root)" : pkg.cwd}{pkg.name
                ? ` — ${pkg.name}`
                : ""}
            </option>
          {/each}
        </select>
      </div>
    {/if}

    <div>
      <label
        for="wf-js-script-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Script
      </label>
      <select
        id="wf-js-script-{step.localKey}"
        value={step.script}
        onchange={(e) => onUpdate({ script: e.currentTarget.value })}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      >
        {#if hasMissingScript}
          <option value={step.script}>
            {step.script} (not in package.json)
          </option>
        {/if}
        {#each pkgScripts as entry (entry.name)}
          <option value={entry.name}>
            {entry.name} — {entry.command}
          </option>
        {/each}
        {#if pkgScripts.length === 0 && !hasMissingScript}
          <option value={step.script || ""}>
            {step.script || "No scripts found"}
          </option>
        {/if}
      </select>
    </div>

    <div>
      <label
        for="wf-js-args-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Additional Arguments <span class="text-text-subtle">(optional)</span>
      </label>
      <input
        id="wf-js-args-{step.localKey}"
        type="text"
        value={step.args}
        oninput={(e) => onUpdate({ args: e.currentTarget.value })}
        placeholder="e.g. --watch or --port 3000"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </div>
  </div>

  <div
    class="rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3 py-ui-2 text-caption text-text-muted"
  >
    <span class="font-medium text-text-subtle uppercase">Command:</span>
    <code class="ml-ui-1-5 font-ui-mono text-status-warning-text">
      {formatJsCommandPreview(step)}
    </code>
    {#if step.cwd && step.cwd !== "."}
      <span class="ml-ui-2 text-text-subtle">
        in <code class="font-ui-mono text-text-secondary">{step.cwd}</code>
      </span>
    {/if}
  </div>
{:else}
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
        placeholder="e.g. Install dependencies"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </div>

    {#if jsInstallTargets.length > 1}
      <div>
        <label
          for="wf-js-install-cwd-{step.localKey}"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Working Directory <span class="text-text-subtle">(cwd)</span>
        </label>
        <select
          id="wf-js-install-cwd-{step.localKey}"
          value={step.cwd}
          onchange={(e) =>
            onUpdate(
              applyJsInstallCwdChange(
                step,
                e.currentTarget.value,
                jsInstallTargets,
              ),
            )}
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        >
          {#each jsInstallTargets as target (target.cwd)}
            <option value={target.cwd}>
              {target.cwd === "." ? ". (root)" : target.cwd}{target.name
                ? ` — ${target.name}`
                : ""}
            </option>
          {/each}
        </select>
      </div>
    {/if}

    <div>
      <label
        for="wf-js-install-args-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Additional Arguments <span class="text-text-subtle">(optional)</span>
      </label>
      <input
        id="wf-js-install-args-{step.localKey}"
        type="text"
        value={step.args}
        oninput={(e) => onUpdate({ args: e.currentTarget.value })}
        placeholder="e.g. --frozen-lockfile"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </div>
  </div>

  <div
    class="rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3 py-ui-2 text-caption text-text-muted"
  >
    <span class="font-medium text-text-subtle uppercase">Command:</span>
    <code class="ml-ui-1-5 font-ui-mono text-status-warning-text">
      {formatJsInstallPreview(step)}
    </code>
    {#if step.cwd && step.cwd !== "."}
      <span class="ml-ui-2 text-text-subtle">
        in <code class="font-ui-mono text-text-secondary">{step.cwd}</code>
      </span>
    {/if}
  </div>
{/if}
