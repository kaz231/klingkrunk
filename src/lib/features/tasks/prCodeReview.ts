import { BADGE_VARIANT } from "$lib/ui";
import type { TaskBadgeVariant } from "./stepStatus.js";
import type {
  DiffFileStatus,
  DiffLineType,
  ParsedDiffFile,
} from "$lib/shared/utils/diffParser.js";
import { escapeHtml } from "$lib/shared/utils/markdown.js";
import { highlightCode } from "$lib/shared/utils/syntaxHighlight.js";

export const PR_STATE = Object.freeze({
  OPEN: "open",
  DRAFT: "draft",
  CLOSED: "closed",
  MERGED: "merged",
} as const);

export type PrState = (typeof PR_STATE)[keyof typeof PR_STATE];

export interface CanOpenPrCodeReviewTaskInput {
  archived_at?: string | null;
}

export interface CanOpenPrCodeReviewDetailsInput {
  state?: string | null;
}

/**
 * Returns whether fullscreen PR code review is available for the given task and PR details.
 * Blocked when `task` is missing, `task.archived_at` has a value, or `prDetails?.state === "merged"`.
 */
export function canOpenPrCodeReview(
  task: CanOpenPrCodeReviewTaskInput | null | undefined,
  prDetails: CanOpenPrCodeReviewDetailsInput | null | undefined = null,
): boolean {
  if (!task) return false;
  if (
    typeof task.archived_at === "string"
      ? task.archived_at.trim().length > 0
      : Boolean(task.archived_at)
  ) {
    return false;
  }
  if (prDetails?.state === PR_STATE.MERGED) {
    return false;
  }
  return true;
}

export const TREE_NODE_KIND = Object.freeze({
  DIR: "dir",
  FILE: "file",
} as const);

export type TreeNodeKind = (typeof TREE_NODE_KIND)[keyof typeof TREE_NODE_KIND];

export const DIFF_ROW_TYPE = Object.freeze({
  ADD: "add",
  DEL: "del",
  CONTEXT: "context",
  META: "meta",
} as const);

export type DiffRowType = (typeof DIFF_ROW_TYPE)[keyof typeof DIFF_ROW_TYPE];

export const DIFF_FILE_STATUS = Object.freeze({
  ADDED: "added",
  DELETED: "deleted",
  RENAMED: "renamed",
  MODIFIED: "modified",
} as const);

export type DiffFileStatusConst =
  (typeof DIFF_FILE_STATUS)[keyof typeof DIFF_FILE_STATUS];

export const DIFF_LINE_ROW_CLASSES: Readonly<Record<string, string>> =
  Object.freeze({
    [DIFF_ROW_TYPE.ADD]:
      "border-l-2 border-status-success bg-status-success-subtle text-text-primary",
    [DIFF_ROW_TYPE.DEL]:
      "border-l-2 border-status-danger bg-status-danger-subtle text-text-primary",
    [DIFF_ROW_TYPE.CONTEXT]:
      "border-l-2 border-transparent text-text-secondary",
    [DIFF_ROW_TYPE.META]:
      "border-l-2 border-transparent bg-surface-subtle text-text-muted italic",
  });

export const DIFF_LINE_PREFIX_CLASSES: Readonly<Record<string, string>> =
  Object.freeze({
    [DIFF_ROW_TYPE.ADD]: "text-status-success-text",
    [DIFF_ROW_TYPE.DEL]: "text-status-danger-text",
    [DIFF_ROW_TYPE.CONTEXT]: "text-text-subtle",
    [DIFF_ROW_TYPE.META]: "text-text-muted",
  });

export const DIFF_LINE_NUM_CLASSES: Readonly<Record<string, string>> =
  Object.freeze({
    [DIFF_ROW_TYPE.ADD]: "text-status-success-text/75",
    [DIFF_ROW_TYPE.DEL]: "text-status-danger-text/75",
    [DIFF_ROW_TYPE.CONTEXT]: "text-text-subtle",
    [DIFF_ROW_TYPE.META]: "text-text-subtle",
  });

export interface FileStatusMeta {
  label: string;
  shortLabel: string;
  badgeVariant: TaskBadgeVariant;
  treeTextClass: string;
}

