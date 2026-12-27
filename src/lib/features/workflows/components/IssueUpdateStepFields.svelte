<script lang="ts">
  import { STANDALONE_ISSUE_UPDATE_STATUS_CONDITIONS } from "../stepSchema.js";
  import type { IssueUpdateStepDraft, WorkflowProjectLike } from "../types.js";
  import IssueUpdateFields from "./IssueUpdateFields.svelte";

  interface Props {
    step: IssueUpdateStepDraft;
    project?: WorkflowProjectLike;
    onUpdate: (patch: Partial<IssueUpdateStepDraft>) => void;
  }

  let { step, project = null, onUpdate }: Props = $props();
</script>

<div class="space-y-ui-3">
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
      placeholder="e.g. Move issue to In Review"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <IssueUpdateFields
    localKey={step.localKey}
    value={step}
    {project}
    conditionLabel="Previous Step Status Condition"
    statusConditions={STANDALONE_ISSUE_UPDATE_STATUS_CONDITIONS}
    {onUpdate}
  />
</div>
