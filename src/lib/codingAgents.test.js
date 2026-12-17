import { describe, expect, it, vi } from "vitest";
import {
  agentSupportsEffort,
  agentSupportsSandbox,
  ANTIGRAVITY_PERMISSION_MODES,
  buildAgentModelOptions,
  buildOrchestratorModelOptions,
  CLAUDE_PERMISSION_MODES,
  CODING_AGENT,
  decodeOrchestratorModelValue,
  DEFAULT_ORCHESTRATOR_AGENT_ID,
  DEFAULT_ORCHESTRATOR_MODEL,
  encodeOrchestratorModelValue,
  formatAgentLabel,
  getPermissionModesForAgent,
  isAntigravityAgent,
  isClaudeAgent,
  isCodingAgentWithModels,
  loadCodingAgentsAndModels,
  resolveProjectOrchestratorSettings,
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

  it("loads detected coding agents and dynamic models while handling errors and cancellation", async () => {
    const onAgentsLoaded = vi.fn();
    const onModelsLoaded = vi.fn();
    const detectCodingAgents = vi.fn().mockResolvedValue([
      { id: CODING_AGENT.CLAUDE, name: "Claude Code" },
      { id: CODING_AGENT.ANTIGRAVITY, name: "Antigravity" },
    ]);
    const listCodingAgentModels = vi
      .fn()
      .mockResolvedValue([{ id: "gemini-4", label: "Gemini 4" }]);

    await loadCodingAgentsAndModels({
      detectCodingAgents,
      listCodingAgentModels,
      onAgentsLoaded,
      onModelsLoaded,
    });
    await Promise.resolve();

    expect(onAgentsLoaded).toHaveBeenCalledWith([
      { id: CODING_AGENT.CLAUDE, name: "Claude Code" },
      { id: CODING_AGENT.ANTIGRAVITY, name: "Antigravity" },
    ]);
    expect(listCodingAgentModels).toHaveBeenCalledWith(
      CODING_AGENT.ANTIGRAVITY,
    );
    expect(onModelsLoaded).toHaveBeenCalledWith(CODING_AGENT.ANTIGRAVITY, [
      { id: "gemini-4", label: "Gemini 4" },
    ]);

    // Error fallback emits empty agent list
    const onErrorAgents = vi.fn();
    await loadCodingAgentsAndModels({
      detectCodingAgents: vi.fn().mockRejectedValue(new Error("boom")),
      listCodingAgentModels: vi.fn(),
      onAgentsLoaded: onErrorAgents,
      onModelsLoaded: vi.fn(),
    });
    expect(onErrorAgents).toHaveBeenCalledWith([]);

    // Cancelled calls do not invoke callbacks
    const onCancelledAgents = vi.fn();
    await loadCodingAgentsAndModels({
      detectCodingAgents: vi
        .fn()
        .mockResolvedValue([{ id: CODING_AGENT.CLAUDE }]),
      listCodingAgentModels: vi.fn(),
      onAgentsLoaded: onCancelledAgents,
      onModelsLoaded: vi.fn(),
      isCancelled: () => true,
    });
    expect(onCancelledAgents).not.toHaveBeenCalled();
  });

  it("encodes, decodes, and resolves project orchestrator model settings", () => {
    expect(
      encodeOrchestratorModelValue(
        DEFAULT_ORCHESTRATOR_AGENT_ID,
        DEFAULT_ORCHESTRATOR_MODEL,
      ),
    ).toBe("claude:sonnet");
    expect(encodeOrchestratorModelValue("claude", "")).toBe("");
    expect(decodeOrchestratorModelValue("claude:opus")).toEqual({
      agentId: "claude",
      model: "opus",
    });
    expect(decodeOrchestratorModelValue("")).toEqual({
      agentId: "",
      model: "",
    });

    const opts = buildOrchestratorModelOptions(
      { antigravity: [{ id: "gemini-4", label: "Gemini 4" }] },
      "claude",
      "custom-model",
    );
    expect(opts.map((o) => o.value)).toContain("claude:sonnet");
    expect(opts.map((o) => o.value)).toContain("antigravity:gemini-4");
    expect(opts.map((o) => o.value)).toContain("claude:custom-model");

    expect(resolveProjectOrchestratorSettings({})).toEqual({
      agentId: "claude",
      model: "sonnet",
      modelValue: "claude:sonnet",
      workflowId: null,
    });
    expect(
      resolveProjectOrchestratorSettings({
        orchestrator_agent_id: "",
        orchestrator_model: "",
        orchestrator_workflow_id: 7,
      }),
    ).toEqual({
      agentId: "",
      model: "",
      modelValue: "",
      workflowId: 7,
    });
  });
});
