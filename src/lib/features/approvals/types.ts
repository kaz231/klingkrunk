export const APPROVAL_DECISION = Object.freeze({
  ALLOW: "allow",
  DENY: "deny",
} as const);

export type ApprovalDecision =
  (typeof APPROVAL_DECISION)[keyof typeof APPROVAL_DECISION];

export const APPROVAL_AGENT = Object.freeze({
  CLAUDE: "claude",
  AGY: "agy",
  CODEX: "codex",
} as const);

export type ApprovalAgent =
  (typeof APPROVAL_AGENT)[keyof typeof APPROVAL_AGENT];

export const APPROVAL_TOOL = Object.freeze({
  EXIT_ENVELOPE: "Agent Approval",
} as const);

export const LOCAL_IPC_RISK_CLASS = Object.freeze({
  READ_ONLY: "read_only",
  STANDARD_WRITE: "standard_write",
  PRIVILEGED: "privileged",
  DESTRUCTIVE: "destructive",
  IRREVERSIBLE: "irreversible",
} as const);

export type LocalIpcActionRiskClass =
  (typeof LOCAL_IPC_RISK_CLASS)[keyof typeof LOCAL_IPC_RISK_CLASS];

export interface AgentApprovalEvent {
  requestId: string;
  runId: string;
  agent: string;
  toolName: string;
  target: string;
  preview: string;
  reason: string;
}

export interface LocalIpcApprovalEvent {
  requestId: string;
  method: string;
  riskClass: LocalIpcActionRiskClass | (string & {});
  targetProjectId: number | null;
  targetWorkflowId: number | null;
  summary: string;
  reasons: string[];
  peerUid: number;
  clientPid: number | null;
  clientName: string | null;
}

export interface LocalIpcApprovalResolvedEvent {
  requestId: string;
  decision: ApprovalDecision | (string & {});
  reason?: string | null;
}

export interface LocalIpcApprovalResolvePayload {
  requestId: string;
  decision: ApprovalDecision;
  reason: string | null;
}
