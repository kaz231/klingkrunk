import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const VERSION_MANIFEST_FILES = Object.freeze([
  "package.json",
  "src-tauri/tauri.conf.json",
  "src-tauri/Cargo.toml",
  "crates/core/Cargo.toml",
  "crates/mcp-server/Cargo.toml",
  "Cargo.lock",
]);

export const WORKSPACE_CRATE_NAMES = Object.freeze([
  "klingkrunk-app",
  "klingkrunk-core",
  "klingkrunk-mcp-server",
]);

/**
 * Default git command runner using execFileSync to avoid shell interpolation.
 */
export function defaultRunGit(args, repoDir) {
  return execFileSync("git", args, {
    cwd: repoDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/**
 * Parse and strictly validate a SemVer string in `X.Y.Z` form.
 */
export function parseSemver(rawVersion) {
  if (typeof rawVersion !== "string") {
    throw new Error("Version must be a string in X.Y.Z format.");
  }
  const trimmed = rawVersion.trim();
  if (!SEMVER_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid SemVer version "${rawVersion}": expected X.Y.Z (e.g. "0.1.0") with no leading "v" or pre-release suffix.`,
    );
  }
  return trimmed;
}

/**
 * Format the release git tag name for a validated SemVer version.
 */
export function formatReleaseTag(version) {
  const parsed = parseSemver(version);
  return `v${parsed}`;
}

/**
 * Validate that a changelog string is non-empty.
 */
export function validateChangelog(rawChangelog) {
  if (typeof rawChangelog !== "string") {
    throw new Error("Changelog must be a non-empty string.");
  }
  const trimmed = rawChangelog.trim();
  if (!trimmed) {
    throw new Error("Changelog must not be empty.");
  }
  return trimmed;
}

/**
 * Verify that the target git commit exists in `repoDir` and return its full SHA.
 */
export function validateCommitExists(
  rawCommit,
  repoDir = process.cwd(),
  runGit = defaultRunGit,
) {
  if (typeof rawCommit !== "string") {
    throw new Error("Commit must be a non-empty string.");
  }
  const trimmed = rawCommit.trim();
  if (!trimmed) {
    throw new Error("Commit must not be empty.");
  }
  if (trimmed.startsWith("-")) {
    throw new Error(`Invalid commit reference "${trimmed}".`);
  }

  let resolvedSha;
  try {
    resolvedSha = runGit(
      ["rev-parse", "--verify", "--quiet", `${trimmed}^{commit}`],
      repoDir,
    ).trim();
  } catch {
    throw new Error(
      `Commit "${trimmed}" does not exist or is not a valid commit object.`,
    );
  }

  if (!resolvedSha) {
    throw new Error(
      `Commit "${trimmed}" does not exist or is not a valid commit object.`,
    );
  }
  return resolvedSha;
}

/**
 * Verify that the target git tag for `version` does not exist locally or on remote.
 */
export function validateTagDoesNotExist(
  version,
  repoDir = process.cwd(),
  options = {},
) {
  const {
    checkRemote = true,
    remote = "origin",
    runGit = defaultRunGit,
  } = options;
  const tag = formatReleaseTag(version);

  let localTagExists;
  try {
    const localRef = runGit(
      ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`],
      repoDir,
    );
    localTagExists = Boolean(localRef && localRef.trim());
  } catch {
    localTagExists = false;
  }

  if (localTagExists) {
    throw new Error(`Target git tag "${tag}" already exists locally.`);
  }

  if (checkRemote) {
    const remoteTags = runGit(
      ["ls-remote", "--tags", remote, `refs/tags/${tag}`],
      repoDir,
    );
    if (remoteTags && remoteTags.trim()) {
      throw new Error(
        `Target git tag "${tag}" already exists on remote "${remote}".`,
      );
    }
  }

  return tag;
}

/**
 * Validate all release workflow inputs against the repository.
 */
export function validateReleaseInputs(
  inputs,
  repoDir = process.cwd(),
  options = {},
) {
  const { commit, version, changelog } = inputs ?? {};
  const {
    checkRemote = true,
    remote = "origin",
    runGit = defaultRunGit,
  } = options;

  const parsedVersion = parseSemver(version);
  const validatedChangelog = validateChangelog(changelog);
  const commitSha = validateCommitExists(commit, repoDir, runGit);
  const tag = validateTagDoesNotExist(parsedVersion, repoDir, {
    checkRemote,
    remote,
    runGit,
  });

  return {
    commitSha,
    version: parsedVersion,
    tag,
    changelog: validatedChangelog,
  };
}

/**
 * Update the top-level `"version"` field of a JSON manifest while preserving 2-space formatting.
 */
export function updateJsonManifestVersion(
  rawContent,
  version,
  fileLabel = "JSON manifest",
) {
  const parsedVersion = parseSemver(version);
  let data;
  try {
    data = JSON.parse(rawContent);
  } catch (err) {
    throw new Error(
      `Failed to parse ${fileLabel}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${fileLabel} must contain a JSON object.`);
  }
  if (typeof data.version !== "string") {
    throw new Error(`${fileLabel} is missing a string "version" field.`);
  }
  data.version = parsedVersion;
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * Update `version = "..."` inside the `[package]` section of a Cargo.toml file.
 */
export function updateCargoTomlPackageVersion(
  rawContent,
  version,
  fileLabel = "Cargo.toml",
) {
  const parsedVersion = parseSemver(version);
  const lineEnding = rawContent.includes("\r\n") ? "\r\n" : "\n";
  const lines = rawContent.split(/\r?\n/);

  let inPackageSection = false;
  let foundPackageSection = false;
  let updatedVersion = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (/^\[[^\]]+\]$/.test(trimmed)) {
      if (trimmed === "[package]") {
        inPackageSection = true;
        foundPackageSection = true;
      } else {
        inPackageSection = false;
      }
      continue;
    }

    if (inPackageSection && !updatedVersion) {
      const match = lines[i].match(
        /^(\s*version\s*=\s*")([^"]*)("(?:\s*(?:#.*)?)?)$/,
      );
      if (match) {
        lines[i] = `${match[1]}${parsedVersion}${match[3]}`;
        updatedVersion = true;
      }
    }
  }

  if (!foundPackageSection) {
    throw new Error(`${fileLabel} is missing a [package] section.`);
  }
  if (!updatedVersion) {
    throw new Error(
      `${fileLabel} is missing a version field in its [package] section.`,
    );
  }

  return lines.join(lineEnding);
}

