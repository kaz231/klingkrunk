import { logger } from "$lib/transport/index.js";

export const CODING_AGENT = Object.freeze({
  CLAUDE: "claude",
  ANTIGRAVITY: "antigravity",
  CODEX: "codex",
} as const);

export type CodingAgentId = (typeof CODING_AGENT)[keyof typeof CODING_AGENT];

export const PERMISSION_MODE = Object.freeze({
  DEFAULT: "default",
  ACCEPT_EDITS: "acceptEdits",
  ACCEPT_EDITS_CLI: "accept-edits",
  PLAN: "plan",
  BYPASS_PERMISSIONS: "bypassPermissions",
} as const);

export type PermissionMode =
  (typeof PERMISSION_MODE)[keyof typeof PERMISSION_MODE];

export interface SelectOption {
  value: string;
  label: string;
}

export interface DynamicAgentModel {
  id: string;
  label: string;
}

export interface DetectedCodingAgent {
  id: string;
  name?: string;
  path?: string;
}

export type DynamicModelsByAgent = Record<string, DynamicAgentModel[]>;

export interface ProjectOrchestratorRecord {
  orchestrator_agent_id?: string | null;
  orchestrator_model?: string | null;
  orchestrator_workflow_id?: number | null;
}

export interface ResolvedProjectOrchestratorSettings {
  agentId: string;
  model: string;
  modelValue: string;
  workflowId: number | null;
}

export const CLAUDE_MODELS: SelectOption[] = [
  { value: "", label: "Default" },
  { value: "sonnet", label: "sonnet" },
  { value: "opus", label: "opus" },
  { value: "haiku", label: "haiku" },
];

export const CLAUDE_EFFORTS: SelectOption[] = [
  { value: "", label: "Default" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "max", label: "max" },
];

export const CODEX_MODELS: SelectOption[] = [
  { value: "", label: "Default" },
  { value: "gpt-6.2-sol", label: "gpt-6.2-sol" },
  { value: "gpt-6.2-astra", label: "gpt-6.2-astra" },
  { value: "gpt-6.1-terra", label: "gpt-6.1-terra" },
  { value: "gpt-6.1-sol", label: "gpt-6.1-sol" },
  { value: "gpt-6-astra", label: "gpt-6-astra" },
  { value: "gpt-6-luna", label: "gpt-6-luna" },
];

export const CODEX_EFFORTS: SelectOption[] = [
  { value: "", label: "Default" },
  { value: "low", label: "Light" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "xhigh", label: "Extra High" },
  { value: "max", label: "max" },
  { value: "ultra", label: "ultra" },
];

export const CLAUDE_PERMISSION_MODES: SelectOption[] = [
  { value: PERMISSION_MODE.DEFAULT, label: "Default (prompt as needed)" },
  { value: PERMISSION_MODE.ACCEPT_EDITS, label: "Accept Edits" },
  { value: PERMISSION_MODE.BYPASS_PERMISSIONS, label: "Bypass Permissions" },
];

export const ANTIGRAVITY_PERMISSION_MODES: SelectOption[] = [
  { value: PERMISSION_MODE.DEFAULT, label: "Default (prompt as needed)" },
  { value: PERMISSION_MODE.ACCEPT_EDITS_CLI, label: "Accept Edits" },
  { value: PERMISSION_MODE.PLAN, label: "Plan (read-only)" },
  { value: PERMISSION_MODE.BYPASS_PERMISSIONS, label: "Skip Permissions" },
];

export const CODEX_PERMISSION_MODES: SelectOption[] = [
  { value: PERMISSION_MODE.DEFAULT, label: "Default (prompt as needed)" },
  { value: PERMISSION_MODE.ACCEPT_EDITS, label: "Accept Edits" },
  { value: PERMISSION_MODE.PLAN, label: "Plan (read-only)" },
  { value: PERMISSION_MODE.BYPASS_PERMISSIONS, label: "Bypass Permissions" },
];

export function isClaudeAgent(agentId: string | null | undefined): boolean {
  return agentId === CODING_AGENT.CLAUDE;
}

export function isAntigravityAgent(
  agentId: string | null | undefined,
): boolean {
  return agentId === CODING_AGENT.ANTIGRAVITY;
}

export function isCodexAgent(agentId: string | null | undefined): boolean {
  return agentId === CODING_AGENT.CODEX;
}

export function isSupportedCodingAgent(
  agentId: string | null | undefined,
): boolean {
  const normalized = String(agentId ?? "")
    .trim()
    .toLowerCase();
  return (
    isClaudeAgent(normalized) ||
    isAntigravityAgent(normalized) ||
    isCodexAgent(normalized)
  );
}

