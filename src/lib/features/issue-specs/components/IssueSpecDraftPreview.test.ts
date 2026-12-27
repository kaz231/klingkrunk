import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import IssueSpecDraftPreview from "./IssueSpecDraftPreview.svelte";

describe("IssueSpecDraftPreview", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders single-issue draft as read-only Markdown with no inline title/description editors", () => {
    const onFileClick = vi.fn();
    const { container } = render(IssueSpecDraftPreview, {
      props: {
        splitSubtasks: false,
        draftTitle: "Single Issue",
        draftDescription:
          "## Context\n\nUpdate `src/lib/markdown.js` and [docs](https://example.com).",
        onFileClick,
      },
    });

    expect(screen.queryByTestId("draft-main-accordion")).toBeNull();
    expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
      "Single Issue",
    );

    const descEl = screen.getByTestId("draft-description");
    expect(descEl.querySelector("h2")?.textContent).toBe("Context");
    const fileLink = descEl.querySelector("a[data-file-path]");
    expect(fileLink?.getAttribute("data-file-path")).toBe(
      "src/lib/markdown.js",
    );
    const externalLink = descEl.querySelector('a[target="_blank"]');
    expect(externalLink?.getAttribute("href")).toBe("https://example.com");

    // No <input> editors and only the feedback <textarea>
    expect(container.querySelectorAll("input")).toHaveLength(0);
    const textareas = container.querySelectorAll("textarea");
    expect(textareas).toHaveLength(1);
    expect(textareas[0].id).toContain("regen-feedback");

    expect(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    ).toBeTruthy();
  });

  it("opens only the main story accordion by default, renders read-only Markdown sub-tasks, and forwards file link clicks", async () => {
    const onApprove = vi.fn();
    const onRegenerate = vi.fn();
    const onFileClick = vi.fn();
    const draftSubtasks = [
      {
        title: "Backend API",
        description: "Update `src-tauri/src/app/commands/system.rs`.",
      },
      {
        title: "Frontend UI",
        description: "Check src/lib/issueSpecs/IssueSpecDraftPreview.svelte.",
      },
    ];

    const { container } = render(IssueSpecDraftPreview, {
      props: {
        draft: {
          title: "Main Story",
          description: "Main **overview** touching `package.json`.",
          subtasks: draftSubtasks,
        },
        splitSubtasks: true,
        draftTitle: "Main Story",
        draftDescription: "Main **overview** touching `package.json`.",
        draftSubtasks,
        onFileClick,
        onRegenerate,
        onApprove,
      },
    });

    const mainAccordion = screen.getByTestId("draft-main-accordion");
    const mainToggle = mainAccordion.querySelector("button[aria-expanded]")!;
    expect(mainToggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
      "Main Story",
    );
    expect(
      screen.getByTestId("draft-description").querySelector("strong")
        ?.textContent,
    ).toBe("overview");

    // Click file link in main description
    await fireEvent.click(
      screen
        .getByTestId("draft-description")
        .querySelector("a[data-file-path='package.json']")!,
    );
    expect(onFileClick).toHaveBeenCalledWith("package.json");

    const sub0Accordion = screen.getByTestId("draft-subtask-accordion-0");
    const sub0Toggle = sub0Accordion.querySelector("button[aria-expanded]")!;
    const sub1Accordion = screen.getByTestId("draft-subtask-accordion-1");
    const sub1Toggle = sub1Accordion.querySelector("button[aria-expanded]")!;
    expect(sub0Toggle.getAttribute("aria-expanded")).toBe("false");
    expect(sub1Toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("draft-subtask-title-0")).toBeNull();

    // Collapse main story
    await fireEvent.click(mainToggle);
    expect(mainToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("draft-title")).toBeNull();

    // Expand Sub-task 1 and click its file link
    await fireEvent.click(sub0Toggle);
    expect(sub0Toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByTestId("draft-subtask-title-0").textContent?.trim(),
    ).toBe("Backend API");
    const sub0FileLink = screen
      .getByTestId("draft-subtask-description-0")
      .querySelector("a[data-file-path]")!;
    expect(sub0FileLink.getAttribute("data-file-path")).toBe(
      "src-tauri/src/app/commands/system.rs",
    );
    await fireEvent.click(sub0FileLink);
    expect(onFileClick).toHaveBeenCalledWith(
      "src-tauri/src/app/commands/system.rs",
    );

    // Feedback textarea and Regenerate remain the only edit path
    expect(container.querySelectorAll("input")).toHaveLength(0);
    expect(container.querySelectorAll("textarea")).toHaveLength(1);

    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);

    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issues" }),
    );
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it("renders edit mode with issue badge, hides split accordions, and uses Save Changes wording", async () => {
    const onApprove = vi.fn();
    const onDiscard = vi.fn();
    render(IssueSpecDraftPreview, {
      props: {
        draft: { title: "Refined title", description: "Refined body" },
        splitSubtasks: true,
        isEditMode: true,
        editIssueKey: "#42",
        draftTitle: "Refined title",
        draftDescription: "Refined body",
        onApprove,
        onDiscard,
      },
    });

    expect(screen.getByText("Refined Issue")).toBeTruthy();
    expect(screen.getByText("#42")).toBeTruthy();
    expect(screen.getByText("Review before saving changes")).toBeTruthy();
    expect(screen.queryByTestId("draft-main-accordion")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Approve & Create Issue" }),
    ).toBeNull();

    const saveBtn = screen.getByRole("button", { name: "Save Changes" });
    await fireEvent.click(saveBtn);
    expect(onApprove).toHaveBeenCalledTimes(1);

    await fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it("links bare filenames using draft.files metadata and passes optional lines to onFileClick", async () => {
    const onFileClick = vi.fn();
    render(IssueSpecDraftPreview, {
      props: {
        draft: {
          title: "Use draft files",
          description: "Inspect `draft.rs` before editing.",
          files: [
            {
              name: "draft.rs",
              path: "src-tauri/src/domains/issues/draft.rs",
              lines: "42-58",
            },
          ],
        },
        splitSubtasks: false,
        draftTitle: "Use draft files",
        draftDescription: "Inspect `draft.rs` before editing.",
        onFileClick,
      },
    });

    const link = screen
      .getByTestId("draft-description")
      .querySelector(
        "a[data-file-path='src-tauri/src/domains/issues/draft.rs']",
      )!;
    expect(link).toBeTruthy();
    expect(link.getAttribute("data-file-lines")).toBe("42-58");
    await fireEvent.click(link);
    expect(onFileClick).toHaveBeenCalledWith(
      "src-tauri/src/domains/issues/draft.rs",
      "42-58",
    );
  });
});