/**
 * Update `version = "..."` for all workspace crate `[[package]]` blocks in Cargo.lock.
 */
export function updateCargoLockWorkspaceVersions(
  rawContent,
  version,
  crateNames = WORKSPACE_CRATE_NAMES,
) {
  const parsedVersion = parseSemver(version);
  const targetCrates = new Set(crateNames);
  const updatedCrates = new Set();
  const lineEnding = rawContent.includes("\r\n") ? "\r\n" : "\n";
  const lines = rawContent.split(/\r?\n/);

  let inPackageBlock = false;
  let currentPackageName = null;
  let updatedCurrentBlock = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === "[[package]]") {
      inPackageBlock = true;
      currentPackageName = null;
      updatedCurrentBlock = false;
      continue;
    }

    if (/^\[[^\]]+\]$/.test(trimmed)) {
      inPackageBlock = false;
      currentPackageName = null;
      updatedCurrentBlock = false;
      continue;
    }

    if (!inPackageBlock) continue;

    const nameMatch = trimmed.match(/^name\s*=\s*"([^"]+)"$/);
    if (nameMatch) {
      currentPackageName = nameMatch[1];
      continue;
    }

    if (
      currentPackageName &&
      targetCrates.has(currentPackageName) &&
      !updatedCurrentBlock
    ) {
      const versionMatch = lines[i].match(/^(\s*version\s*=\s*")([^"]*)(")$/);
      if (versionMatch) {
        lines[i] = `${versionMatch[1]}${parsedVersion}${versionMatch[3]}`;
        updatedCrates.add(currentPackageName);
        updatedCurrentBlock = true;
      }
    }
  }

  const missingCrates = crateNames.filter((name) => !updatedCrates.has(name));
  if (missingCrates.length > 0) {
    throw new Error(
      `Cargo.lock is missing version entries for workspace crate(s): ${missingCrates.join(", ")}.`,
    );
  }

  return lines.join(lineEnding);
}

/**
 * Update all release manifest files and Cargo.lock in `repoDir` to `version`.
 */
