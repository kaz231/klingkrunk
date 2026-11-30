import { describe, expect, it } from "vitest";
import {
  CODING_AGENT,
  formatAgentLabel,
  isClaudeAgent,
} from "./codingAgents.js";

describe("codingAgents helpers", () => {
  it("identifies and formats coding agent identifiers", () => {
    expect(isClaudeAgent(CODING_AGENT.CLAUDE)).toBe(true);
    expect(isClaudeAgent("codex")).toBe(false);
    expect(formatAgentLabel(CODING_AGENT.CLAUDE)).toBe("Claude Code");
    expect(formatAgentLabel("codex")).toBe("codex");
    expect(formatAgentLabel(null)).toBe("");
  });
});