const FILE_STATUS_META: Readonly<Record<string, FileStatusMeta>> =
  Object.freeze({
    [DIFF_FILE_STATUS.ADDED]: {
      label: "added",
      shortLabel: "A",
      badgeVariant: BADGE_VARIANT.SUCCESS,
      treeTextClass: "text-status-success-text",
    },
    [DIFF_FILE_STATUS.DELETED]: {
      label: "deleted",
      shortLabel: "D",
      badgeVariant: BADGE_VARIANT.DANGER,
      treeTextClass: "text-status-danger-text",
    },
    [DIFF_FILE_STATUS.RENAMED]: {
      label: "renamed",
      shortLabel: "R",
      badgeVariant: BADGE_VARIANT.WARNING,
      treeTextClass: "text-status-warning-text",
    },
    [DIFF_FILE_STATUS.MODIFIED]: {
      label: "modified",
      shortLabel: "M",
      badgeVariant: BADGE_VARIANT.ACCENT,
      treeTextClass: "text-accent-hover",
    },
  });

/**
 * Returns status label, compact code, `$lib/ui` Badge variant, and token text class.
 */
export function getFileStatusMeta(
  status: string | null | undefined,
): FileStatusMeta {
  return (
    FILE_STATUS_META[status ?? ""] ??
    FILE_STATUS_META[DIFF_FILE_STATUS.MODIFIED]
  );
}

export interface FileDisplayTitleInput {
  path?: string;
  oldPath?: string;
  newPath?: string;
  status?: string;
}

/**
 * Formats a file header label, showing `oldPath → newPath` for renamed files.
 */
export function formatFileDisplayTitle(
  file: FileDisplayTitleInput | null | undefined,
): string {
  if (!file) return "";
  if (
    file.status === DIFF_FILE_STATUS.RENAMED &&
    file.oldPath &&
    file.newPath &&
    file.oldPath !== file.newPath
  ) {
    return `${file.oldPath} \u2192 ${file.newPath}`;
  }
  return file.path || file.newPath || file.oldPath || "unknown";
}

export interface DiffTreeFileLike {
  path: string;
  status?: DiffFileStatus | string;
  additions?: number;
  deletions?: number;
}

export interface DiffTreeDirNode<
  TFile extends DiffTreeFileLike = ParsedDiffFile,
> {
  kind: "dir";
  name: string;
  path: string;
  children: Array<DiffTreeDirNode<TFile> | DiffTreeFileNode<TFile>>;
}

export interface DiffTreeFileNode<
  TFile extends DiffTreeFileLike = ParsedDiffFile,
> {
  kind: "file";
  name: string;
  path: string;
  file: TFile;
}

export type DiffTreeNode<TFile extends DiffTreeFileLike = ParsedDiffFile> =
  DiffTreeDirNode<TFile> | DiffTreeFileNode<TFile>;

interface InternalDirEntry<TFile extends DiffTreeFileLike> {
  kind: "dir";
  name: string;
  path: string;
  childrenMap: Map<string, InternalTreeEntry<TFile>>;
}

interface InternalFileEntry<TFile extends DiffTreeFileLike> {
  kind: "file";
  name: string;
  path: string;
  file: TFile;
}

type InternalTreeEntry<TFile extends DiffTreeFileLike> =
  InternalDirEntry<TFile> | InternalFileEntry<TFile>;

export interface PresentedDiffLine {
  type: DiffLineType | string;
  prefix: string;
  oldLine: number | null;
  newLine: number | null;
  text: string;
  highlightedHtml: string;
}

export interface PresentedDiffHunk {
  header: string;
  lines: PresentedDiffLine[];
}

export interface FileDiffPresentation {
  path: string;
  displayTitle: string;
  statusMeta: FileStatusMeta;
  additions: number;
  deletions: number;
  hunks: PresentedDiffHunk[];
}

export interface FileDiffPresentationInput {
  path?: string;
  oldPath?: string;
  newPath?: string;
  status?: string;
  additions?: number;
  deletions?: number;
  hunks?: Array<{
    header: string;
    lines: Array<{
      type: string;
      text: string;
      oldLine: number | null;
      newLine: number | null;
    }>;
  }>;
}

/**
 * Normalizes a repository-relative path into clean segments without empty parts.
 */
