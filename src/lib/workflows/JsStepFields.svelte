<script>
  import {
    applyJsInstallCwdChange,
    applyJsScriptCwdChange,
    formatJsCommandPreview,
    formatJsInstallPreview,
  } from "./stepSchema.js";

  let { step, jsPackages = [], jsInstallTargets = [], onUpdate } = $props();

  let selectedPkg = $derived(
    jsPackages.find((p) => p.cwd === step.cwd) ?? jsPackages[0] ?? null,
  );
  let pkgScripts = $derived(selectedPkg?.scripts ?? []);
  let hasMissingScript = $derived(
    Boolean(step.script) &&
      jsPackages.length > 0 &&
      !pkgScripts.some((s) => s.name === step.script),
  );
</script>

{#if step.stepType === "js_script"}
  <div class="grid gap-3 sm:grid-cols-2">
    <div>
      <label
        for="wf-step-label-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        Label <span class="text-slate-500">(optional)</span>
      </label>
      <input
        id="wf-step-label-{step.localKey}"
        type="text"
        value={step.label}
        oninput={(e) => onUpdate({ label: e.currentTarget.value })}
        placeholder="e.g. Run unit tests"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </div>

    {#if jsPackages.length > 1}
      <div>
        <label
          for="wf-js-cwd-{step.localKey}"
          class="block text-xs font-medium text-slate-300"
        >
          Working Directory <span class="text-slate-500">(cwd)</span>
        </label>
        <select
          id="wf-js-cwd-{step.localKey}"
          value={step.cwd}
          onchange={(e) =>
            onUpdate(
              applyJsScriptCwdChange(step, e.currentTarget.value, jsPackages),
            )}
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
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
        class="block text-xs font-medium text-slate-300"
      >
        Script
      </label>
      <select
        id="wf-js-script-{step.localKey}"
        value={step.script}
        onchange={(e) => onUpdate({ script: e.currentTarget.value })}
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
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
        class="block text-xs font-medium text-slate-300"
      >
        Additional Arguments <span class="text-slate-500">(optional)</span>
      </label>
      <input
        id="wf-js-args-{step.localKey}"
        type="text"
        value={step.args}
        oninput={(e) => onUpdate({ args: e.currentTarget.value })}
        placeholder="e.g. --watch or --port 3000"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </div>
  </div>

  <div
    class="rounded-lg border border-slate-800/80 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-400"
  >
    <span class="font-medium text-slate-500 uppercase">Command:</span>
    <code class="ml-1.5 font-mono text-yellow-200">
      {formatJsCommandPreview(step)}
    </code>
    {#if step.cwd && step.cwd !== "."}
      <span class="ml-2 text-slate-500">
        in <code class="font-mono text-slate-300">{step.cwd}</code>
      </span>
    {/if}
  </div>
{:else}
  <div class="grid gap-3 sm:grid-cols-2">
    <div>
      <label
        for="wf-step-label-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        Label <span class="text-slate-500">(optional)</span>
      </label>
      <input
        id="wf-step-label-{step.localKey}"
        type="text"
        value={step.label}
        oninput={(e) => onUpdate({ label: e.currentTarget.value })}
        placeholder="e.g. Install dependencies"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </div>

    {#if jsInstallTargets.length > 1}
      <div>
        <label
          for="wf-js-install-cwd-{step.localKey}"
          class="block text-xs font-medium text-slate-300"
        >
          Working Directory <span class="text-slate-500">(cwd)</span>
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
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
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
        class="block text-xs font-medium text-slate-300"
      >
        Additional Arguments <span class="text-slate-500">(optional)</span>
      </label>
      <input
        id="wf-js-install-args-{step.localKey}"
        type="text"
        value={step.args}
        oninput={(e) => onUpdate({ args: e.currentTarget.value })}
        placeholder="e.g. --frozen-lockfile"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </div>
  </div>

  <div
    class="rounded-lg border border-slate-800/80 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-400"
  >
    <span class="font-medium text-slate-500 uppercase">Command:</span>
    <code class="ml-1.5 font-mono text-yellow-200">
      {formatJsInstallPreview(step)}
    </code>
    {#if step.cwd && step.cwd !== "."}
      <span class="ml-2 text-slate-500">
        in <code class="font-mono text-slate-300">{step.cwd}</code>
      </span>
    {/if}
  </div>
{/if}
