import { describe, expect, it } from "vitest";
import { LOCAL_IPC_RISK_CLASS } from "./api/approvals.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import {
  formatClientMetadata,
  formatRiskClassMeta,
  formatTargetIds,
} from "./localIpcApprovalFormatting.js";

describe("localIpcApprovalFormatting", () => {
  it("formats known and unknown risk classes with expected labels and variants", () => {
    expect(formatRiskClassMeta(LOCAL_IPC_RISK_CLASS.READ_ONLY)).toEqual({
      label: "Read Only",
      badgeVariant: BADGE_VARIANT.NEUTRAL,
    });
    expect(formatRiskClassMeta(LOCAL_IPC_RISK_CLASS.STANDARD_WRITE)).toEqual({
      label: "Standard Write",
      badgeVariant: BADGE_VARIANT.INFO,
    });
    expect(formatRiskClassMeta(LOCAL_IPC_RISK_CLASS.PRIVILEGED)).toEqual({
      label: "Privileged",
      badgeVariant: BADGE_VARIANT.WARNING,
    });
    expect(formatRiskClassMeta(LOCAL_IPC_RISK_CLASS.DESTRUCTIVE)).toEqual({
      label: "Destructive",
      badgeVariant: BADGE_VARIANT.DANGER,
    });
    expect(formatRiskClassMeta(LOCAL_IPC_RISK_CLASS.IRREVERSIBLE)).toEqual({
      label: "Irreversible",
      badgeVariant: BADGE_VARIANT.DANGER,
    });
    expect(formatRiskClassMeta("custom_risk")).toEqual({
      label: "custom_risk",
      badgeVariant: BADGE_VARIANT.WARNING,
    });
    expect(formatRiskClassMeta(null)).toEqual({
      label: "Unknown",
      badgeVariant: BADGE_VARIANT.WARNING,
    });
  });

  it("formats target project and workflow IDs", () => {
    expect(formatTargetIds(3, 9)).toEqual({
      projectLabel: "Project #3",
      workflowLabel: "Workflow #9",
      hasTargets: true,
    });
    expect(formatTargetIds(5, null)).toEqual({
      projectLabel: "Project #5",
      workflowLabel: null,
      hasTargets: true,
    });
    expect(formatTargetIds(null, 12)).toEqual({
      projectLabel: null,
      workflowLabel: "Workflow #12",
      hasTargets: true,
    });
    expect(formatTargetIds(null, null)).toEqual({
      projectLabel: null,
      workflowLabel: null,
      hasTargets: false,
    });
  });

  it("formats client metadata with fallbacks for missing client name or pid", () => {
    expect(
      formatClientMetadata({
        clientName: "antigravity-mcp",
        clientPid: 4321,
        peerUid: 501,
      }),
    ).toEqual({
      clientLabel: "antigravity-mcp",
      pidLabel: "PID 4321",
      uidLabel: "UID 501",
    });
    expect(
      formatClientMetadata({
        clientName: "   ",
        clientPid: null,
        peerUid: 501,
      }),
    ).toEqual({
      clientLabel: "Unknown MCP client",
      pidLabel: null,
      uidLabel: "UID 501",
    });
  });
});
