// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildUpdaterManifest,
  DEFAULT_UPDATER_PLATFORM,
  generateUpdaterManifestFile,
  parseManifestCliArgs,
  parsePubDate,
  parseReleaseDownloadUrl,
  readUpdaterSignature,
  verifyUpdaterArchive,
} from "./release-manifest.mjs";

const tempDirs = [];

function createTempDir(prefix = "kk-release-manifest-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("release-manifest helpers", () => {
  it("validates HTTPS release download URLs and rejects invalid or insecure URLs", () => {
    expect(
      parseReleaseDownloadUrl(
        "  https://github.com/kaz231/klinkkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz  ",
      ),
    ).toBe(
      "https://github.com/kaz231/klinkkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
    );

    for (const bad of [
      "",
      "   ",
      "not-a-url",
      "http://github.com/kaz231/klinkkrunk/releases/latest/download/latest.json",
      "file:///tmp/KlingKrunk.app.tar.gz",
      null,
    ]) {
      expect(() => parseReleaseDownloadUrl(bad)).toThrow();
    }
  });

  it("normalizes RFC 3339 pub_date values and defaults to current UTC ISO time", () => {
    const defaultDate = parsePubDate("");
    expect(defaultDate).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );

    expect(parsePubDate("2027-01-01T12:30:00Z")).toBe(
      "2027-01-01T12:30:00.000Z",
    );
    expect(() => parsePubDate("not-a-date")).toThrow(/Invalid pub_date/);
    expect(() => parsePubDate(12345)).toThrow(/must be an ISO 8601/);
  });

  it("verifies updater archives exist and are non-empty files", () => {
    const dir = createTempDir();
    const archivePath = path.join(dir, "KlingKrunk.app.tar.gz");
    fs.writeFileSync(archivePath, "tar-bytes", "utf8");

    expect(verifyUpdaterArchive(archivePath)).toBe(archivePath);

    const emptyPath = path.join(dir, "empty.app.tar.gz");
    fs.writeFileSync(emptyPath, "", "utf8");
    expect(() => verifyUpdaterArchive(emptyPath)).toThrow(/empty/);

    expect(() =>
      verifyUpdaterArchive(path.join(dir, "missing.app.tar.gz")),
    ).toThrow(/not found/);
    expect(() => verifyUpdaterArchive(dir)).toThrow(/not a file/);
  });

  it("reads exact signature contents without stripping or mutating bytes", () => {
    const dir = createTempDir();
    const sigWithNewline = path.join(dir, "with-newline.sig");
    fs.writeFileSync(sigWithNewline, "dW50cnVzdGVkIGNvbW1lbnQ=\n", "utf8");
    expect(readUpdaterSignature(sigWithNewline)).toBe(
      "dW50cnVzdGVkIGNvbW1lbnQ=\n",
    );

    const sigWithoutNewline = path.join(dir, "no-newline.sig");
    fs.writeFileSync(sigWithoutNewline, "dW50cnVzdGVkIGNvbW1lbnQ=", "utf8");
    expect(readUpdaterSignature(sigWithoutNewline)).toBe(
      "dW50cnVzdGVkIGNvbW1lbnQ=",
    );

    const emptySig = path.join(dir, "empty.sig");
    fs.writeFileSync(emptySig, "   \n", "utf8");
    expect(() => readUpdaterSignature(emptySig)).toThrow(/empty/);
    expect(() => readUpdaterSignature(path.join(dir, "missing.sig"))).toThrow(
      /not found/,
    );
  });

  it("builds a valid Tauri v2 latest.json manifest", () => {
    const manifest = buildUpdaterManifest({
      version: "0.2.0",
      notes: "- Added updater signing\n- Improved `release.yml`",
      pubDate: "2027-01-01T13:00:00Z",
      signature: "exact-sig-content\n",
      url: "https://github.com/kaz231/klinkkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
    });

    expect(manifest).toEqual({
      version: "0.2.0",
      notes: "- Added updater signing\n- Improved `release.yml`",
      pub_date: "2027-01-01T13:00:00.000Z",
      platforms: {
        [DEFAULT_UPDATER_PLATFORM]: {
          signature: "exact-sig-content\n",
          url: "https://github.com/kaz231/klinkkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
        },
      },
    });
  });

  it("generates latest.json via helper and CLI and handles changelog flags starting with hyphens", () => {
    const dir = createTempDir();
    const archivePath = path.join(
      dir,
      "KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
    );
    const sigPath = path.join(dir, "KlingKrunk.app.tar.gz.sig");
    const outPath = path.join(dir, "artifacts", "latest.json");

    fs.writeFileSync(archivePath, "signed-tar-content", "utf8");
    fs.writeFileSync(sigPath, "sig-line-1\nsig-line-2", "utf8");

    const scriptPath = path.resolve("scripts/release-manifest.mjs");
    const stdout = execFileSync(
      process.execPath,
      [
        scriptPath,
        "--version",
        "0.2.0",
        "--notes",
        "- First bullet\n- Second bullet",
        "--sig-file",
        sigPath,
        "--archive-file",
        archivePath,
        "--url",
        "https://github.com/kaz231/klinkkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
        "--pub-date",
        "2027-01-01T13:00:00Z",
        "--output",
        outPath,
      ],
      { encoding: "utf8" },
    );

    const written = JSON.parse(fs.readFileSync(outPath, "utf8"));
    expect(JSON.parse(stdout)).toEqual(written);
    expect(written).toEqual({
      version: "0.2.0",
      notes: "- First bullet\n- Second bullet",
      pub_date: "2027-01-01T13:00:00.000Z",
      platforms: {
        "darwin-aarch64": {
          signature: "sig-line-1\nsig-line-2",
          url: "https://github.com/kaz231/klinkkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
        },
      },
    });

    expect(() =>
      generateUpdaterManifestFile({
        version: "0.2.0",
        notes: "Notes",
        sigFile: path.join(dir, "missing.sig"),
        archiveFile: archivePath,
        url: "https://github.com/kaz231/klinkkrunk/releases/download/v0.2.0/KlingKrunk-0.2.0-aarch64-apple-darwin.app.tar.gz",
        outputFile: outPath,
      }),
    ).toThrow(/signature not found/);

    expect(() => parseManifestCliArgs([])).toThrow(/Usage:/);
  });
});

