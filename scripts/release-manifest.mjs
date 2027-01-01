import fs from "node:fs";
import path from "node:path";
import { parseSemver, validateChangelog } from "./release-version.mjs";

export const DEFAULT_UPDATER_PLATFORM = "darwin-aarch64";

/**
 * Validate and normalize an HTTPS release download URL.
 */
export function parseReleaseDownloadUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("Download URL must be a non-empty string.");
  }
  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid download URL "${rawUrl}": ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  if (parsed.protocol !== "https:") {
    throw new Error(
      `Invalid download URL "${rawUrl}": expected https:// protocol.`,
    );
  }
  return parsed.toString();
}

/**
 * Validate or generate an RFC 3339 UTC timestamp string for `pub_date`.
 */
export function parsePubDate(rawPubDate) {
  if (rawPubDate === undefined || rawPubDate === null || rawPubDate === "") {
    return new Date().toISOString();
  }
  if (typeof rawPubDate !== "string") {
    throw new Error("pub_date must be an ISO 8601 / RFC 3339 string.");
  }
  const trimmed = rawPubDate.trim();
  const timestamp = Date.parse(trimmed);
  if (!trimmed || Number.isNaN(timestamp)) {
    throw new Error(`Invalid pub_date "${rawPubDate}".`);
  }
  return new Date(timestamp).toISOString();
}

/**
 * Verify that an updater archive file exists and is non-empty.
 */
export function verifyUpdaterArchive(archivePath) {
  if (typeof archivePath !== "string" || !archivePath.trim()) {
    throw new Error("Updater archive path must be a non-empty string.");
  }
  let stat;
  try {
    stat = fs.statSync(archivePath);
  } catch {
    throw new Error(`Expected updater archive not found at ${archivePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Updater archive path is not a file: ${archivePath}`);
  }
  if (stat.size === 0) {
    throw new Error(`Updater archive file is empty: ${archivePath}`);
  }
  return archivePath;
}

/**
 * Read a `.sig` file and return its exact contents after verifying it is non-empty.
 */
export function readUpdaterSignature(sigPath) {
  if (typeof sigPath !== "string" || !sigPath.trim()) {
    throw new Error("Updater signature path must be a non-empty string.");
  }
  let stat;
  try {
    stat = fs.statSync(sigPath);
  } catch {
    throw new Error(`Expected updater signature not found at ${sigPath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Updater signature path is not a file: ${sigPath}`);
  }
  const rawSignature = fs.readFileSync(sigPath, "utf8");
  if (!rawSignature.trim()) {
    throw new Error(`Updater signature file is empty: ${sigPath}`);
  }
  return rawSignature;
}

/**
 * Build a Tauri v2 static updater manifest (`latest.json`) object.
 */
export function buildUpdaterManifest({
  version,
  notes,
  pubDate,
  platform = DEFAULT_UPDATER_PLATFORM,
  signature,
  url,
}) {
  const parsedVersion = parseSemver(version);
  const validatedNotes = validateChangelog(notes);
  const resolvedPubDate = parsePubDate(pubDate);

  if (typeof platform !== "string" || !platform.trim()) {
    throw new Error("Updater platform must be a non-empty string.");
  }
  const platformKey = platform.trim();

  if (typeof signature !== "string" || !signature.trim()) {
    throw new Error("Updater signature must be a non-empty string.");
  }
  const validatedUrl = parseReleaseDownloadUrl(url);

  return {
    version: parsedVersion,
    notes: validatedNotes,
    pub_date: resolvedPubDate,
    platforms: {
      [platformKey]: {
        signature,
        url: validatedUrl,
      },
    },
  };
}

/**
 * Verify the updater archive and signature files and write `latest.json`.
 */
export function generateUpdaterManifestFile({
  version,
  notes,
  sigFile,
  archiveFile,
  url,
  outputFile,
  pubDate,
  platform = DEFAULT_UPDATER_PLATFORM,
}) {
  if (typeof outputFile !== "string" || !outputFile.trim()) {
    throw new Error("Output manifest path must be a non-empty string.");
  }

  verifyUpdaterArchive(archiveFile);
  const signature = readUpdaterSignature(sigFile);
  const manifest = buildUpdaterManifest({
    version,
    notes,
    pubDate,
    platform,
    signature,
    url,
  });

  fs.mkdirSync(path.dirname(path.resolve(outputFile)), { recursive: true });
  fs.writeFileSync(
    outputFile,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  return manifest;
}

/**
 * Parse CLI arguments for generating `latest.json`.
 */
export function parseManifestCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(
      "Usage: release-manifest.mjs --version <X.Y.Z> --notes <text> --sig-file <path> --archive-file <path> --url <https-url> --output <path> [--pub-date <iso>] [--platform <key>]",
    );
  }

  const parsed = {
    version: "",
    notes: "",
    sigFile: "",
    archiveFile: "",
    url: "",
    outputFile: "",
    pubDate: "",
    platform: DEFAULT_UPDATER_PLATFORM,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version" && i + 1 < argv.length) {
      parsed.version = argv[++i];
    } else if (arg === "--notes" && i + 1 < argv.length) {
      parsed.notes = argv[++i];
    } else if (arg === "--sig-file" && i + 1 < argv.length) {
      parsed.sigFile = argv[++i];
    } else if (arg === "--archive-file" && i + 1 < argv.length) {
      parsed.archiveFile = argv[++i];
    } else if (arg === "--url" && i + 1 < argv.length) {
      parsed.url = argv[++i];
    } else if (arg === "--output" && i + 1 < argv.length) {
      parsed.outputFile = argv[++i];
    } else if (arg === "--pub-date" && i + 1 < argv.length) {
      parsed.pubDate = argv[++i];
    } else if (arg === "--platform" && i + 1 < argv.length) {
      parsed.platform = argv[++i];
    } else {
      throw new Error(`Unknown or incomplete CLI flag: "${arg}".`);
    }
  }

  return parsed;
}

function runCli() {
  const args = parseManifestCliArgs(process.argv.slice(2));
  const manifest = generateUpdaterManifestFile(args);
  console.log(JSON.stringify(manifest, null, 2));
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
