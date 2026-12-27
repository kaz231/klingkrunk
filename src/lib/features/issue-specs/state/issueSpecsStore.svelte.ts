import { ProjectName, type ProjectNameTarget } from "$lib/features/projects";
import {
  createIssueSpec,
  deleteIssueSpec,
  listIssueSpecs,
  updateIssueSpec,
} from "../api.js";
import type { IssueSpec, IssueSpecInput } from "../types.js";

export interface IssueSpecsStore {
  readonly specs: IssueSpec[];
  readonly loading: boolean;
  readonly error: string;
  refresh: () => Promise<IssueSpec[]>;
  create: (input: IssueSpecInput) => Promise<IssueSpec>;
  update: (id: number, input: IssueSpecInput) => Promise<IssueSpec>;
  remove: (id: number) => Promise<boolean>;
  syncProjectName: (project: ProjectNameTarget | null | undefined) => void;
  destroy: () => void;
}

/**
 * Create a reactive store managing saved Issue Spec templates.
 */
export function createIssueSpecsStore(): IssueSpecsStore {
  let specs = $state<IssueSpec[]>([]);
  let loading = $state(false);
  let error = $state("");

  let disposed = false;
  let reqSeq = 0;

  async function refresh(): Promise<IssueSpec[]> {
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

  async function create(input: IssueSpecInput): Promise<IssueSpec> {
    error = "";
    const created = await createIssueSpec(input);
    if (!disposed) {
      specs = [created, ...specs.filter((s) => s.id !== created.id)];
    }
    return created;
  }

  async function update(id: number, input: IssueSpecInput): Promise<IssueSpec> {
    error = "";
    const updated = await updateIssueSpec(id, input);
    if (!disposed) {
      specs = [updated, ...specs.filter((s) => s.id !== updated.id)];
    }
    return updated;
  }

  async function remove(id: number): Promise<boolean> {
    error = "";
    const deleted = await deleteIssueSpec(id);
    if (!disposed && deleted) {
      specs = specs.filter((s) => s.id !== id);
    }
    return deleted;
  }

  function syncProjectName(
    project: ProjectNameTarget | null | undefined,
  ): void {
    if (disposed) return;
    const nextSpecs = ProjectName.syncItems(specs, project);
    if (nextSpecs !== specs) {
      specs = nextSpecs;
    }
  }

  function destroy(): void {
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
