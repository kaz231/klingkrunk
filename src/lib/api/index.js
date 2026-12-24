// @ts-check
export {
  subscribe,
  subscribeWithReady,
  onLlmDownloadProgress,
  onLlmUsageRecorded,
  onIssueDraftProgress,
  onGithubCredentialsExpired,
  onAgentApprovalRequired,
  onAgentApprovalResolved,
  onLocalIpcApprovalRequired,
  onLocalIpcApprovalResolved,
} from "./events.js";

export {
  APPROVAL_AGENT,
  APPROVAL_DECISION,
  APPROVAL_TOOL,
  LOCAL_IPC_RISK_CLASS,
  resolveApproval,
  resolveLocalIpcApproval,
} from "./approvals.js";

export {
  listIssueSpecs,
  createIssueSpec,
  updateIssueSpec,
  deleteIssueSpec,
  generateIssueDraft,
  refineIssueDraft,
  cancelIssueDraft,
  listAtlassianProjects,
  listAtlassianIssueTypes,
  createAtlassianIssue,
  createAtlassianIssueWithSubtasks,
  updateAtlassianIssueContent,
  createGithubIssue,
  createGithubIssueWithSubtasks,
  updateGithubIssueContent,
} from "./issueSpecs.js";

export { listPersonas, createPersona, updatePersona } from "./personas.js";

export {
  getAtlassianConnectorStatus,
  connectAtlassianMcp,
  disconnectAtlassianMcp,
  searchAtlassianIssues,
  getAtlassianIssue,
  listGithubAccounts,
  startGithubDeviceFlow,
  pollGithubDeviceFlow,
  disconnectGithubAccount,
  searchGithubIssues,
  getGithubIssue,
  getGithubIssueSubtasks,
  listSlackAccounts,
  connectSlackMcp,
  disconnectSlackAccount,
} from "./connectors.js";

export {
  listLlmModels,
  downloadLlmModel,
  cancelLlmDownload,
  deleteLlmModel,
  generateBranchTitle,
  listLlmUsageLogs,
  clearLlmUsageLogs,
} from "./llm.js";
