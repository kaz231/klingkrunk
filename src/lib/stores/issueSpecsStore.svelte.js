import {
  createIssueSpec,
  deleteIssueSpec,
  listIssueSpecs,
  updateIssueSpec,
} from "../api/issueSpecs.js";
import { ProjectName } from "$lib/features/projects";

/**
 * Create a reactive store managing saved Issue Spec templates.
 */
export function createIssueSpecsStore() {
  let specs = $state([]);
  let loading = $state(false);
  let error = $state("");

  let disposed = false;
  let reqSeq = 0;

  async function refresh() {
    if (disposed) return [];
    const seq = ++reqSeq;
    loading = true;
    error = "";
    try {
      const list = await listIssueSpecs();
      if (disposed || seq !== reqSeq) return specs;
      specs = Array.isArray(list) ? list : [];
      return specs;
    } catch (err) {
      if (!disposed && seq === reqSeq) {
        error = String(err);
      }
      return specs;
    } finally {
      if (!disposed && seq === reqSeq) {
        loading = false;
      }
    }
  }

  async function create(input) {
    error = "";
    const created = await createIssueSpec(input);
    if (!disposed) {
      specs = [created, ...specs.filter((s) => s.id !== created.id)];
    }
    return created;
  }

  async function update(id, input) {
    error = "";
    const updated = await updateIssueSpec(id, input);
    if (!disposed) {
      specs = [updated, ...specs.filter((s) => s.id !== updated.id)];
    }
    return updated;
  }

  async function remove(id) {
    error = "";
    const deleted = await deleteIssueSpec(id);
    if (!disposed && deleted) {
      specs = specs.filter((s) => s.id !== id);
    }
    return deleted;
  }

  function syncProjectName(project) {
    if (disposed) return;
    const nextSpecs = ProjectName.syncItems(specs, project);
    if (nextSpecs !== specs) {
      specs = nextSpecs;
    }
  }

  function destroy() {
    disposed = true;
  }

  return {
    get specs() {
      return specs;
    },
    get loading() {
      return loading;
    },
    get error() {
      return error;
    },
    refresh,
    create,
    update,
    remove,
    syncProjectName,
    destroy,
  };
}
