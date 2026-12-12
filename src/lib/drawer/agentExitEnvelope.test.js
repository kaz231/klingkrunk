import { describe, expect, it } from "vitest";
import { parseLatestAgentExitEnvelope } from "./agentExitEnvelope.js";

describe("parseLatestAgentExitEnvelope", () => {
  it("extracts the latest valid JSON exit envelope from multi-turn logs", () => {
    const logs = [
      "[Tool: Read (src/lib.rs)]",
      '{"requires_approval":"yes","approval_request":"Edit schema.rs?","summary":"Needs approval","code_was_modified":"no"}',
      "[User approved request. Continuing session...]",
      "Updated schema and tests.",
      '{"requires_approval":"no","approval_request":"","summary":"Updated schema and tests","code_was_modified":"yes"}',
      "Completed Claude Code (exit 0).",
    ].join("\n");

    expect(parseLatestAgentExitEnvelope(logs)).toEqual({
      requires_approval: "no",
      approval_request: "",
      summary: "Updated schema and tests",
      code_was_modified: "yes",
    });
  });

  it("returns null for empty, non-JSON, or invalid envelope logs", () => {
    expect(parseLatestAgentExitEnvelope("")).toBeNull();
    expect(parseLatestAgentExitEnvelope(null)).toBeNull();
    expect(parseLatestAgentExitEnvelope("Plain agent log output")).toBeNull();
    expect(
      parseLatestAgentExitEnvelope(
        '{"requires_approval":true,"approval_request":"","summary":"bad","code_was_modified":"no"}',
      ),
    ).toBeNull();
    expect(
      parseLatestAgentExitEnvelope(
        '{"requires_approval":"yes","approval_request":"  ","summary":"bad","code_was_modified":"no"}',
      ),
    ).toBeNull();
  });
});
