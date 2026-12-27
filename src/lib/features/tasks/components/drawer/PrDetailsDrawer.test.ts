import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import type { PullRequestDetails, Task } from "../../types.js";
import PrDetailsDrawer from "./PrDetailsDrawer.svelte";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    project_id: 10,
    project_name: "KlingKrunk",
    project_path: "/tmp/repo",
    issue_provider: "jira",
    issue_repo: null,
    issue_key: "SF-101",
    issue_summary: "Fix authentication redirect",
    issue_status: null,
    issue_priority: null,
    issue_type: null,
    issue_assignee: null,
    issue_description: "",
    issue_url: null,
    worktree_name: "feat/SF-101-fix-auth-redirect",
    worktree_path: "/tmp/wt-1",
    additional_context: null,
    pr_url: "https://github.com/acme/klingkrunk/pull/88",
    archived_at: null,
    updated_at: "2026-12-01T10:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
    has_in_progress_step: false,
    ...overrides,
  };
}

function makePrDetails(
  overrides: Partial<PullRequestDetails> = {},
): PullRequestDetails {
  return {
    number: 88,
    title: "SF-101: Fix authentication redirect",
    url: "https://github.com/acme/klingkrunk/pull/88",
    state: "open",
    author: "octocat",
    head_ref: "feat/SF-101-fix-auth-redirect",
    base_ref: "main",
    checks_status: "passed",
    checks: [],
    review_status: "approved",
    approvals_count: 1,
    changes_requested_count: 0,
    reviews: [],
    comments_count: 0,
    resolved_comments_count: 0,
    review_threads_count: 0,
    comments: [],
    ...overrides,
  };
}

