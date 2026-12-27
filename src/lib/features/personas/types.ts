export const PERSONAS_PANEL_MODE = Object.freeze({
  LIST: "list",
  CREATE: "create",
  EDIT: "edit",
} as const);

export type PersonasPanelMode =
  (typeof PERSONAS_PANEL_MODE)[keyof typeof PERSONAS_PANEL_MODE];

export interface Persona {
  id: number;
  name: string;
  prompt: string;
  updated_at: string;
  created_at: string;
}

export interface PersonaInput {
  name: string;
  prompt: string;
}
