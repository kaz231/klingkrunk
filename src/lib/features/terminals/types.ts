import {
  PROJECT_TAB_KIND,
  type ProjectTabKind,
} from "../../shared/state/appViews.js";

export const DEFAULT_TAB_ID = "overview";
export const PROJECT_ISSUES_TAB_ID = "issues";

export { PROJECT_TAB_KIND };
export type { ProjectTabKind };

export interface SpawnTerminalParams {
  id: string;
  cwd?: string | null;
  cols: number;
  rows: number;
}

export interface TabBarItem {
  id: string;
  title: string;
  kind?: ProjectTabKind | (string & {});
  generating?: boolean;
}

export interface ExtraTabItem {
  id: string;
  label: string;
}

export interface TerminalTab {
  id: string;
  taskId?: number;
  projectId?: number;
  title: string;
  cwd: string | null;
  initialCommand?: string | null;
  attach?: boolean;
}
