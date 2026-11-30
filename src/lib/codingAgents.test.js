import { describe, expect, it } from "vitest";
import {
  agentSupportsEffort,
  agentSupportsSandbox,
  ANTIGRAVITY_PERMISSION_MODES,
  buildAgentModelOptions,
  CLAUDE_PERMISSION_MODES,
  CODING_AGENT,
  formatAgentLabel,
  getPermissionModesForAgent,
  isAntigravityAgent,
  isClaudeAgent,
  isCodingAgentWithModels,
} from "./codingAgents.js";

describe("codingAgents helpers", () => {
  it("identifies and formats coding agent identifiers", () => {
    expect(isClaudeAgent(CODING_AGENT.CLAUDE)).toBe(true);
    expect(isClaudeAgent(CODING_AGENT.ANTIGRAVITY)).toBe(false);
    expect(isAntigravityAgent(CODING_AGENT.ANTIGRAVITY)).toBe(true);
    expect(isAntigravityAgent(CODING_AGENT.CLAUDE)).toBe(false);
    expect(isCodingAgentWithModels(CODING_AGENT.CLAUDE)).toBe(true);
    expect(isCodingAgentWithModels(CODING_AGENT.ANTIGRAVITY)).toBe(true);
    expect(isCodingAgentWithModels("codex")).toBe(false);
    expect(formatAgentLabel(CODING_AGENT.CLAUDE)).toBe("Claude Code");
    expect(formatAgentLabel(CODING_AGENT.ANTIGRAVITY)).toBe("Antigravity");
    expect(formatAgentLabel("codex")).toBe("codex");
    expect(formatAgentLabel(null)).toBe("");
  });

  it("exposes agent-specific capabilities and permission modes", () => {
    expect(agentSupportsEffort(CODING_AGENT.CLAUDE)).toBe(true);
    expect(agentSupportsEffort(CODING_AGENT.ANTIGRAVITY)).toBe(false);
    expect(agentSupportsSandbox(CODING_AGENT.CLAUDE)).toBe(false);
    expect(agentSupportsSandbox(CODING_AGENT.ANTIGRAVITY)).toBe(true);
    expect(getPermissionModesForAgent(CODING_AGENT.CLAUDE)).toEqual(
      CLAUDE_PERMISSION_MODES,
    );
    expect(getPermissionModesForAgent(CODING_AGENT.ANTIGRAVITY)).toEqual(
      ANTIGRAVITY_PERMISSION_MODES,
    );
  });

  it("builds dynamic model options and preserves saved custom model IDs", () => {
    const dynamicModels = {
      antigravity: [
        { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
      ],
    };
    expect(
      buildAgentModelOptions(CODING_AGENT.ANTIGRAVITY, dynamicModels, ""),
    ).toEqual([
      { value: "", label: "Default" },
      { value: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
    ]);
    expect(
      buildAgentModelOptions(
        CODING_AGENT.ANTIGRAVITY,
        dynamicModels,
        "legacy-model-id",
      ),
    ).toEqual([
      { value: "", label: "Default" },
      { value: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
      { value: "legacy-model-id", label: "legacy-model-id" },
    ]);
  });
});
