import { transport } from "$lib/transport/index.js";
import type { Persona, PersonaInput } from "./types.js";

export function listPersonas(): Promise<Persona[]> {
  return transport.request<Persona[]>("list_personas");
}

export function createPersona(input: PersonaInput): Promise<Persona> {
  return transport.request<Persona>("create_persona", { input });
}

export function updatePersona(
  id: number,
  input: PersonaInput,
): Promise<Persona> {
  return transport.request<Persona>("update_persona", { id, input });
}
