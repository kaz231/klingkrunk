// @ts-check

export const CODING_AGENT = Object.freeze({
  CLAUDE: "claude",
});

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function isClaudeAgent(agentId) {
  return agentId === CODING_AGENT.CLAUDE;
}

/**
 * @param {string | null | undefined} agentId
 * @returns {string}
 */
export function formatAgentLabel(agentId) {
  return isClaudeAgent(agentId) ? "Claude Code" : String(agentId ?? "");
}
