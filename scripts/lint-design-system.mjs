import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";

const DEFAULT_BASE_REFS = ["origin/main", "main", "origin/master", "master"];
const ESLINT_EXTENSIONS = [".js", ".mjs", ".ts", ".svelte"];

function normalizePath(filePath) {
  return String(filePath || "")
    .replaceAll("\\", "/")
    .replace(/^\.\//, "");
}

export function isLintableFile(filePath) {
  const normalized = normalizePath(filePath);
  return ESLINT_EXTENSIONS.some((ext) => normalized.endsWith(ext));
}

function runGit(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function tryRunGit(args) {
  try {
    return runGit(args);
  } catch {
    return "";
  }
}

function splitLines(output) {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function resolveMergeBase(explicitBase) {
  const candidates = explicitBase
    ? [explicitBase]
    : process.env.DESIGN_SYSTEM_LINT_BASE
      ? [process.env.DESIGN_SYSTEM_LINT_BASE]
      : [
          ...(process.env.GITHUB_BASE_REF
            ? [
                `origin/${process.env.GITHUB_BASE_REF}`,
                process.env.GITHUB_BASE_REF,
              ]
            : []),
          ...DEFAULT_BASE_REFS,
        ];

  for (const ref of candidates) {
    const mergeBase = tryRunGit(["merge-base", "HEAD", ref]);
    if (mergeBase) return mergeBase;
  }

  // Fallback for shallow CI PR merge commits (where origin/main is not fetched)
  if (tryRunGit(["rev-parse", "--verify", "HEAD^2"])) {
    const firstParent = tryRunGit(["rev-parse", "--verify", "HEAD^1"]);
    if (firstParent) return firstParent;
  }

  return "";
}

function collectChangedFiles(explicitBase) {
  const files = new Set();

  for (const file of splitLines(
    tryRunGit(["diff", "--name-only", "--diff-filter=ACMR", "HEAD"]),
  )) {
    files.add(file);
  }

  for (const file of splitLines(
    tryRunGit(["ls-files", "--others", "--exclude-standard"]),
  )) {
    files.add(file);
  }

  const mergeBase = resolveMergeBase(explicitBase);
  if (mergeBase) {
    for (const file of splitLines(
      tryRunGit([
        "diff",
        "--name-only",
        "--diff-filter=ACMR",
        `${mergeBase}...HEAD`,
      ]),
    )) {
      files.add(file);
    }
  }

  return Array.from(files);
}

function collectAllFrontendFiles() {
  const tracked = splitLines(tryRunGit(["ls-files", "src"]));
  const untracked = splitLines(
    tryRunGit(["ls-files", "--others", "--exclude-standard", "src"]),
  );
  return Array.from(new Set([...tracked, ...untracked]));
}

export function parseCliArgs(argv) {
  let checkAll = false;
  let baseRef = "";
  const explicitFiles = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--all") {
      checkAll = true;
    } else if (arg === "--base" && argv[i + 1]) {
      baseRef = argv[i + 1];
      i += 1;
    } else if (!arg.startsWith("-")) {
      explicitFiles.push(arg);
    }
  }

  return { checkAll, baseRef, explicitFiles };
}

async function main() {
  const { checkAll, baseRef, explicitFiles } = parseCliArgs(
    process.argv.slice(2),
  );

  const candidateFiles =
    explicitFiles.length > 0
      ? explicitFiles
      : checkAll
        ? collectAllFrontendFiles()
        : collectChangedFiles(baseRef);

  const filesToCheck = candidateFiles.filter(
    (file) => isLintableFile(file) && existsSync(path.resolve(file)),
  );

  if (filesToCheck.length === 0) {
    return;
  }

  const eslint = new ESLint();
  const nonIgnoredFiles = [];
  for (const file of filesToCheck) {
    if (!(await eslint.isPathIgnored(file))) {
      nonIgnoredFiles.push(file);
    }
  }

  if (nonIgnoredFiles.length === 0) {
    return;
  }

  const results = await eslint.lintFiles(nonIgnoredFiles);
  const totalErrors = results.reduce((sum, r) => sum + r.errorCount, 0);
  const totalWarnings = results.reduce((sum, r) => sum + r.warningCount, 0);

  if (totalErrors > 0 || totalWarnings > 0) {
    const formatter = await eslint.loadFormatter("stylish");
    const output = formatter.format(results);
    if (output) {
      console.error(output);
    }
    console.error(
      `Modified/new files must have 0 ESLint errors and 0 warnings (found ${totalErrors} error${totalErrors === 1 ? "" : "s"}, ${totalWarnings} warning${totalWarnings === 1 ? "" : "s"}).`,
    );
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  await main();
}