export function updateRepoManifestVersions(version, repoDir = process.cwd()) {
  const parsedVersion = parseSemver(version);

  const updaters = [
    {
      relPath: "package.json",
      update: (content) =>
        updateJsonManifestVersion(content, parsedVersion, "package.json"),
    },
    {
      relPath: "src-tauri/tauri.conf.json",
      update: (content) =>
        updateJsonManifestVersion(
          content,
          parsedVersion,
          "src-tauri/tauri.conf.json",
        ),
    },
    {
      relPath: "src-tauri/Cargo.toml",
      update: (content) =>
        updateCargoTomlPackageVersion(
          content,
          parsedVersion,
          "src-tauri/Cargo.toml",
        ),
    },
    {
      relPath: "crates/core/Cargo.toml",
      update: (content) =>
        updateCargoTomlPackageVersion(
          content,
          parsedVersion,
          "crates/core/Cargo.toml",
        ),
    },
    {
      relPath: "crates/mcp-server/Cargo.toml",
      update: (content) =>
        updateCargoTomlPackageVersion(
          content,
          parsedVersion,
          "crates/mcp-server/Cargo.toml",
        ),
    },
    {
      relPath: "Cargo.lock",
      update: (content) =>
        updateCargoLockWorkspaceVersions(content, parsedVersion),
    },
  ];

  // Compute every updated file in memory first so failures leave disk untouched.
  const pendingWrites = updaters.map(({ relPath, update }) => {
    const absPath = path.join(repoDir, relPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Missing manifest file: ${relPath}`);
    }
    const current = fs.readFileSync(absPath, "utf8");
    const next = update(current);
    return { relPath, absPath, next };
  });

  for (const { absPath, next } of pendingWrites) {
    fs.writeFileSync(absPath, next, "utf8");
  }

  return pendingWrites.map((entry) => entry.relPath);
}

/**
 * Parse CLI arguments for validate / bump subcommands.
 */
export function parseReleaseCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(
      "Usage: release-version.mjs <validate|bump> [--commit <sha>] --version <X.Y.Z> [--changelog <text>] [--repo-dir <dir>] [--skip-remote] [--github-output <path>]",
    );
  }

  const command = argv[0];
  if (command !== "validate" && command !== "bump") {
    throw new Error(
      `Unknown command "${command}": expected "validate" or "bump".`,
    );
  }

  const parsed = {
    command,
    commit: "",
    version: "",
    changelog: "",
    repoDir: process.cwd(),
    skipRemote: false,
    githubOutput: "",
  };

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--skip-remote") {
      parsed.skipRemote = true;
    } else if (arg === "--commit" && i + 1 < argv.length) {
      parsed.commit = argv[++i];
    } else if (arg === "--version" && i + 1 < argv.length) {
      parsed.version = argv[++i];
    } else if (arg === "--changelog" && i + 1 < argv.length) {
      parsed.changelog = argv[++i];
    } else if (arg === "--repo-dir" && i + 1 < argv.length) {
      parsed.repoDir = argv[++i];
    } else if (arg === "--github-output" && i + 1 < argv.length) {
      parsed.githubOutput = argv[++i];
    } else {
      throw new Error(`Unknown or incomplete CLI flag: "${arg}".`);
    }
  }

  return parsed;
}

function writeGithubOutputs(outputPath, values) {
  const lines = Object.entries(values).map(([key, val]) => `${key}=${val}`);
  fs.appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

function runCli() {
  const args = parseReleaseCliArgs(process.argv.slice(2));
  const repoDir = path.resolve(args.repoDir);

  if (args.command === "validate") {
    const result = validateReleaseInputs(
      {
        commit: args.commit,
        version: args.version,
        changelog: args.changelog,
      },
      repoDir,
      { checkRemote: !args.skipRemote },
    );
    if (args.githubOutput) {
      writeGithubOutputs(args.githubOutput, {
        commit_sha: result.commitSha,
        version: result.version,
        tag: result.tag,
      });
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const updatedFiles = updateRepoManifestVersions(args.version, repoDir);
  console.log(
    JSON.stringify(
      {
        version: parseSemver(args.version),
        updatedFiles,
      },
      null,
      2,
    ),
  );
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  try {
    runCli();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
