<script lang="ts">
  import type { WorkflowNodeActionCallbacks } from "../nodes/index.js";
  import { validateWorkflowGraphDraft } from "../stepSchema.js";
  import type {
    WorkflowFormState,
    WorkflowProjectLike,
    WorkflowStepContext,
  } from "../types.js";
  import type {
    WorkflowElementHandler,
    WorkflowGraphSelection,
  } from "../workflowGraphService.js";

  interface Props {
    selected?: WorkflowGraphSelection | null;
    form: WorkflowFormState;
    project?: WorkflowProjectLike;
    context?: WorkflowStepContext;
    actions?: WorkflowNodeActionCallbacks;
  }

  let {
    selected = null,
    form,
    project = null,
    context = {},
    actions,
  }: Props = $props();

  let graphIssues = $derived(validateWorkflowGraphDraft(form));

  let resolvedConfig = $derived.by(() => {
    if (!selected) return null;
    const handler = selected.handler as WorkflowElementHandler;
    const ConfigComponent = selected.configComponent ?? handler.configComponent;
    if (!ConfigComponent) return null;
    const props =
      handler.getConfigProps?.({
        data: selected.element.data as never,
        form,
        project,
        context,
        graphIssues,
        actions,
      }) ?? {};
    return { ConfigComponent, props };
  });
</script>

{#if resolvedConfig}
  {@const ConfigComponent = resolvedConfig.ConfigComponent}
  <ConfigComponent {...resolvedConfig.props} />
{/if}
