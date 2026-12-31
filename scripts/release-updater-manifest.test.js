// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildUpdaterManifest,
  DEFAULT_UPDATER_PLATFORM,
  parseUpdaterManifestCliArgs,
  validateGithubRepo,
  writeUpdaterManifestFromSigFile,
} from "./release-updater-manifest.mjs";

const tempDirs = [];

function createTempDir(prefix = "kk-updater-manifest-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("release-updater-manifest.mjs", () => {
  it("builds a valid Tauri latest.json manifest for darwin-aarch64", () => {
    const manifest = buildUpdaterManifest({
      version: "0.2.0",
      notes: "  ## Changes\n- Added auto-updates  ",
      signature: "  dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==\n",
      assetName: "KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
      repo: "kaz231/klingkrunk",
      pubDate: "2026-12-31T15:00:00Z",
    });

    expect(manifest).toEqual({
      version: "0.2.0",
      notes: "## Changes\n- Added auto-updates",
      pub_date: "2026-12-31T15:00:00.000Z",
      platforms: {
        [DEFAULT_UPDATER_PLATFORM]: {
          signature: "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==",
          url: "https://github.com/kaz231/klingkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
        },
      },
    });
  });

  it("validates version, signature, repo, assetName, notes, and pubDate", () => {
    expect(() => validateGithubRepo("invalid")).toThrow(/owner\/repo/);
    expect(() =>
      buildUpdaterManifest({
        version: "v0.2.0",
        notes: "notes",
        signature: "sig",
        assetName: "app.tar.gz",
        repo: "kaz231/klingkrunk",
      }),
    ).toThrow(/Invalid SemVer/);
    expect(() =>
      buildUpdaterManifest({
        version: "0.2.0",
        notes: "notes",
        signature: "   ",
        assetName: "app.tar.gz",
        repo: "kaz231/klingkrunk",
      }),
    ).toThrow(/signature/i);
    expect(() =>
      buildUpdaterManifest({
        version: "0.2.0",
        notes: "notes",
        signature: "sig",
        assetName: "nested/app.tar.gz",
        repo: "kaz231/klingkrunk",
      }),
    ).toThrow(/Asset name/);
    expect(() =>
      buildUpdaterManifest({
        version: "0.2.0",
        notes: "notes",
        signature: "sig",
        assetName: "app.tar.gz",
        repo: "kaz231/klingkrunk",
        pubDate: "not-a-date",
      }),
    ).toThrow(/publication date/i);
  });

  it("writes latest.json from a signature file and parses CLI arguments", () => {
    const dir = createTempDir();
    const sigPath = path.join(dir, "KlingKrunk.app.tar.gz.sig");
    const outPath = path.join(dir, "artifacts", "latest.json");
    fs.writeFileSync(sigPath, "signed-payload-here\n", "utf8");

    const args = parseUpdaterManifestCliArgs([
      "--version",
      "1.2.3",
      "--notes",
      "Release 1.2.3",
      "--sig-file",
      sigPath,
      "--asset-name",
      "KlingKrunk-1.2.3-aarch64-apple-darwin.app.tar.gz",
      "--repo",
      "kaz231/klingkrunk",
      "--output",
      outPath,
      "--pub-date",
      "2026-12-31T16:00:00Z",
    ]);

    const manifest = writeUpdaterManifestFromSigFile(args);
    const diskJson = JSON.parse(fs.readFileSync(outPath, "utf8"));
    expect(diskJson).toEqual(manifest);
    expect(diskJson.platforms["darwin-aarch64"].signature).toBe(
      "signed-payload-here",
    );
  });
});
