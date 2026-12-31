// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  formatReleaseTag,
  parseReleaseCliArgs,
  parseSemver,
  updateCargoLockWorkspaceVersions,
  updateCargoTomlPackageVersion,
  updateJsonManifestVersion,
  updateRepoManifestVersions,
  validateChangelog,
  validateCommitExists,
  validateReleaseInputs,
  validateTagDoesNotExist,
} from "./release-version.mjs";

const tempDirs = [];
const savedGitEnv = {};
const HERMETIC_GIT_ENV = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
};

beforeAll(() => {
  for (const [key, value] of Object.entries(HERMETIC_GIT_ENV)) {
    savedGitEnv[key] = process.env[key];
    process.env[key] = value;
  }
});

afterAll(() => {
  for (const key of Object.keys(HERMETIC_GIT_ENV)) {
    if (savedGitEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedGitEnv[key];
    }
  }
});

function createTempDir(prefix = "kk-release-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      ...HERMETIC_GIT_ENV,
    },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initGitRepo(dir) {
  runGit(["init"], dir);
  runGit(["config", "user.name", "Release Tester"], dir);
  runGit(["config", "user.email", "release@example.com"], dir);
}

function createManifestRepoFixture(dir, initialVersion = "0.1.0") {
  const files = {
    "package.json": `${JSON.stringify({ name: "klingkrunk-app", private: true, version: initialVersion }, null, 2)}\n`,
    "src-tauri/tauri.conf.json": `${JSON.stringify({ productName: "KlingKrunk", version: initialVersion }, null, 2)}\n`,
    "src-tauri/Cargo.toml": [
      "[package]",
      'name = "klingkrunk-app"',
      `version = "${initialVersion}"`,
      'edition = "2024"',
      "",
      "[dependencies]",
      'serde = { version = "1", features = ["derive"] }',
      "",
    ].join("\n"),
    "crates/core/Cargo.toml": [
      "[package]",
      'name = "klingkrunk-core"',
      `version = "${initialVersion}"`,
      'edition = "2024"',
      "",
      "[dependencies]",
      'url = "2"',
      "",
    ].join("\n"),
    "crates/mcp-server/Cargo.toml": [
      "[package]",
      'name = "klingkrunk-mcp-server"',
      `version = "${initialVersion}"`,
      'edition = "2024"',
      "",
      "[dependencies]",
      'klingkrunk-core = { path = "../core", default-features = false }',
      "",
    ].join("\n"),
    "Cargo.lock": [
      "version = 4",
      "",
      "[[package]]",
      'name = "klingkrunk-app"',
      `version = "${initialVersion}"`,
      "dependencies = [",
      ' "klingkrunk-core",',
      "]",
      "",
      "[[package]]",
      'name = "klingkrunk-core"',
      `version = "${initialVersion}"`,
      "dependencies = [",
      ' "url",',
      "]",
      "",
      "[[package]]",
      'name = "klingkrunk-mcp-server"',
      `version = "${initialVersion}"`,
      "dependencies = [",
      ' "klingkrunk-core",',
      "]",
      "",
      "[[package]]",
      'name = "url"',
      'version = "2.5.4"',
      "",
    ].join("\n"),
  };

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, "utf8");
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("release-version validation helpers", () => {
  it("accepts valid X.Y.Z SemVer strings and rejects invalid versions", () => {
    expect(parseSemver("0.1.0")).toBe("0.1.0");
    expect(parseSemver("1.23.456")).toBe("1.23.456");
    expect(parseSemver("  2.0.1  ")).toBe("2.0.1");
    expect(formatReleaseTag("0.2.0")).toBe("v0.2.0");

    for (const bad of [
      "",
      "   ",
      "v0.1.0",
      "01.0.0",
      "0.01.0",
      "1.2",
      "1.2.3.4",
      "1.2.3-beta.1",
      "1.2.3+build.1",
      null,
      undefined,
    ]) {
      expect(() => parseSemver(bad)).toThrow(/Invalid SemVer|must be a string/);
    }
  });

  it("validates non-empty changelog strings", () => {
    expect(validateChangelog("  - Fixed macOS tray icon  ")).toBe(
      "- Fixed macOS tray icon",
    );
    expect(() => validateChangelog("")).toThrow(/must not be empty/);
    expect(() => validateChangelog("   \n\t  ")).toThrow(/must not be empty/);
    expect(() => validateChangelog(null)).toThrow(/non-empty string/);
  });

  it("validates commit existence in a real git repository and rejects flag injection", () => {
    const repoDir = createTempDir();
    initGitRepo(repoDir);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Test\n", "utf8");
    runGit(["add", "README.md"], repoDir);
    runGit(["commit", "-m", "Initial commit"], repoDir);
    const headSha = runGit(["rev-parse", "HEAD"], repoDir);
    const shortSha = headSha.slice(0, 7);

    expect(validateCommitExists(headSha, repoDir)).toBe(headSha);
    expect(validateCommitExists(shortSha, repoDir)).toBe(headSha);
    expect(validateCommitExists("HEAD", repoDir)).toBe(headSha);

    expect(() => validateCommitExists("", repoDir)).toThrow(
      /must not be empty/,
    );
    expect(() => validateCommitExists("--all", repoDir)).toThrow(
      /Invalid commit reference/,
    );
    expect(() =>
      validateCommitExists("0000000000000000000000000000000000000000", repoDir),
    ).toThrow(/does not exist/);
  });

  it("rejects existing local or remote git tags and allows unused tags", () => {
    const repoDir = createTempDir();
    const remoteDir = createTempDir("kk-release-remote-");
    runGit(["init", "--bare"], remoteDir);

    initGitRepo(repoDir);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Test\n", "utf8");
    runGit(["add", "README.md"], repoDir);
    runGit(["commit", "-m", "Initial commit"], repoDir);
    runGit(["remote", "add", "origin", remoteDir], repoDir);

    expect(validateTagDoesNotExist("0.1.0", repoDir)).toBe("v0.1.0");

    // Local tag collision
    runGit(["tag", "-a", "v0.1.0", "-m", "v0.1.0"], repoDir);
    expect(() =>
      validateTagDoesNotExist("0.1.0", repoDir, { checkRemote: false }),
    ).toThrow(/already exists locally/);

    // Remote tag collision without local tag
    runGit(["tag", "-a", "v0.2.0", "-m", "v0.2.0"], repoDir);
    runGit(["push", "origin", "refs/tags/v0.2.0"], repoDir);
    runGit(["tag", "-d", "v0.2.0"], repoDir);
    expect(() => validateTagDoesNotExist("0.2.0", repoDir)).toThrow(
      /already exists on remote "origin"/,
    );
  });

  it("validates all release inputs together via validateReleaseInputs", () => {
    const repoDir = createTempDir();
    initGitRepo(repoDir);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Test\n", "utf8");
    runGit(["add", "README.md"], repoDir);
    runGit(["commit", "-m", "Initial commit"], repoDir);
    const headSha = runGit(["rev-parse", "HEAD"], repoDir);

    const validated = validateReleaseInputs(
      {
        commit: headSha,
        version: "0.2.0",
        changelog: "## Highlights\n- About tab",
      },
      repoDir,
      { checkRemote: false },
    );

    expect(validated).toEqual({
      commitSha: headSha,
      version: "0.2.0",
      tag: "v0.2.0",
      changelog: "## Highlights\n- About tab",
    });

    const mockRunGit = vi.fn(() => "");
    expect(() =>
      validateReleaseInputs(
        { commit: headSha, version: "v0.2.0", changelog: "Notes" },
        repoDir,
        { runGit: mockRunGit },
      ),
    ).toThrow(/Invalid SemVer/);
    expect(mockRunGit).not.toHaveBeenCalled();
  });
});

