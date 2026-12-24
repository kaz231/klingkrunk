// @ts-check

export const CODING_AGENT = Object.freeze({
  CLAUDE: "claude",
  ANTIGRAVITY: "antigravity",
  CODEX: "codex",
});

export const LOCAL_LLM_AGENT = "local";

export const PERMISSION_MODE = Object.freeze({
  DEFAULT: "default",
  ACCEPT_EDITS: "acceptEdits",
  ACCEPT_EDITS_CLI: "accept-edits",
  PLAN: "plan",
  BYPASS_PERMISSIONS: "bypassPermissions",
});

export const CLAUDE_MODELS = [
  { value: "", label: "Default" },
  { value: "sonnet", label: "sonnet" },
  { value: "opus", label: "opus" },
  { value: "haiku", label: "haiku" },
];

export const CLAUDE_EFFORTS = [
  { value: "", label: "Default" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "max", label: "max" },
];

export const CODEX_MODELS = [
  { value: "", label: "Default" },
  { value: "gpt-6.2-sol", label: "gpt-6.2-sol" },
  { value: "gpt-6.2-astra", label: "gpt-6.2-astra" },
  { value: "gpt-6.1-terra", label: "gpt-6.1-terra" },
  { value: "gpt-6.1-sol", label: "gpt-6.1-sol" },
  { value: "gpt-6-astra", label: "gpt-6-astra" },
  { value: "gpt-6-luna", label: "gpt-6-luna" },
];

export const CODEX_EFFORTS = [
  { value: "", label: "Default" },
  { value: "low", label: "Light" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "xhigh", label: "Extra High" },
  { value: "max", label: "max" },
  { value: "ultra", label: "ultra" },
];

export const CLAUDE_PERMISSION_MODES = [
  { value: PERMISSION_MODE.DEFAULT, label: "Default (prompt as needed)" },
  { value: PERMISSION_MODE.ACCEPT_EDITS, label: "Accept Edits" },
  { value: PERMISSION_MODE.BYPASS_PERMISSIONS, label: "Bypass Permissions" },
];

export const ANTIGRAVITY_PERMISSION_MODES = [
  { value: PERMISSION_MODE.DEFAULT, label: "Default (prompt as needed)" },
  { value: PERMISSION_MODE.ACCEPT_EDITS_CLI, label: "Accept Edits" },
  { value: PERMISSION_MODE.PLAN, label: "Plan (read-only)" },
  { value: PERMISSION_MODE.BYPASS_PERMISSIONS, label: "Skip Permissions" },
];

export const CODEX_PERMISSION_MODES = [
  { value: PERMISSION_MODE.DEFAULT, label: "Default (prompt as needed)" },
  { value: PERMISSION_MODE.ACCEPT_EDITS, label: "Accept Edits" },
  { value: PERMISSION_MODE.PLAN, label: "Plan (read-only)" },
  { value: PERMISSION_MODE.BYPASS_PERMISSIONS, label: "Bypass Permissions" },
];

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function isClaudeAgent(agentId) {
  return agentId === CODING_AGENT.CLAUDE;
}

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function isAntigravityAgent(agentId) {
  return agentId === CODING_AGENT.ANTIGRAVITY;
}

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function isCodexAgent(agentId) {
  return agentId === CODING_AGENT.CODEX;
}

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function isCodingAgentWithModels(agentId) {
  return (
    isClaudeAgent(agentId) ||
    isAntigravityAgent(agentId) ||
    isCodexAgent(agentId)
  );
}

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function agentSupportsEffort(agentId) {
  return isClaudeAgent(agentId) || isCodexAgent(agentId);
}

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function agentSupportsSandbox(agentId) {
  return isAntigravityAgent(agentId) || isCodexAgent(agentId);
}

/**
 * @param {string | null | undefined} agentId
 * @returns {{ value: string, label: string }[]}
 */