describe("PrDetailsDrawer", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Markdown formatting, escapes raw HTML, and blocks unsafe URLs in review.body and comment.body", () => {
    render(PrDetailsDrawer, {
      props: {
        task: makeTask(),
        prDetails: makePrDetails({
          reviews: [
            {
              id: 501,
              author: "alice",
              state: "CHANGES_REQUESTED",
              submitted_at: "2026-12-01T10:05:00Z",
              html_url:
                "https://github.com/acme/klingkrunk/pull/88#pullrequestreview-501",
              body: [
                "## Review Summary",
                "",
                "Please fix **null handling** and *redirect* checks per [guide](https://example.com/guide).",
                "",
                "- Verify edge cases",
                "- Add regression test",
                "",
                "> Keep query parameters intact.",
                "",
                "| Check | Status |",
                "| --- | --- |",
                "| Auth | Pending |",
                "",
                "```js",
                "const token = session?.token;",
                "```",
                "",
                '<script>alert("xss")</script>',
                "[bad](javascript:alert(1))",
              ].join("\n"),
            },
          ],
          comments_count: 1,
          comments: [
            {
              id: 601,
              author: "bob",
              kind: "review",
              path: "src/auth.js",
              line: 42,
              is_resolved: false,
              created_at: "2026-12-01T10:10:00Z",
              html_url:
                "https://github.com/acme/klingkrunk/pull/88#discussion_r601",
              body: [
                "### Inline Note",
                "",
                "Use `optional chaining` and email [maintainer](mailto:dev@example.com).",
                "",
                "1. Guard `req.url`",
                "2. Preserve `search`",
                "",
                "> Never strip tokens silently.",
                "",
                "| Input | Output |",
                "| --- | --- |",
                "| `/login?a=1` | `/login?a=1` |",
                "",
                "```js",
                "const safe = Boolean(url);",
                "```",
                "",
                '<img src="x" onerror="alert(1)">',
                "[unsafe](data:text/html,<script>alert(1)</script>)",
                "[badjs](javascript:alert(1))",
              ].join("\n"),
            },
          ],
        }),
      },
    });

    const reviewBody = screen.getByTestId("pr-drawer-review-body");
    expect(reviewBody.querySelector(".markdown-body")).not.toBeNull();
    expect(reviewBody.querySelector("h2")?.textContent).toBe("Review Summary");
    expect(reviewBody.querySelector("strong")?.textContent).toBe(
      "null handling",
    );
    expect(reviewBody.querySelector("em")?.textContent).toBe("redirect");
    expect(
      Array.from(reviewBody.querySelectorAll("ul li")).map(
        (li) => li.textContent,
      ),
    ).toEqual(["Verify edge cases", "Add regression test"]);
    expect(reviewBody.querySelector("blockquote")?.textContent).toContain(
      "Keep query parameters intact.",
    );
    expect(reviewBody.querySelector("table thead th")?.textContent).toBe(
      "Check",
    );
    expect(reviewBody.querySelector("table tbody td")?.textContent).toBe(
      "Auth",
    );
    expect(
      reviewBody.querySelector("pre code .sh__token--keyword")?.textContent,
    ).toBe("const");

    expect(reviewBody.querySelector("script")).toBeNull();
    expect(reviewBody.textContent).toContain('<script>alert("xss")</script>');
    expect(reviewBody.textContent).toContain("[bad](javascript:alert(1))");

    const reviewLinks = Array.from(reviewBody.querySelectorAll("a"));
    expect(reviewLinks).toHaveLength(1);
    expect(reviewLinks[0].getAttribute("href")).toBe(
      "https://example.com/guide",
    );
    expect(reviewLinks[0].getAttribute("target")).toBe("_blank");
    expect(reviewLinks[0].getAttribute("rel")).toBe("noopener noreferrer");

    const commentBody = screen.getByTestId("pr-drawer-comment-body");
    expect(commentBody.querySelector(".markdown-body")).not.toBeNull();
    expect(commentBody.querySelector("h3")?.textContent).toBe("Inline Note");
    expect(commentBody.querySelector("code")?.textContent).toBe(
      "optional chaining",
    );
    expect(commentBody.querySelectorAll("ol li")).toHaveLength(2);
    expect(commentBody.querySelector("blockquote")?.textContent).toContain(
      "Never strip tokens silently.",
    );
    expect(commentBody.querySelector("table thead th")?.textContent).toBe(
      "Input",
    );
    expect(
      commentBody.querySelector("pre code .sh__token--keyword")?.textContent,
    ).toBe("const");

    expect(commentBody.querySelector("img")).toBeNull();
    expect(commentBody.querySelector("script")).toBeNull();
    expect(commentBody.textContent).toContain(
      '<img src="x" onerror="alert(1)">',
    );
    expect(commentBody.textContent).toContain(
      "[unsafe](data:text/html,<script>alert(1)</script>)",
    );
    expect(commentBody.textContent).toContain("[badjs](javascript:alert(1))");

    const commentLinks = Array.from(commentBody.querySelectorAll("a"));
    expect(commentLinks).toHaveLength(1);
    expect(commentLinks[0].getAttribute("href")).toBe("mailto:dev@example.com");
    expect(commentLinks[0].getAttribute("target")).toBe("_blank");
    expect(commentLinks[0].getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("omits review and comment body blocks when bodies are empty, whitespace-only, or null", () => {
    render(PrDetailsDrawer, {
      props: {
        task: makeTask(),
        prDetails: makePrDetails({
          reviews: [
            {
              id: 1,
              author: "alice",
              state: "APPROVED",
              body: "",
              submitted_at: null,
              html_url: null,
            },
            {
              id: 2,
              author: "bob",
              state: "COMMENTED",
              body: "   \n  ",
              submitted_at: null,
              html_url: null,
            },
            {
              id: 3,
              author: "carol",
              state: "DISMISSED",
              body: null,
              submitted_at: null,
              html_url: null,
            },
            {
              id: 4,
              author: "dave",
              state: "APPROVED",
              body: null,
              submitted_at: null,
              html_url: null,
            },
          ],
          comments_count: 3,
          comments: [
            {
              id: 10,
              author: "alice",
              kind: "issue",
              body: "",
              created_at: null,
              html_url: null,
              path: null,
              line: null,
            },
            {
              id: 11,
              author: "bob",
              kind: "issue",
              body: "   ",
              created_at: null,
              html_url: null,
              path: null,
              line: null,
            },
            {
              id: 12,
              author: "carol",
              kind: "issue",
              body: null as unknown as string,
              created_at: null,
              html_url: null,
              path: null,
              line: null,
            },
          ],
        }),
      },
    });

    expect(screen.getAllByTestId("pr-drawer-review-item")).toHaveLength(4);
    expect(screen.queryByTestId("pr-drawer-review-body")).toBeNull();
    expect(screen.getAllByTestId("pr-drawer-comment-item")).toHaveLength(3);
    expect(screen.queryByTestId("pr-drawer-comment-body")).toBeNull();
  });

  it("renders error alert and wires refresh button", async () => {
    const onRefreshPr = vi.fn();
    render(PrDetailsDrawer, {
      props: {
        task: makeTask(),
        prDetails: makePrDetails(),
        prError: "GitHub rate limit exceeded",
        onRefreshPr,
      },
    });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("GitHub rate limit exceeded");

    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onRefreshPr).toHaveBeenCalledTimes(1);
  });
});
