// @ts-check

export const CODING_AGENT = Object.freeze({
  CLAUDE: "claude",
  ANTIGRAVITY: "antigravity",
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
export function isCodingAgentWithModels(agentId) {
  return isClaudeAgent(agentId) || isAntigravityAgent(agentId);
}

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function agentSupportsEffort(agentId) {
  return isClaudeAgent(agentId);
}

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function agentSupportsSandbox(agentId) {
  return isAntigravityAgent(agentId);
}

/**
 * @param {string | null | undefined} agentId
 * @returns {{ value: string, label: string }[]}
 */
export function getPermissionModesForAgent(agentId) {
  if (isAntigravityAgent(agentId)) {
    return ANTIGRAVITY_PERMISSION_MODES;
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
  return String(agentId ?? "");
}