export function getEffortOptionsForAgent(agentId) {
  if (isCodexAgent(agentId)) {
    return CODEX_EFFORTS;
  }
  if (isClaudeAgent(agentId)) {
    return CLAUDE_EFFORTS;
  }
  return [];
}

/**
 * @param {string | null | undefined} agentId
 * @returns {{ value: string, label: string }[]}
 */
export function getPermissionModesForAgent(agentId) {
  if (isAntigravityAgent(agentId)) {
    return ANTIGRAVITY_PERMISSION_MODES;
  }
  if (isCodexAgent(agentId)) {
    return CODEX_PERMISSION_MODES;
  }
  return CLAUDE_PERMISSION_MODES;
}

/**
 * @param {string | null | undefined} agentId
 * @param {Record<string, { id: string, label: string }[]>} [dynamicModelsByAgent]
 * @param {string | null | undefined} [currentModel]
 * @returns {{ value: string, label: string }[]}
 */
export function buildAgentModelOptions(
  agentId,
  dynamicModelsByAgent = {},
  currentModel = "",
) {
  const base = isClaudeAgent(agentId)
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
 *
 * @param {{ id: string }[]} detectedAgents
 * @param {((agentId: string) => Promise<{ id: string, label: string }[]>) | undefined} listCodingAgentModelsFn
 * @param {(agentId: string, models: { id: string, label: string }[]) => void} onModelsLoaded
 * @param {() => boolean} [isCancelled]
 */
export function loadDynamicAgentModels(
  detectedAgents,
  listCodingAgentModelsFn,
  onModelsLoaded,
  isCancelled = () => false,
) {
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
      console.warn("Failed to list Antigravity models:", err);
    });
}

/**
 * Detects available coding agents and loads dynamic model lists for supported agents.
 *
 * @param {{
 *   detectCodingAgents: () => Promise<{ id: string, name?: string, path?: string }[]>,
 *   listCodingAgentModels: (agentId: string) => Promise<{ id: string, label: string }[]>,
 *   onAgentsLoaded: (agents: { id: string, name?: string, path?: string }[]) => void,
 *   onModelsLoaded: (agentId: string, models: { id: string, label: string }[]) => void,
 *   isCancelled?: () => boolean,
 * }} params
 */
export async function loadCodingAgentsAndModels({
  detectCodingAgents,
  listCodingAgentModels,
  onAgentsLoaded,
  onModelsLoaded,
  isCancelled = () => false,
}) {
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

/**
 * @param {string | null | undefined} agentId
 * @returns {string}
 */
export function formatAgentLabel(agentId) {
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
 *
 * @param {string | null | undefined} agentId
 * @param {string | null | undefined} model
 * @returns {string}
 */
export function encodeOrchestratorModelValue(agentId, model) {
  const a = typeof agentId === "string" ? agentId.trim() : "";
  const m = typeof model === "string" ? model.trim() : "";
  if (!a || !m) return "";
  return `${a}:${m}`;
}

/**
 * Decodes an orchestrator model select value (`"agent:model"`) back into `{ agentId, model }`.
 *
 * @param {string | null | undefined} value
 * @returns {{ agentId: string, model: string }}
 */
export function decodeOrchestratorModelValue(value) {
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
 *
 * @param {Record<string, { id: string, label: string }[]>} [dynamicModelsByAgent]
 * @param {string | null | undefined} [currentAgentId]
 * @param {string | null | undefined} [currentModel]
 * @returns {{ value: string, label: string }[]}
 */
export function buildOrchestratorModelOptions(
  dynamicModelsByAgent = {},
  currentAgentId = "",
  currentModel = "",
) {
  /** @type {{ value: string, label: string }[]} */
  const options = [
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
 *
 * @param {{
 *   orchestrator_agent_id?: string | null,
 *   orchestrator_model?: string | null,
 *   orchestrator_workflow_id?: number | null,
 * } | null | undefined} project
 * @returns {{ agentId: string, model: string, modelValue: string, workflowId: number | null }}
 */
export function resolveProjectOrchestratorSettings(project) {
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