export function isCodingAgentWithModels(
  agentId: string | null | undefined,
): boolean {
  return (
    isClaudeAgent(agentId) ||
    isAntigravityAgent(agentId) ||
    isCodexAgent(agentId)
  );
}

export function agentSupportsEffort(
  agentId: string | null | undefined,
): boolean {
  return isClaudeAgent(agentId) || isCodexAgent(agentId);
}

export function agentSupportsSandbox(
  agentId: string | null | undefined,
): boolean {
  return isAntigravityAgent(agentId) || isCodexAgent(agentId);
}

export function getEffortOptionsForAgent(
  agentId: string | null | undefined,
): SelectOption[] {
  if (isCodexAgent(agentId)) {
    return CODEX_EFFORTS;
  }
  if (isClaudeAgent(agentId)) {
    return CLAUDE_EFFORTS;
  }
  return [];
}

export function getPermissionModesForAgent(
  agentId: string | null | undefined,
): SelectOption[] {
  if (isAntigravityAgent(agentId)) {
    return ANTIGRAVITY_PERMISSION_MODES;
  }
  if (isCodexAgent(agentId)) {
    return CODEX_PERMISSION_MODES;
  }
  return CLAUDE_PERMISSION_MODES;
}

export function buildAgentModelOptions(
  agentId: string | null | undefined,
  dynamicModelsByAgent: DynamicModelsByAgent = {},
  currentModel: string | null | undefined = "",
): SelectOption[] {
  const base: SelectOption[] = isClaudeAgent(agentId)
    ? CLAUDE_MODELS
    : isCodexAgent(agentId)
      ? CODEX_MODELS
      : isAntigravityAgent(agentId)
        ? [
            { value: "", label: "Default" },
            ...(dynamicModelsByAgent?.[CODING_AGENT.ANTIGRAVITY] ?? []).map(
              (m) => ({ value: m.id, label: m.label || m.id }),
            ),
          ]
        : [{ value: "", label: "Default" }];

  const trimmedCurrent = String(currentModel ?? "").trim();
  if (trimmedCurrent && !base.some((opt) => opt.value === trimmedCurrent)) {
    return [...base, { value: trimmedCurrent, label: trimmedCurrent }];
  }
  return base;
}

/**
 * Asynchronously fetches dynamic model lists for detected agents that support them
 * (currently Antigravity), swallowing errors quietly so UI remains responsive.
 */
export function loadDynamicAgentModels(
  detectedAgents: readonly DetectedCodingAgent[],
  listCodingAgentModelsFn:
    ((agentId: string) => Promise<DynamicAgentModel[]>) | undefined,
  onModelsLoaded: (agentId: string, models: DynamicAgentModel[]) => void,
  isCancelled: () => boolean = () => false,
): void {
  if (
    !detectedAgents.some((a) => isAntigravityAgent(a.id)) ||
    typeof listCodingAgentModelsFn !== "function"
  ) {
    return;
  }
  listCodingAgentModelsFn(CODING_AGENT.ANTIGRAVITY)
    .then((models) => {
      if (!isCancelled()) {
        onModelsLoaded(CODING_AGENT.ANTIGRAVITY, models ?? []);
      }
    })
    .catch((err) => {
      logger.warn(
        "shared.codingAgents",
        "Failed to list Antigravity models",
        { agent_id: CODING_AGENT.ANTIGRAVITY },
        err,
      );
    });
}

export interface LoadCodingAgentsAndModelsParams {
  detectCodingAgents: () => Promise<DetectedCodingAgent[]>;
  listCodingAgentModels: (agentId: string) => Promise<DynamicAgentModel[]>;
  onAgentsLoaded: (agents: DetectedCodingAgent[]) => void;
  onModelsLoaded: (agentId: string, models: DynamicAgentModel[]) => void;
  isCancelled?: () => boolean;
}

/**
 * Detects available coding agents and loads dynamic model lists for supported agents.
 */
export async function loadCodingAgentsAndModels({
  detectCodingAgents,
  listCodingAgentModels,
  onAgentsLoaded,
  onModelsLoaded,
  isCancelled = () => false,
}: LoadCodingAgentsAndModelsParams): Promise<void> {
  try {
    const agents = await detectCodingAgents();
    if (isCancelled()) return;
    const normalized = Array.isArray(agents) ? agents : [];
    onAgentsLoaded(normalized);
    loadDynamicAgentModels(
      normalized,
      listCodingAgentModels,
      onModelsLoaded,
      isCancelled,
    );
  } catch {
    if (!isCancelled()) {
      onAgentsLoaded([]);
    }
  }
}

