import type { Component } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/svelte";
import {
  AntigravityIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClaudeIcon,
  CloseIcon,
  CodeBracketIcon,
  CodexIcon,
  ExternalLinkIcon,
  GithubIcon,
  IssueSpecIcon,
  ListBulletIcon,
  MergeIcon,
  PlayIcon,
  PlusCircleIcon,
  RefreshIcon,
  SearchIcon,
  SpectacleIcon,
  VsCodeIcon,
} from "$lib/ui";

describe("UI icons", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders CloseIcon with default sizing, aria-hidden, and custom attributes", () => {
    const { container, rerender } = render(CloseIcon);
    let svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg!.getAttribute("viewBox")).toBe("0 0 20 20");
    expect(svg!.getAttribute("fill")).toBe("currentColor");
    expect(svg!.getAttribute("aria-hidden")).toBe("true");
    expect(svg!.getAttribute("class")).toContain("size-4");
    expect(svg!.querySelector("path")).toBeTruthy();

    rerender({ class: "size-5", "data-testid": "custom-close-icon" });
    svg = container.querySelector("svg");
    expect(svg!.getAttribute("class")).toContain("size-5");
    expect(svg!.getAttribute("data-testid")).toBe("custom-close-icon");
  });

  it("renders CodeBracketIcon with default sizing, aria-hidden, and custom attributes", () => {
    const { container, rerender } = render(CodeBracketIcon);
    let svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg!.getAttribute("viewBox")).toBe("0 0 20 20");
    expect(svg!.getAttribute("fill")).toBe("currentColor");
    expect(svg!.getAttribute("aria-hidden")).toBe("true");
    expect(svg!.getAttribute("class")).toContain("size-4");
    expect(svg!.querySelector("path")?.getAttribute("fill-rule")).toBe(
      "evenodd",
    );

    rerender({ class: "size-3.5", "data-testid": "code-icon" });
    svg = container.querySelector("svg");
    expect(svg!.getAttribute("class")).toContain("size-3.5");
    expect(svg!.getAttribute("data-testid")).toBe("code-icon");
  });

  it("renders CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, RefreshIcon, SearchIcon, ExternalLinkIcon, ClaudeIcon, and AntigravityIcon with aria-hidden and custom classes", () => {
    const cases: Array<
      [Component<{ class?: string; [key: string]: unknown }>, string, string]
    > = [
      [CheckIcon, "0 0 20 20", "check-icon"],
      [ChevronDownIcon, "0 0 20 20", "chevron-down-icon"],
      [ChevronLeftIcon, "0 0 20 20", "chevron-left-icon"],
      [ChevronRightIcon, "0 0 20 20", "chevron-right-icon"],
      [RefreshIcon, "0 0 20 20", "refresh-icon"],
      [SearchIcon, "0 0 20 20", "search-icon"],
      [ExternalLinkIcon, "0 0 20 20", "external-link-icon"],
      [GithubIcon, "0 0 24 24", "github-icon"],
      [IssueSpecIcon, "0 0 20 20", "issue-spec-icon"],
      [ListBulletIcon, "0 0 20 20", "list-bullet-icon"],
      [MergeIcon, "0 0 16 16", "merge-icon"],
      [PlayIcon, "0 0 20 20", "play-icon"],
      [PlusCircleIcon, "0 0 16 16", "plus-circle-icon"],
      [SpectacleIcon, "0 0 20 20", "spectacle-icon"],
      [ClaudeIcon, "0 0 24 24", "claude-icon"],
      [AntigravityIcon, "0 0 24 24", "antigravity-icon"],
      [CodexIcon, "0 0 24 24", "codex-icon"],
      [VsCodeIcon, "0 0 24 24", "vscode-icon"],
    ];

    for (const [Icon, expectedViewBox, testId] of cases) {
      const { container } = render(Icon, {
        props: { class: "size-ui-3-5", "data-testid": testId },
      });
      const svg = container.querySelector("svg");
      expect(svg).toBeTruthy();
      expect(svg!.getAttribute("viewBox")).toBe(expectedViewBox);
      expect(svg!.getAttribute("aria-hidden")).toBe("true");
      expect(svg!.getAttribute("class")).toContain("size-ui-3-5");
      expect(svg!.getAttribute("data-testid")).toBe(testId);
      expect(svg!.querySelector("path")).toBeTruthy();
      cleanup();
    }
  });
});
