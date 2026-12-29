import { describe, expect, it } from "vitest";
import {
  allowGraphCapability,
  createGraphValidationResult,
  denyGraphCapability,
  GRAPH_VALIDATION_SEVERITY,
  resolveDefaultEdgeHighlight,
  resolveDefaultNodeHighlight,
} from "./index.js";

describe("shared/graph/contracts", () => {
  describe("createGraphValidationResult", () => {
    it("returns a valid empty result by default", () => {
      const result = createGraphValidationResult();
      expect(result).toEqual({ isValid: true, issues: [] });
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.issues)).toBe(true);
    });

    it("keeps isValid true when only warnings are present", () => {
      const result = createGraphValidationResult([
        {
          message: "Consider adding a description",
          severity: GRAPH_VALIDATION_SEVERITY.WARNING,
          field: "description",
        },
      ]);
      expect(result.isValid).toBe(true);
      expect(result.issues).toHaveLength(1);
    });

    it("marks the result invalid when any error issue is present", () => {
      const defaultSeverity = createGraphValidationResult([
        { message: "Command is required", field: "command" },
      ]);
      expect(defaultSeverity.isValid).toBe(false);

      const explicitError = createGraphValidationResult([
        {
          message: "Optional hint",
          severity: GRAPH_VALIDATION_SEVERITY.WARNING,
        },
        {
          message: "Missing target",
          severity: GRAPH_VALIDATION_SEVERITY.ERROR,
        },
      ]);
      expect(explicitError.isValid).toBe(false);
    });
  });

  describe("resolveDefaultEdgeHighlight", () => {
    it("highlights directly selected edges", () => {
      expect(
        resolveDefaultEdgeHighlight({
          edgeId: "edge:1",
          sourceId: "node:start",
          targetId: "node:step_1",
          selectedId: "edge:1",
        }),
      ).toEqual({
        isSelected: true,
        isIncoming: false,
        isHovered: false,
        isHighlighted: true,
      });
    });

    it("highlights incoming edges targeting the selected node", () => {
      expect(
        resolveDefaultEdgeHighlight({
          edgeId: "edge:1",
          sourceId: "node:start",
          targetId: "node:step_1",
          selectedId: "node:step_1",
        }),
      ).toEqual({
        isSelected: false,
        isIncoming: true,
        isHovered: false,
        isHighlighted: true,
      });
    });

    it("highlights edges hovered directly or via either endpoint node", () => {
      expect(
        resolveDefaultEdgeHighlight({
          edgeId: "edge:1",
          sourceId: "node:start",
          targetId: "node:step_1",
          hoveredEdgeIds: new Set(["edge:1"]),
        }),
      ).toEqual({
        isSelected: false,
        isIncoming: false,
        isHovered: true,
        isHighlighted: true,
      });

      expect(
        resolveDefaultEdgeHighlight({
          edgeId: "edge:1",
          sourceId: "node:start",
          targetId: "node:step_1",
          hoveredNodeIds: new Set(["node:start"]),
        }).isHovered,
      ).toBe(true);

      expect(
        resolveDefaultEdgeHighlight({
          edgeId: "edge:1",
          sourceId: "node:start",
          targetId: "node:step_1",
          hoveredNodeIds: new Set(["node:step_1"]),
        }).isHovered,
      ).toBe(true);
    });

    it("returns unhighlighted state when neither selected nor hovered", () => {
      expect(
        resolveDefaultEdgeHighlight({
          edgeId: "edge:1",
          sourceId: "node:start",
          targetId: "node:step_1",
          selectedId: null,
          hoveredEdgeIds: new Set(["edge:other"]),
          hoveredNodeIds: new Set(["node:other"]),
        }),
      ).toEqual({
        isSelected: false,
        isIncoming: false,
        isHovered: false,
        isHighlighted: false,
      });
    });
  });

  describe("resolveDefaultNodeHighlight", () => {
    it("resolves selected, hovered, and connected highlight states", () => {
      expect(
        resolveDefaultNodeHighlight({
          nodeId: "node:1",
          selectedId: "node:1",
        }),
      ).toEqual({
        isSelected: true,
        isHovered: false,
        isConnected: false,
        isHighlighted: true,
      });

      expect(
        resolveDefaultNodeHighlight({
          nodeId: "node:1",
          hoveredNodeIds: new Set(["node:1"]),
        }),
      ).toEqual({
        isSelected: false,
        isHovered: true,
        isConnected: false,
        isHighlighted: true,
      });

      expect(
        resolveDefaultNodeHighlight({
          nodeId: "node:1",
          connectedToSelected: true,
        }),
      ).toEqual({
        isSelected: false,
        isHovered: false,
        isConnected: true,
        isHighlighted: true,
      });

      expect(
        resolveDefaultNodeHighlight({
          nodeId: "node:1",
        }),
      ).toEqual({
        isSelected: false,
        isHovered: false,
        isConnected: false,
        isHighlighted: false,
      });
    });
  });

  describe("capability helpers", () => {
    it("constructs allowed and denied capability results", () => {
      expect(allowGraphCapability()).toEqual({ allowed: true });
      expect(denyGraphCapability("Not removable")).toEqual({
        allowed: false,
        reason: "Not removable",
      });
    });
  });
});
