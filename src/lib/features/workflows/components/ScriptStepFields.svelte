<script lang="ts">
  import type { ScriptStepDraft } from "../types.js";

  interface Props {
    step: ScriptStepDraft;
    onUpdate: (patch: Partial<ScriptStepDraft>) => void;
  }

  let { step, onUpdate }: Props = $props();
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
      placeholder="e.g. Install dependencies"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-step-cmd-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Command
    </label>
    <input
      id="wf-step-cmd-{step.localKey}"
      type="text"
      value={step.command}
      oninput={(e) => onUpdate({ command: e.currentTarget.value })}
      placeholder="e.g. pnpm install"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>
</div>
