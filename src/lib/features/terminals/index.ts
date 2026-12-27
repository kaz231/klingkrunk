export {
  DEFAULT_TAB_ID,
  PROJECT_ISSUES_TAB_ID,
  PROJECT_TAB_KIND,
} from "./types.js";
export type {
  ExtraTabItem,
  ProjectTabKind,
  SpawnTerminalParams,
  TabBarItem,
  TerminalTab,
} from "./types.js";
export {
  spawnTerminal,
  attachTerminal,
  writeTerminal,
  resizeTerminal,
  closeTerminal,
} from "./api.js";
export {
  onTerminalOutput,
  onTerminalExit,
  onTerminalOutputWithReady,
  onTerminalExitWithReady,
} from "./subscriptions.js";
export { createTerminalsStore } from "./state/terminalsStore.svelte.js";
export type {
  ApproveIssueTabDraftParams,
  ClearTabsOptions,
  EditIssueInput,
  GenerateIssueTabDraftParams,
  OpenProjectIssueTabOptions,
  OpenTerminalTabOptions,
  ProjectAllTab,
  ProjectIssueTab,
  ProjectIssuesRefreshState,
  ProjectNewSpecTab,
  SpecRef,
  SubmitIssueTabToHostingParams,
  TerminalsStore,
  TerminalsStoreDeps,
  TerminalsStoreOptions,
  TerminalsStoreProjectRef,
} from "./state/terminalsStore.svelte.js";
export {
  TERMINALS_CONTEXT_KEY,
  setTerminalsContext,
  getTerminalsContext,
} from "./state/context.js";
export {
  SOFT_BREAK_SEQUENCE,
  isShiftOnlyEnter,
  createTerminalKeyEventHandler,
} from "./terminalKeys.js";
export type { TerminalKeyEventLike } from "./terminalKeys.js";
export { default as Terminal } from "./components/Terminal.svelte";
export { default as TerminalViewport } from "./components/TerminalViewport.svelte";
export { default as TaskTabBar } from "./components/TaskTabBar.svelte";