function splitNormalizedPath(rawPath: string | null | undefined): string[] {
  return String(rawPath ?? "")
    .replaceAll("\\", "/")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Recursively converts internal map nodes to sorted, single-child-dir compacted nodes.
 */
function finalizeTreeLevel<TFile extends DiffTreeFileLike>(
  dirMap: Map<string, InternalTreeEntry<TFile>>,
): Array<DiffTreeNode<TFile>> {
  const dirs: Array<DiffTreeDirNode<TFile>> = [];
  const files: Array<DiffTreeFileNode<TFile>> = [];

  for (const entry of dirMap.values()) {
    if (entry.kind === TREE_NODE_KIND.DIR) {
      let children = finalizeTreeLevel(entry.childrenMap);
      let name = entry.name;
      let path = entry.path;

      // Compact single-directory chains (e.g., src -> lib -> api becomes src/lib/api)
      while (children.length === 1 && children[0].kind === TREE_NODE_KIND.DIR) {
        const onlyChild = children[0];
        name = `${name}/${onlyChild.name}`;
        path = onlyChild.path;
        children = onlyChild.children;
      }

      dirs.push({
        kind: TREE_NODE_KIND.DIR,
        name,
        path,
        children,
      });
    } else {
      files.push({
        kind: TREE_NODE_KIND.FILE,
        name: entry.name,
        path: entry.path,
        file: entry.file,
      });
    }
  }

  const byName = (a: { name: string }, b: { name: string }): number =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  dirs.sort(byName);
  files.sort(byName);
  return [...dirs, ...files];
}

/**
 * Builds a sorted, directory-compacted file tree from parsed unified diff files.
 */
export function buildDiffFileTree<TFile extends DiffTreeFileLike>(
  parsedFiles: TFile[] | null | undefined,
): Array<DiffTreeNode<TFile>> {
  if (!Array.isArray(parsedFiles) || parsedFiles.length === 0) {
    return [];
  }

  const root = new Map<string, InternalTreeEntry<TFile>>();

  for (const file of parsedFiles) {
    const rawPath = file?.path ?? "";
    const segments = splitNormalizedPath(rawPath);
    if (segments.length === 0) continue;

    let currentMap = root;
    let prefix = "";
    for (let i = 0; i < segments.length - 1; i += 1) {
      const segment = segments[i];
      prefix = prefix ? `${prefix}/${segment}` : segment;
      const key = `d:${segment}`;
      let dirNode = currentMap.get(key);
      if (!dirNode || dirNode.kind !== TREE_NODE_KIND.DIR) {
        dirNode = {
          kind: TREE_NODE_KIND.DIR,
          name: segment,
          path: prefix,
          childrenMap: new Map<string, InternalTreeEntry<TFile>>(),
        };
        currentMap.set(key, dirNode);
      }
      currentMap = dirNode.childrenMap;
    }

    const fileName = segments[segments.length - 1];
    currentMap.set(`f:${rawPath}`, {
      kind: TREE_NODE_KIND.FILE,
      name: fileName,
      path: rawPath,
      file,
    });
  }

  return finalizeTreeLevel(root);
}

/**
 * Resolves the active file path from parsed diff files, keeping `currentPath` if still present
 * or falling back to the first file.
 */
export function resolveSelectedFilePath(
  files: Array<{ path: string }> | null | undefined,
  currentPath: string | null | undefined,
): string | null {
  if (!Array.isArray(files) || files.length === 0) {
    return null;
  }
  if (currentPath && files.some((f) => f?.path === currentPath)) {
    return currentPath;
  }
  return files[0]?.path ?? null;
}

/**
 * Returns the line prefix (`+`, `-`, ` `, or `""`) for a diff line type.
 */
function linePrefixForType(type: string): string {
  switch (type) {
    case DIFF_ROW_TYPE.ADD:
      return "+";
    case DIFF_ROW_TYPE.DEL:
      return "-";
    case DIFF_ROW_TYPE.META:
      return "";
    default:
      return " ";
  }
}

/**
 * Builds a syntax-highlighted presentation model for a single parsed diff file.
 */
export function buildFileDiffPresentation(
  file: FileDiffPresentationInput | null | undefined,
): FileDiffPresentation | null {
  if (!file) return null;

  const filePath = file.path ?? "";
  const statusMeta = getFileStatusMeta(file.status);
  const hunks: PresentedDiffHunk[] = (
    Array.isArray(file.hunks) ? file.hunks : []
  ).map((hunk) => ({
    header: hunk.header ?? "",
    lines: (Array.isArray(hunk.lines) ? hunk.lines : []).map((line) => {
      const type = Object.hasOwn(DIFF_LINE_ROW_CLASSES, line.type)
        ? line.type
        : DIFF_ROW_TYPE.CONTEXT;
      const text = typeof line.text === "string" ? line.text : "";
      const highlightedHtml =
        type === DIFF_ROW_TYPE.META
          ? escapeHtml(text)
          : highlightCode(text, { filePath });

      return {
        type,
        prefix: linePrefixForType(type),
        oldLine: line.oldLine ?? null,
        newLine: line.newLine ?? null,
        text,
        highlightedHtml,
      };
    }),
  }));

  return {
    path: filePath,
    displayTitle: formatFileDisplayTitle(file),
    statusMeta,
    additions: file.additions ?? 0,
    deletions: file.deletions ?? 0,
    hunks,
  };
}
