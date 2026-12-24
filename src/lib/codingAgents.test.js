import { describe, expect, it, vi } from "vitest";
import {
  agentSupportsEffort,
  agentSupportsSandbox,
  ANTIGRAVITY_PERMISSION_MODES,
  buildAgentModelOptions,
  buildOrchestratorModelOptions,
  CLAUDE_EFFORTS,
  CLAUDE_PERMISSION_MODES,
  CODEX_EFFORTS,
  CODEX_MODELS,
  CODEX_PERMISSION_MODES,
  CODING_AGENT,
  decodeOrchestratorModelValue,
  DEFAULT_ORCHESTRATOR_AGENT_ID,
  DEFAULT_ORCHESTRATOR_MODEL,
  encodeOrchestratorModelValue,
  formatAgentLabel,
  getEffortOptionsForAgent,
  getPermissionModesForAgent,
  isAntigravityAgent,
  isClaudeAgent,
  isCodexAgent,
  isCodingAgentWithModels,
  loadCodingAgentsAndModels,
  resolveProjectOrchestratorSettings,
} from "./codingAgents.js";

describe("codingAgents helpers", () => {
  it("identifies and formats coding agent identifiers", () => {
    expect(CODING_AGENT.CODEX).toBe("codex");
    expect(isClaudeAgent(CODING_AGENT.CLAUDE)).toBe(true);
    expect(isClaudeAgent(CODING_AGENT.ANTIGRAVITY)).toBe(false);
    expect(isClaudeAgent(CODING_AGENT.CODEX)).toBe(false);
    expect(isAntigravityAgent(CODING_AGENT.ANTIGRAVITY)).toBe(true);
    expect(isAntigravityAgent(CODING_AGENT.CLAUDE)).toBe(false);
    expect(isAntigravityAgent(CODING_AGENT.CODEX)).toBe(false);
    expect(isCodexAgent(CODING_AGENT.CODEX)).toBe(true);
    expect(isCodexAgent(CODING_AGENT.CLAUDE)).toBe(false);
    expect(isCodingAgentWithModels(CODING_AGENT.CLAUDE)).toBe(true);
    expect(isCodingAgentWithModels(CODING_AGENT.ANTIGRAVITY)).toBe(true);
    expect(isCodingAgentWithModels(CODING_AGENT.CODEX)).toBe(true);
    expect(isCodingAgentWithModels("unknown-agent")).toBe(false);
    expect(formatAgentLabel(CODING_AGENT.CLAUDE)).toBe("Claude Code");
    expect(formatAgentLabel(CODING_AGENT.ANTIGRAVITY)).toBe("Antigravity");
    expect(formatAgentLabel(CODING_AGENT.CODEX)).toBe("Codex");
    expect(formatAgentLabel("custom-agent")).toBe("custom-agent");
    expect(formatAgentLabel(null)).toBe("");
  });

  it("exposes agent-specific capabilities, efforts, and permission modes", () => {
    expect(agentSupportsEffort(CODING_AGENT.CLAUDE)).toBe(true);
    expect(agentSupportsEffort(CODING_AGENT.ANTIGRAVITY)).toBe(false);
    expect(agentSupportsEffort(CODING_AGENT.CODEX)).toBe(true);
    expect(agentSupportsSandbox(CODING_AGENT.CLAUDE)).toBe(false);
    expect(agentSupportsSandbox(CODING_AGENT.ANTIGRAVITY)).toBe(true);
    expect(agentSupportsSandbox(CODING_AGENT.CODEX)).toBe(true);
    expect(getEffortOptionsForAgent(CODING_AGENT.CLAUDE)).toEqual(
      CLAUDE_EFFORTS,
    );
    expect(getEffortOptionsForAgent(CODING_AGENT.CODEX)).toEqual(CODEX_EFFORTS);
    expect(getEffortOptionsForAgent(CODING_AGENT.ANTIGRAVITY)).toEqual([]);
    expect(CODEX_EFFORTS).toEqual([
      { value: "", label: "Default" },
      { value: "low", label: "Light" },
      { value: "medium", label: "medium" },
      { value: "high", label: "high" },
      { value: "xhigh", label: "Extra High" },
      { value: "max", label: "max" },
      { value: "ultra", label: "ultra" },
    ]);
    expect(getPermissionModesForAgent(CODING_AGENT.CLAUDE)).toEqual(
      CLAUDE_PERMISSION_MODES,
    );
    expect(getPermissionModesForAgent(CODING_AGENT.ANTIGRAVITY)).toEqual(
      ANTIGRAVITY_PERMISSION_MODES,
    );
    expect(getPermissionModesForAgent(CODING_AGENT.CODEX)).toEqual(
      CODEX_PERMISSION_MODES,
    );
  });

  it("builds Codex and dynamic model options and preserves saved custom or legacy model IDs", () => {
    expect(CODEX_MODELS).toEqual([
      { value: "", label: "Default" },
      { value: "gpt-6.2-sol", label: "gpt-6.2-sol" },
      { value: "gpt-6.2-astra", label: "gpt-6.2-astra" },
      { value: "gpt-6.1-terra", label: "gpt-6.1-terra" },
      { value: "gpt-6.1-sol", label: "gpt-6.1-sol" },
      { value: "gpt-6-astra", label: "gpt-6-astra" },
      { value: "gpt-6-luna", label: "gpt-6-luna" },
    ]);
    expect(buildAgentModelOptions(CODING_AGENT.CODEX, {}, "")).toEqual(
      CODEX_MODELS,
    );
    expect(
      buildAgentModelOptions(CODING_AGENT.CODEX, {}, "gpt-6.2-sol"),
    ).toEqual(CODEX_MODELS);
    expect(buildAgentModelOptions(CODING_AGENT.CODEX, {}, "gpt-5.5")).toEqual([
      ...CODEX_MODELS,
      { value: "gpt-5.5", label: "gpt-5.5" },
    ]);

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
    expect(opts.map((o) => o.value)).toContain("codex:gpt-6.2-sol");
    expect(opts.map((o) => o.value)).toContain("codex:gpt-6-luna");
    expect(opts.map((o) => o.value)).toContain("antigravity:gemini-4");
    expect(opts.map((o) => o.value)).toContain("claude:custom-model");
    expect(opts.find((o) => o.value === "codex:gpt-6.2-sol")?.label).toBe(
      "Codex — gpt-6.2-sol",
    );

    const legacyCodexOpts = buildOrchestratorModelOptions(
      {},
      "codex",
      "gpt-5.5",
    );
    expect(legacyCodexOpts).toContainEqual({
      value: "codex:gpt-5.5",
      label: "Codex — gpt-5.5",
    });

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