describe("release-version manifest updaters", () => {
  it("updates JSON manifest versions while preserving structure", () => {
    const updated = updateJsonManifestVersion(
      '{\n  "name": "klingkrunk-app",\n  "version": "0.1.0"\n}\n',
      "0.2.0",
      "package.json",
    );
    expect(JSON.parse(updated)).toEqual({
      name: "klingkrunk-app",
      version: "0.2.0",
    });
    expect(updated.endsWith("\n")).toBe(true);

    expect(() =>
      updateJsonManifestVersion(
        '{"name":"klingkrunk"}',
        "0.2.0",
        "package.json",
      ),
    ).toThrow(/missing a string "version" field/);
  });

  it("updates only the [package] version in Cargo.toml without touching dependencies", () => {
    const toml = [
      "[package]",
      'name = "klingkrunk-app"',
      'version = "0.1.0"',
      'edition = "2024"',
      "",
      "[dependencies]",
      'serde = "1.0.0"',
      'version-dep = { version = "0.1.0" }',
      "",
    ].join("\n");

    const updated = updateCargoTomlPackageVersion(toml, "0.2.0");
    expect(updated).toContain('version = "0.2.0"');
    expect(updated).toContain('serde = "1.0.0"');
    expect(updated).toContain('version-dep = { version = "0.1.0" }');
    expect(updated.match(/version = "0\.2\.0"/g)).toHaveLength(1);

    expect(() =>
      updateCargoTomlPackageVersion('[dependencies]\nserde = "1"\n', "0.2.0"),
    ).toThrow(/missing a \[package\] section/);
  });

  it("updates only workspace crate versions in Cargo.lock and leaves third-party crates untouched", () => {
    const lock = [
      "[[package]]",
      'name = "klingkrunk-app"',
      'version = "0.1.0"',
      "",
      "[[package]]",
      'name = "klingkrunk-core"',
      'version = "0.1.0"',
      "",
      "[[package]]",
      'name = "klingkrunk-mcp-server"',
      'version = "0.1.0"',
      "",
      "[[package]]",
      'name = "serde"',
      'version = "0.1.0"',
      "",
    ].join("\n");

    const updated = updateCargoLockWorkspaceVersions(lock, "0.2.0");
    expect(updated).toContain('name = "klingkrunk-app"\nversion = "0.2.0"');
    expect(updated).toContain('name = "klingkrunk-core"\nversion = "0.2.0"');
    expect(updated).toContain(
      'name = "klingkrunk-mcp-server"\nversion = "0.2.0"',
    );
    expect(updated).toContain('name = "serde"\nversion = "0.1.0"');

    expect(() =>
      updateCargoLockWorkspaceVersions(
        '[[package]]\nname = "klingkrunk-app"\nversion = "0.1.0"\n',
        "0.2.0",
      ),
    ).toThrow(/klingkrunk-core, klingkrunk-mcp-server/);
  });

  it("updates all 6 repository manifest files atomically in updateRepoManifestVersions", () => {
    const repoDir = createTempDir();
    createManifestRepoFixture(repoDir, "0.1.0");

    const updatedFiles = updateRepoManifestVersions("0.3.1", repoDir);
    expect(updatedFiles).toEqual([
      "package.json",
      "src-tauri/tauri.conf.json",
      "src-tauri/Cargo.toml",
      "crates/core/Cargo.toml",
      "crates/mcp-server/Cargo.toml",
      "Cargo.lock",
    ]);

    expect(
      JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8"))
        .version,
    ).toBe("0.3.1");
    expect(
      JSON.parse(
        fs.readFileSync(
          path.join(repoDir, "src-tauri/tauri.conf.json"),
          "utf8",
        ),
      ).version,
    ).toBe("0.3.1");
    for (const cargoPath of [
      "src-tauri/Cargo.toml",
      "crates/core/Cargo.toml",
      "crates/mcp-server/Cargo.toml",
    ]) {
      expect(fs.readFileSync(path.join(repoDir, cargoPath), "utf8")).toContain(
        'version = "0.3.1"',
      );
    }
    const lockContent = fs.readFileSync(
      path.join(repoDir, "Cargo.lock"),
      "utf8",
    );
    expect(lockContent).toContain('name = "klingkrunk-app"\nversion = "0.3.1"');
    expect(lockContent).toContain(
      'name = "klingkrunk-core"\nversion = "0.3.1"',
    );
    expect(lockContent).toContain(
      'name = "klingkrunk-mcp-server"\nversion = "0.3.1"',
    );
    expect(lockContent).toContain('name = "url"\nversion = "2.5.4"');
  });

  it("leaves all files untouched if any manifest fails validation", () => {
    const repoDir = createTempDir();
    createManifestRepoFixture(repoDir, "0.1.0");
    fs.unlinkSync(path.join(repoDir, "Cargo.lock"));

    expect(() => updateRepoManifestVersions("0.3.1", repoDir)).toThrow(
      /Missing manifest file: Cargo\.lock/,
    );
    expect(
      JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8"))
        .version,
    ).toBe("0.1.0");
  });

  it("parses validate and bump CLI arguments", () => {
    expect(
      parseReleaseCliArgs([
        "validate",
        "--commit",
        "abc123",
        "--version",
        "0.2.0",
        "--changelog",
        "Release notes",
        "--skip-remote",
        "--github-output",
        "/tmp/out",
      ]),
    ).toEqual({
      command: "validate",
      commit: "abc123",
      version: "0.2.0",
      changelog: "Release notes",
      repoDir: process.cwd(),
      skipRemote: true,
      githubOutput: "/tmp/out",
    });

    expect(() => parseReleaseCliArgs(["unknown"])).toThrow(/Unknown command/);
  });

  it("executes validate and bump CLI subcommands end-to-end against a repo fixture", () => {
    const repoDir = createTempDir("kk-release-cli-");
    initGitRepo(repoDir);
    createManifestRepoFixture(repoDir, "0.1.0");
    runGit(["add", "."], repoDir);
    runGit(["commit", "-m", "Initial manifests"], repoDir);
    const commitSha = runGit(["rev-parse", "HEAD"], repoDir);

    const outputFile = path.join(repoDir, "github_output.txt");
    const scriptPath = path.resolve("scripts/release-version.mjs");

    const validateOut = execFileSync(
      process.execPath,
      [
        scriptPath,
        "validate",
        "--commit",
        commitSha,
        "--version",
        "0.2.0",
        "--changelog",
        "First release",
        "--repo-dir",
        repoDir,
        "--skip-remote",
        "--github-output",
        outputFile,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, ...HERMETIC_GIT_ENV },
      },
    );
    expect(JSON.parse(validateOut)).toEqual({
      commitSha,
      version: "0.2.0",
      tag: "v0.2.0",
      changelog: "First release",
    });
    expect(fs.readFileSync(outputFile, "utf8")).toBe(
      `commit_sha=${commitSha}\nversion=0.2.0\ntag=v0.2.0\n`,
    );

    const bumpOut = execFileSync(
      process.execPath,
      [scriptPath, "bump", "--version", "0.2.0", "--repo-dir", repoDir],
      {
        encoding: "utf8",
        env: { ...process.env, ...HERMETIC_GIT_ENV },
      },
    );
    expect(JSON.parse(bumpOut)).toEqual({
      version: "0.2.0",
      updatedFiles: [
        "package.json",
        "src-tauri/tauri.conf.json",
        "src-tauri/Cargo.toml",
        "crates/core/Cargo.toml",
        "crates/mcp-server/Cargo.toml",
        "Cargo.lock",
      ],
    });
    expect(
      JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8"))
        .version,
    ).toBe("0.2.0");
  });
});
