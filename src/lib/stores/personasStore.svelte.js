import { createPersona, listPersonas, updatePersona } from "../api/personas.js";

/**
 * Create a reactive store managing saved Personas.
 */
export function createPersonasStore() {
  let personas = $state([]);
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
      const list = await listPersonas();
      if (disposed || seq !== reqSeq) return personas;
      personas = Array.isArray(list) ? list : [];
      return personas;
    } catch (err) {
      if (!disposed && seq === reqSeq) {
        error = String(err);
      }
      return personas;
    } finally {
      if (!disposed && seq === reqSeq) {
        loading = false;
      }
    }
  }

  async function create(input) {
    error = "";
    const created = await createPersona(input);
    if (!disposed) {
      personas = [created, ...personas.filter((p) => p.id !== created.id)];
    }
    return created;
  }

  async function update(id, input) {
    error = "";
    const updated = await updatePersona(id, input);
    if (!disposed) {
      personas = [updated, ...personas.filter((p) => p.id !== updated.id)];
    }
    return updated;
  }

  function destroy() {
    disposed = true;
  }

  return {
    get personas() {
      return personas;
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
    destroy,
  };
}
