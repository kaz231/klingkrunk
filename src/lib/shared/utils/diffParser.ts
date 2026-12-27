export type DiffLineType = "add" | "del" | "context" | "meta";

export type DiffFileStatus = "modified" | "added" | "deleted" | "renamed";

export interface DiffLine {
  type: DiffLineType;
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

export interface ParsedDiffFile {
  path: string;
  oldPath: string;
  newPath: string;
  status: DiffFileStatus;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

function unquoteGitPath(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1).replace(/\\(["\\tnr])/g, (_, ch: string) => {
      switch (ch) {
        case '"':
          return '"';
        case "\\":
          return "\\";
        case "t":
          return "\t";
        case "n":
          return "\n";
        case "r":
          return "\r";
        default:
          return ch;
      }
    });
  }
  return s;
}

function readQuotedTokenEnd(str: string, start: number): number {
  let i = start + 1;
  while (i < str.length) {
    if (str[i] === "\\") {
      i += 2;
      continue;
    }
    if (str[i] === '"') return i + 1;
    i += 1;
  }
  return str.length;
}

function parseDiffGitHeader(line: string): {
  oldPath: string;
  newPath: string;
} {
  const rest = line.slice("diff --git ".length);
  let rawOld = "";
  let rawNew = "";

  if (rest.startsWith('"')) {
    const endA = readQuotedTokenEnd(rest, 0);
    rawOld = rest.slice(0, endA);
    rawNew = rest.slice(endA).trimStart();
  } else if (rest.startsWith("a/") && (rest.length - 5) % 2 === 0) {
    const half = (rest.length - 5) / 2;
    const candA = rest.slice(2, 2 + half);
    if (
      half > 0 &&
      rest.slice(2 + half, 5 + half) === " b/" &&
      rest.slice(5 + half) === candA
    ) {
      return { oldPath: candA, newPath: candA };
    }
  }

  if (!rawOld) {
    const mixedQuoted = /^a\/(.+?) ("b\/.+")$/.exec(rest);
    if (mixedQuoted) {
      rawOld = `a/${mixedQuoted[1]}`;
      rawNew = mixedQuoted[2];
    } else {
      const match = /^a\/(.+?) b\/(.+)$/.exec(rest);
      if (match) {
        return { oldPath: match[1], newPath: match[2] };
      }
      return { oldPath: "", newPath: "" };
    }
  }

  const oldUnquoted = unquoteGitPath(rawOld);
  const newUnquoted = unquoteGitPath(rawNew);
  return {
    oldPath: oldUnquoted.startsWith("a/") ? oldUnquoted.slice(2) : oldUnquoted,
    newPath: newUnquoted.startsWith("b/") ? newUnquoted.slice(2) : newUnquoted,
  };
}

/**
 * Parses a unified git diff string into per-file sections with line numbers and types.
 */
export function parseUnifiedDiff(
  diffText: string | null | undefined,
): ParsedDiffFile[] {
  if (typeof diffText !== "string" || !diffText.trim()) {
    return [];
  }

  const lines = diffText.replace(/\r?\n$/, "").split(/\r?\n/);
  const files: ParsedDiffFile[] = [];
  let currentFile: ParsedDiffFile | null = null;
  let currentHunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  function flushHunk(): void {
    if (currentFile && currentHunk) {
      currentFile.hunks.push(currentHunk);
      currentHunk = null;
    }
  }

  function flushFile(): void {
    flushHunk();
    if (currentFile) {
      files.push(currentFile);
      currentFile = null;
    }
  }

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      flushFile();
      const { oldPath, newPath } = parseDiffGitHeader(line);
      currentFile = {
        path: newPath || oldPath || "unknown",
        oldPath,
        newPath,
        status: "modified",
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      continue;
    }

    if (!currentFile) continue;

    if (line.startsWith("@@ ")) {
      flushHunk();
      const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(
        line,
      );
      oldLine = hunkMatch ? Number.parseInt(hunkMatch[1], 10) : 1;
      newLine = hunkMatch ? Number.parseInt(hunkMatch[2], 10) : 1;
      currentHunk = {
        header: line,
        lines: [],
      };
      continue;
    }

    if (line.startsWith("Binary files ")) {
      flushHunk();
      currentFile.hunks.push({
        header: "Binary file",
        lines: [{ type: "meta", text: line, oldLine: null, newLine: null }],
      });
      continue;
    }

    if (!currentHunk) {
      if (line.startsWith("new file mode ")) {
        currentFile.status = "added";
        continue;
      }
      if (line.startsWith("deleted file mode ")) {
        currentFile.status = "deleted";
        continue;
      }
      if (line.startsWith("rename from ")) {
        currentFile.status = "renamed";
        currentFile.oldPath = unquoteGitPath(line.slice("rename from ".length));
        currentFile.path =
          currentFile.newPath || currentFile.oldPath || "unknown";
        continue;
      }
      if (line.startsWith("rename to ")) {
        currentFile.status = "renamed";
        currentFile.newPath = unquoteGitPath(line.slice("rename to ".length));
        currentFile.path =
          currentFile.newPath || currentFile.oldPath || "unknown";
        continue;
      }
      if (line.startsWith("--- ")) {
        const p = unquoteGitPath(line.slice(4));
        if (p !== "/dev/null") {
          currentFile.oldPath = p.startsWith("a/") ? p.slice(2) : p;
          currentFile.path =
            currentFile.newPath || currentFile.oldPath || "unknown";
        }
        continue;
      }
      if (line.startsWith("+++ ")) {
        const p = unquoteGitPath(line.slice(4));
        if (p !== "/dev/null") {
          currentFile.newPath = p.startsWith("b/") ? p.slice(2) : p;
          currentFile.path =
            currentFile.newPath || currentFile.oldPath || "unknown";
        }
        continue;
      }
      if (
        line.startsWith("index ") ||
        line.startsWith("old mode ") ||
        line.startsWith("new mode ") ||
        line.startsWith("similarity index ")
      ) {
        continue;
      }
      continue;
    }

    if (line.startsWith("+")) {
      currentFile.additions += 1;
      currentHunk.lines.push({
        type: "add",
        text: line.slice(1),
        oldLine: null,
        newLine: newLine++,
      });
    } else if (line.startsWith("-")) {
      currentFile.deletions += 1;
      currentHunk.lines.push({
        type: "del",
        text: line.slice(1),
        oldLine: oldLine++,
        newLine: null,
      });
    } else if (line.startsWith("\\")) {
      currentHunk.lines.push({
        type: "meta",
        text: line,
        oldLine: null,
        newLine: null,
      });
    } else {
      const text = line.startsWith(" ") ? line.slice(1) : line;
      currentHunk.lines.push({
        type: "context",
        text,
        oldLine: oldLine++,
        newLine: newLine++,
      });
    }
  }

  flushFile();
  return files;
}
