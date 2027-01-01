import fs from "node:fs";
import path from "node:path";
import {
  formatReleaseTag,
  parseSemver,
  validateChangelog,
} from "./release-version.mjs";

export const DEFAULT_UPDATER_PLATFORM = "darwin-aarch64";

/**
 * Validate a GitHub repository slug in `owner/repo` form.
 */
export function validateGithubRepo(rawRepo) {
  if (typeof rawRepo !== "string") {
    throw new Error(
      "Repository must be a non-empty string in owner/repo form.",
    );
  }
  const trimmed = rawRepo.trim();
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(trimmed)) {
    throw new Error(
      `Invalid GitHub repository "${rawRepo}": expected owner/repo.`,
    );
  }
  return trimmed;
}

/**
 * Build a Tauri updater `latest.json` manifest object for a single release asset.
 */
export function buildUpdaterManifest({
  version,
  notes,
  signature,
  assetName,
  repo,
  platform = DEFAULT_UPDATER_PLATFORM,
  pubDate = new Date().toISOString(),
}) {
  const parsedVersion = parseSemver(version);
  const tag = formatReleaseTag(parsedVersion);
  const validatedNotes = validateChangelog(notes);
  const validatedRepo = validateGithubRepo(repo);

  const trimmedPlatform = typeof platform === "string" ? platform.trim() : "";
  if (!trimmedPlatform) {
    throw new Error("Platform key must not be empty.");
  }

  const trimmedAssetName =
    typeof assetName === "string" ? assetName.trim() : "";
  if (!trimmedAssetName || trimmedAssetName.includes("/")) {
    throw new Error("Asset name must be a non-empty filename.");
  }

  const trimmedSignature =
    typeof signature === "string" ? signature.trim() : "";
  if (!trimmedSignature) {
    throw new Error("Updater signature must not be empty.");
  }

  const parsedDate = new Date(pubDate);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error(`Invalid publication date "${pubDate}".`);
  }

  const downloadUrl = `https://github.com/${validatedRepo}/releases/download/${tag}/${encodeURIComponent(trimmedAssetName)}`;

  return {
    version: parsedVersion,
    notes: validatedNotes,
    pub_date: parsedDate.toISOString(),
    platforms: {
      [trimmedPlatform]: {
        signature: trimmedSignature,
        url: downloadUrl,
      },
    },
  };
}

/**
 * Generate and write `latest.json` from a `.sig` file on disk.
 */
export function writeUpdaterManifestFromSigFile({
  version,
  notes,
  sigFile,
  assetName,
  repo,
  outputPath,
  platform = DEFAULT_UPDATER_PLATFORM,
  pubDate,
}) {
  const resolvedSig = path.resolve(sigFile);
  if (!fs.existsSync(resolvedSig)) {
    throw new Error(`Signature file not found: ${sigFile}`);
  }
  const signature = fs.readFileSync(resolvedSig, "utf8");
  const manifest = buildUpdaterManifest({
    version,
    notes,
    signature,
    assetName,
    repo,
    platform,
    pubDate,
  });
  const resolvedOutput = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  fs.writeFileSync(
    resolvedOutput,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  return manifest;
}

/**
 * Parse CLI arguments for generating `latest.json`.
 */
export function parseUpdaterManifestCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(
      "Usage: release-updater-manifest.mjs --version <X.Y.Z> --notes <text> --sig-file <path> --asset-name <filename> --repo <owner/repo> --output <path> [--platform <key>] [--pub-date <iso>]",
    );
  }

  const parsed = {
    version: "",
    notes: "",
    sigFile: "",
    assetName: "",
    repo: "",
    outputPath: "",
    platform: DEFAULT_UPDATER_PLATFORM,
    pubDate: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version" && i + 1 < argv.length) {
      parsed.version = argv[++i];
    } else if (arg === "--notes" && i + 1 < argv.length) {
      parsed.notes = argv[++i];
    } else if (arg === "--sig-file" && i + 1 < argv.length) {
      parsed.sigFile = argv[++i];
    } else if (arg === "--asset-name" && i + 1 < argv.length) {
      parsed.assetName = argv[++i];
    } else if (arg === "--repo" && i + 1 < argv.length) {
      parsed.repo = argv[++i];
    } else if (arg === "--output" && i + 1 < argv.length) {
      parsed.outputPath = argv[++i];
    } else if (arg === "--platform" && i + 1 < argv.length) {
      parsed.platform = argv[++i];
    } else if (arg === "--pub-date" && i + 1 < argv.length) {
      parsed.pubDate = argv[++i];
    } else {
      throw new Error(`Unknown or incomplete CLI flag: "${arg}".`);
    }
  }

  return parsed;
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  try {
    const args = parseUpdaterManifestCliArgs(process.argv.slice(2));
    const manifest = writeUpdaterManifestFromSigFile(args);
    console.log(JSON.stringify(manifest, null, 2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