export function formatAgentLabel(agentId: string | null | undefined): string {
  if (isClaudeAgent(agentId)) return "Claude Code";
  if (isAntigravityAgent(agentId)) return "Antigravity";
  if (isCodexAgent(agentId)) return "Codex";
  return String(agentId ?? "");
}

export const DEFAULT_ORCHESTRATOR_AGENT_ID = CODING_AGENT.CLAUDE;
export const DEFAULT_ORCHESTRATOR_MODEL = "sonnet";

/**
 * Encodes an `(agentId, model)` pair into a single select value (`"agent:model"`),
 * or `""` when either part is empty.
 */
export function encodeOrchestratorModelValue(
  agentId: string | null | undefined,
  model: string | null | undefined,
): string {
  const a = typeof agentId === "string" ? agentId.trim() : "";
  const m = typeof model === "string" ? model.trim() : "";
  if (!a || !m) return "";
  return `${a}:${m}`;
}

/**
 * Decodes an orchestrator model select value (`"agent:model"`) back into `{ agentId, model }`.
 */
export function decodeOrchestratorModelValue(
  value: string | null | undefined,
): { agentId: string; model: string } {
  const raw = typeof value === "string" ? value.trim() : "";
  const colonIdx = raw.indexOf(":");
  if (colonIdx <= 0 || colonIdx === raw.length - 1) {
    return { agentId: "", model: "" };
  }
  return {
    agentId: raw.slice(0, colonIdx).trim(),
    model: raw.slice(colonIdx + 1).trim(),
  };
}

/**
 * Builds the combined AI model dropdown options for project orchestrator settings.
 */
export function buildOrchestratorModelOptions(
  dynamicModelsByAgent: DynamicModelsByAgent = {},
  currentAgentId: string | null | undefined = "",
  currentModel: string | null | undefined = "",
): SelectOption[] {
  const options: SelectOption[] = [
    { value: "", label: "None (not configured)" },
    ...CLAUDE_MODELS.filter((m) => m.value).map((m) => ({
      value: encodeOrchestratorModelValue(CODING_AGENT.CLAUDE, m.value),
      label: `${formatAgentLabel(CODING_AGENT.CLAUDE)} — ${m.label}`,
    })),
    ...CODEX_MODELS.filter((m) => m.value).map((m) => ({
      value: encodeOrchestratorModelValue(CODING_AGENT.CODEX, m.value),
      label: `${formatAgentLabel(CODING_AGENT.CODEX)} — ${m.label}`,
    })),
    ...(dynamicModelsByAgent?.[CODING_AGENT.ANTIGRAVITY] ?? [])
      .filter((m) => m?.id)
      .map((m) => ({
        value: encodeOrchestratorModelValue(CODING_AGENT.ANTIGRAVITY, m.id),
        label: `${formatAgentLabel(CODING_AGENT.ANTIGRAVITY)} — ${m.label || m.id}`,
      })),
  ];

  const currentValue = encodeOrchestratorModelValue(
    currentAgentId,
    currentModel,
  );
  if (currentValue && !options.some((opt) => opt.value === currentValue)) {
    options.push({
      value: currentValue,
      label: `${formatAgentLabel(currentAgentId)} — ${currentModel}`,
    });
  }

  return options;
}

/**
 * Resolves the persisted orchestrator AI model & workflow values for a project,
 * falling back to project defaults when fields are undefined on older records.
 */
export function resolveProjectOrchestratorSettings(
  project: ProjectOrchestratorRecord | null | undefined,
): ResolvedProjectOrchestratorSettings {
  const hasAgentField =
    project != null &&
    Object.prototype.hasOwnProperty.call(project, "orchestrator_agent_id");
  const hasModelField =
    project != null &&
    Object.prototype.hasOwnProperty.call(project, "orchestrator_model");

  const agentId = hasAgentField
    ? String(project?.orchestrator_agent_id ?? "").trim()
    : DEFAULT_ORCHESTRATOR_AGENT_ID;
  const model = hasModelField
    ? String(project?.orchestrator_model ?? "").trim()
    : DEFAULT_ORCHESTRATOR_MODEL;
  const workflowId =
    typeof project?.orchestrator_workflow_id === "number"
      ? project.orchestrator_workflow_id
      : null;

  return {
    agentId,
    model,
    modelValue: encodeOrchestratorModelValue(agentId, model),
    workflowId,
  };
}
