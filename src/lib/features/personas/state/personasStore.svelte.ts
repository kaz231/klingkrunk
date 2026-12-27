import { createPersona, listPersonas, updatePersona } from "../api.js";
import type { Persona, PersonaInput } from "../types.js";

export interface PersonasStore {
  readonly personas: Persona[];
  readonly loading: boolean;
  readonly error: string;
  refresh: () => Promise<Persona[]>;
  create: (input: PersonaInput) => Promise<Persona>;
  update: (id: number, input: PersonaInput) => Promise<Persona>;
  destroy: () => void;
}

/**
 * Create a reactive store managing saved Personas.
 */
export function createPersonasStore(): PersonasStore {
  let personas = $state<Persona[]>([]);
  let loading = $state(false);
  let error = $state("");

  let disposed = false;
  let reqSeq = 0;

  async function refresh(): Promise<Persona[]> {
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

  async function create(input: PersonaInput): Promise<Persona> {
    error = "";
    const created = await createPersona(input);
    if (!disposed) {
      personas = [created, ...personas.filter((p) => p.id !== created.id)];
    }
    return created;
  }

  async function update(id: number, input: PersonaInput): Promise<Persona> {
    error = "";
    const updated = await updatePersona(id, input);
    if (!disposed) {
      personas = [updated, ...personas.filter((p) => p.id !== updated.id)];
    }
    return updated;
  }

  function destroy(): void {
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
