import {
  WORKFLOW_GRAPH_NODE_TYPE,
  type WorkflowFormState,
  type WorkflowGraphEdgeDraft,
  type WorkflowLoopGroupDraft,
  type WorkflowNodeEvent,
  type WorkflowStepContext,
} from "../types.js";
import {
  addEdgeToForm,
  applyAddOption,
  createLoopGroupFromNodeInForm,
  loopGroupCanvasId,
  removeEdgeFromForm,
  removeLoopGroupFromForm,
  removeNodeFromForm,
  SELECTED_NODE_KIND,
  setNodeLoopGroupMembershipInForm,
  updateEdgeInForm,
  updateLoopGroupInForm,
  updateNodeMetaInForm,
  updateNodeStepInForm,
  type SelectedNode,
  type StepPatch,
} from "../workflowGraph.js";
import type { ConfirmAddWorkflowNodePayload } from "./AddWorkflowNodeDialog.svelte";

export interface WorkflowGraphActionDeps {
  getForm: () => WorkflowFormState;
  getStepContext: () => WorkflowStepContext;
  getSelectedNode: () => SelectedNode | null;
  setSelectedNodeId: (nodeId: string | null) => void;
  clearAddDialog: () => void;
}

export interface WorkflowGraphActions {
  confirmAddNode: (payload: ConfirmAddWorkflowNodePayload) => void;
  updateStart: (patch: {
    branchTemplate?: string;
    baseBranch?: string;
  }) => void;
  updateStep: (nodeKey: string, patch: StepPatch) => void;
  updateEndLabel: (nodeKey: string, label: string) => void;
  removeNode: (nodeKey: string) => void;
  assignLoopGroup: (nodeKey: string, groupKey: string | null) => void;
  createLoopGroupFromNode: (entryNodeKey: string) => void;
  createLoopGroupFromCanvas: () => void;
  updateLoopGroup: (
    groupKey: string,
    patch: Partial<
      Pick<WorkflowLoopGroupDraft, "label" | "iterationLimit" | "entryNodeKey">
    >,
  ) => void;
  toggleLoopMember: (
    groupKey: string,
    nodeKey: string,
    included: boolean,
  ) => void;
  removeLoopGroup: (groupKey: string) => void;
  addEdge: (
    sourceNodeKey: string,
    event: WorkflowNodeEvent,
    targetNodeKey: string,
  ) => void;
  updateEdge: (
    edgeLocalKey: number,
    patch: Partial<Pick<WorkflowGraphEdgeDraft, "event" | "targetNodeKey">>,
  ) => void;
  removeEdge: (edgeLocalKey: number) => void;
}

export function createWorkflowGraphActions(
  deps: WorkflowGraphActionDeps,
): WorkflowGraphActions {
  function createLoopGroupFromNode(entryNodeKey: string) {
    const form = deps.getForm();
    const created = createLoopGroupFromNodeInForm(form, entryNodeKey);
    form.nodes = created.nodes;
    form.loopGroups = created.loopGroups;
    deps.setSelectedNodeId(loopGroupCanvasId(created.createdGroup.groupKey));
  }

  return {
    confirmAddNode(payload) {
      const form = deps.getForm();
      const result = applyAddOption({
        form,
        sourceNodeKey: payload.sourceNodeKey,
        event: payload.event,
        option: payload.option,
        branchMode: payload.branchMode,
        context: deps.getStepContext(),
      });
      form.nodes = result.nodes;
      form.edges = result.edges;
      form.loopGroups = result.loopGroups;
      deps.clearAddDialog();
      if (result.selectedNodeId) {
        deps.setSelectedNodeId(result.selectedNodeId);
      }
    },

    updateStart(patch) {
      Object.assign(deps.getForm(), patch);
    },

    updateStep(nodeKey, patch) {
      const form = deps.getForm();
      form.nodes = updateNodeStepInForm(form, nodeKey, patch);
    },

    updateEndLabel(nodeKey, label) {
      const form = deps.getForm();
      form.nodes = updateNodeMetaInForm(form, nodeKey, { label });
    },

    removeNode(nodeKey) {
      const form = deps.getForm();
      const next = removeNodeFromForm(form, nodeKey);
      form.nodes = next.nodes;
      form.edges = next.edges;
      form.loopGroups = next.loopGroups;
      deps.setSelectedNodeId(null);
    },

    assignLoopGroup(nodeKey, groupKey) {
      const form = deps.getForm();
      if (groupKey) {
        const next = setNodeLoopGroupMembershipInForm(
          form,
          groupKey,
          nodeKey,
          true,
        );
        form.nodes = next.nodes;
        form.loopGroups = next.loopGroups;
      } else {
        const currentNode = form.nodes.find((n) => n.nodeKey === nodeKey);
        if (currentNode?.loopGroupKey) {
          const next = setNodeLoopGroupMembershipInForm(
            form,
            currentNode.loopGroupKey,
            nodeKey,
            false,
          );
          form.nodes = next.nodes;
          form.loopGroups = next.loopGroups;
        }
      }
    },

    createLoopGroupFromNode,

    createLoopGroupFromCanvas() {
      const form = deps.getForm();
      const candidate =
        form.nodes.find(
          (n) =>
            n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
            n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END &&
            !n.loopGroupKey,
        ) ??
        form.nodes.find(
          (n) =>
            n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
            n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
        );
      if (!candidate) return;
      createLoopGroupFromNode(candidate.nodeKey);
    },

    updateLoopGroup(groupKey, patch) {
      const form = deps.getForm();
      form.loopGroups = updateLoopGroupInForm(form, groupKey, patch);
    },

    toggleLoopMember(groupKey, nodeKey, included) {
      const form = deps.getForm();
      const next = setNodeLoopGroupMembershipInForm(
        form,
        groupKey,
        nodeKey,
        included,
      );
      form.nodes = next.nodes;
      form.loopGroups = next.loopGroups;
    },

    removeLoopGroup(groupKey) {
      const form = deps.getForm();
      const next = removeLoopGroupFromForm(form, groupKey);
      form.nodes = next.nodes;
      form.loopGroups = next.loopGroups;
      deps.setSelectedNodeId(null);
    },

    addEdge(sourceNodeKey, event, targetNodeKey) {
      const form = deps.getForm();
      form.edges = addEdgeToForm(form, sourceNodeKey, event, targetNodeKey);
    },

    updateEdge(edgeLocalKey, patch) {
      const form = deps.getForm();
      form.edges = updateEdgeInForm(form, edgeLocalKey, patch);
    },

    removeEdge(edgeLocalKey) {
      const selected = deps.getSelectedNode();
      const form = deps.getForm();
      const next = removeEdgeFromForm(form, edgeLocalKey);
      form.nodes = next.nodes;
      form.edges = next.edges;
      form.loopGroups = next.loopGroups;
      if (!selected) return;
      const selectionRemoved =
        (selected.kind === SELECTED_NODE_KIND.EDGE &&
          !next.edges.some((e) => e.localKey === selected.edge.localKey)) ||
        ((selected.kind === SELECTED_NODE_KIND.START ||
          selected.kind === SELECTED_NODE_KIND.STEP ||
          selected.kind === SELECTED_NODE_KIND.END) &&
          !next.nodes.some((n) => n.nodeKey === selected.node.nodeKey)) ||
        (selected.kind === SELECTED_NODE_KIND.LOOP_GROUP &&
          !next.loopGroups.some((g) => g.groupKey === selected.group.groupKey));
      if (selectionRemoved) {
        deps.setSelectedNodeId(null);
      }
    },
  };
}