describe("tauri.conf.json updater schema verification", () => {
  it("matches Tauri v2 schema and required updater settings", () => {
    const conf = JSON.parse(
      fs.readFileSync(path.resolve("src-tauri/tauri.conf.json"), "utf8"),
    );
    const schema = JSON.parse(
      fs.readFileSync(
        path.resolve("node_modules/@tauri-apps/cli/config.schema.json"),
        "utf8",
      ),
    );

    expect(conf.$schema).toBe("https://schema.tauri.app/config/2");

    // Verify every top-level property in tauri.conf.json exists in Tauri v2 schema
    const allowedTopLevel = new Set(Object.keys(schema.properties));
    for (const key of Object.keys(conf)) {
      expect(allowedTopLevel.has(key)).toBe(true);
    }

    // Verify bundle properties against BundleConfig schema
    const bundleProps = schema.definitions.BundleConfig.properties;
    for (const key of Object.keys(conf.bundle)) {
      expect(key in bundleProps).toBe(true);
    }
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);

    // Verify plugins.updater configuration
    expect(conf.plugins?.updater).toEqual({
      pubkey:
        "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEQ2OUY0QUIyNDA1N0ZENTQKUldSVS9WZEFza3FmMW9DMlNoVCtpWElHcGZBcmp3MXdDUlNTM1NGUUlIS3N4Vlk3ZTRxcUEwSnAK",
      endpoints: [
        "https://github.com/kaz231/klinkkrunk/releases/latest/download/latest.json",
      ],
    });
  });
});
