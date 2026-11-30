// @ts-check

export const CODING_AGENT = Object.freeze({
  CLAUDE: "claude",
  ANTIGRAVITY: "antigravity",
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
  { value: "default", label: "Default (prompt as needed)" },
  { value: "acceptEdits", label: "Accept Edits" },
  { value: "bypassPermissions", label: "Bypass Permissions" },
];

export const ANTIGRAVITY_PERMISSION_MODES = [
  { value: "default", label: "Default (prompt as needed)" },
  { value: "accept-edits", label: "Accept Edits" },
  { value: "plan", label: "Plan (read-only)" },
  { value: "bypassPermissions", label: "Skip Permissions" },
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
 * @param {string | null | undefined} agentId
 * @returns {string}
 */
export function formatAgentLabel(agentId) {
  if (isClaudeAgent(agentId)) return "Claude Code";
  if (isAntigravityAgent(agentId)) return "Antigravity";
  return String(agentId ?? "");
}
