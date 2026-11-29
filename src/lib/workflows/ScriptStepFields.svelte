<script>
  let { step, onUpdate } = $props();
</script>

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

  <div>
    <label
      for="wf-step-cmd-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Command
    </label>
    <input
      id="wf-step-cmd-{step.localKey}"
      type="text"
      value={step.command}
      oninput={(e) => onUpdate({ command: e.currentTarget.value })}
      placeholder="e.g. pnpm install"
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    />
  </div>
</div>
