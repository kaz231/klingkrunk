import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import type { TimelineStepLike } from "../../timeline.js";
import PrReviewDetailDrawer from "./PrReviewDetailDrawer.svelte";
import { DIFF_LINE_TYPE } from "./prReviewDiff.js";

function makeReviewStep(
  configOverrides: Record<string, unknown> = {},
): TimelineStepLike {
  return {
    step_key: "review_901_step_0",
    step_type: "pr_review",
    title: "PR Review · @alice",
    status: "completed",
    config_json: JSON.stringify({
      parent_step_key: "workflow_step_2",
      github_review_id: 901,
      review_type: "request_changes",
      reviewer_login: "alice",
      review_body: "",
      comments: [],
      comment_count: 0,
      submitted_at: "2026-12-01T10:05:00Z",
      html_url: "https://github.com/acme/web/pull/42#pullrequestreview-901",
      ...configOverrides,
    }),
  };
}

describe("PrReviewDetailDrawer", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders review_body and comment.body as Markdown with sanitized HTML and links", () => {
    render(PrReviewDetailDrawer, {
      props: {
        step: makeReviewStep({
          review_body: [
            "## Summary",
            "",
            "Please fix **null handling** and check [guide](https://example.com/guide).",
            "",
            '<script>alert("xss")</script>',
            "[bad](javascript:alert(1))",
          ].join("\n"),
          comment_count: 1,
          comments: [
            {
              id: 5001,
              author: "alice",
              path: "src/auth/redirect.js",
              line: 42,
              diff_hunk: [
                "@@ -40,3 +40,4 @@",
                " const user = getUser();",
                "-const token = session.token;",
                "+const token = session?.token;",
              ].join("\n"),
              body: [
                "Use `optional chaining` here and email [maintainer](mailto:dev@example.com).",
                "",
                "```js",
                "const token = session?.token;",
                "```",
                "",
                '<img src="x" onerror="alert(1)">',
                "[unsafe](data:text/html,<script>alert(1)</script>)",
              ].join("\n"),
            },
          ],
        }),
      },
    });

    const drawerBody = screen.getByTestId("pr-review-drawer-body");
    expect(drawerBody.querySelector("h2")?.textContent).toBe("Summary");
    expect(drawerBody.querySelector("strong")?.textContent).toBe(
      "null handling",
    );
    expect(drawerBody.querySelector("script")).toBeNull();
    expect(drawerBody.textContent).toContain('<script>alert("xss")</script>');

    const reviewLinks = Array.from(drawerBody.querySelectorAll("a"));
    expect(reviewLinks).toHaveLength(1);
    expect(reviewLinks[0].getAttribute("href")).toBe(
      "https://example.com/guide",
    );

    const commentBody = screen.getByTestId("pr-review-comment-body");
    expect(commentBody.querySelector("code")?.textContent).toBe(
      "optional chaining",
    );
    expect(commentBody.querySelector("pre code .sh__token--keyword")).not.toBe(
      null,
    );
    expect(commentBody.querySelector("img")).toBeNull();
    expect(commentBody.textContent).toContain(
      '<img src="x" onerror="alert(1)">',
    );

    const commentLinks = Array.from(commentBody.querySelectorAll("a"));
    expect(commentLinks).toHaveLength(1);
    expect(commentLinks[0].getAttribute("href")).toBe("mailto:dev@example.com");

    const diffHunk = screen.getByTestId("pr-review-diff-hunk");
    const lines = diffHunk.querySelectorAll(
      '[data-testid="pr-review-diff-line"]',
    );
    expect(lines).toHaveLength(4);
    expect(lines[0].getAttribute("data-diff-line-type")).toBe(
      DIFF_LINE_TYPE.HUNK,
    );
    expect(lines[1].getAttribute("data-diff-line-type")).toBe(
      DIFF_LINE_TYPE.CONTEXT,
    );
    expect(lines[2].getAttribute("data-diff-line-type")).toBe(
      DIFF_LINE_TYPE.DEL,
    );
    expect(lines[2].className).toContain("bg-status-danger-subtle");
    expect(lines[3].getAttribute("data-diff-line-type")).toBe(
      DIFF_LINE_TYPE.ADD,
    );
    expect(lines[3].className).toContain("bg-status-success-subtle");
    expect(lines[3].querySelector(".sh__token--keyword")?.textContent).toBe(
      "const",
    );
  });

  it("handles missing or empty review_body, comment.body, and comment.diff_hunk without errors", () => {
    render(PrReviewDetailDrawer, {
      props: {
        step: makeReviewStep({
          review_body: null,
          comment_count: 2,
          comments: [
            {
              id: 1,
              author: "bob",
              path: "src/app.js",
              diff_hunk: "",
              body: null,
            },
            {
              id: 2,
              path: null,
              diff_hunk: null,
              body: "   ",
            },
          ],
        }),
      },
    });

    expect(screen.queryByTestId("pr-review-drawer-body")).toBeNull();
    expect(screen.getAllByTestId("pr-review-comment-item")).toHaveLength(2);
    expect(screen.queryByTestId("pr-review-diff-hunk")).toBeNull();
    expect(screen.queryByTestId("pr-review-comment-body")).toBeNull();
  });
});
