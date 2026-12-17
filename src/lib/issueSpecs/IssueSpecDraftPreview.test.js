import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import IssueSpecDraftPreview from "./IssueSpecDraftPreview.svelte";

describe("IssueSpecDraftPreview", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders single-issue inputs without accordions when splitSubtasks is false", () => {
    render(IssueSpecDraftPreview, {
      props: {
        splitSubtasks: false,
        draftTitle: "Single Issue",
        draftDescription: "Single Body",
      },
    });

    expect(screen.queryByTestId("draft-main-accordion")).toBeNull();
    expect(screen.getByLabelText("Issue Title").value).toBe("Single Issue");
    expect(screen.getByLabelText("Issue Description (Markdown)").value).toBe(
      "Single Body",
    );
    expect(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    ).toBeTruthy();
  });

  it("opens only the main story accordion by default, collapses sub-tasks, and supports expand/collapse/editing", async () => {
    const onApprove = vi.fn();
    let draftSubtasks = [
      { title: "Backend API", description: "Create REST endpoint" },
      { title: "Frontend UI", description: "Build Svelte form" },
    ];

    render(IssueSpecDraftPreview, {
      props: {
        draft: {
          title: "Main Story",
          description: "Main overview",
          subtasks: draftSubtasks,
        },
        splitSubtasks: true,
        draftTitle: "Main Story",
        draftDescription: "Main overview",
        draftSubtasks,
        onApprove,
      },
    });

    const mainAccordion = screen.getByTestId("draft-main-accordion");
    const mainToggle = mainAccordion.querySelector("button[aria-expanded]");
    expect(mainToggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Issue Title").value).toBe("Main Story");
    expect(screen.getByLabelText("Issue Description (Markdown)").value).toBe(
      "Main overview",
    );

    const sub0Accordion = screen.getByTestId("draft-subtask-accordion-0");
    const sub0Toggle = sub0Accordion.querySelector("button[aria-expanded]");
    const sub1Accordion = screen.getByTestId("draft-subtask-accordion-1");
    const sub1Toggle = sub1Accordion.querySelector("button[aria-expanded]");
    expect(sub0Toggle.getAttribute("aria-expanded")).toBe("false");
    expect(sub1Toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("Sub-task 1 Title")).toBeNull();
    expect(screen.queryByLabelText("Sub-task 2 Title")).toBeNull();

    // Collapse main story
    await fireEvent.click(mainToggle);
    expect(mainToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("Issue Title")).toBeNull();

    // Expand main story again and edit title
    await fireEvent.click(mainToggle);
    expect(mainToggle.getAttribute("aria-expanded")).toBe("true");
    await fireEvent.input(screen.getByLabelText("Issue Title"), {
      target: { value: "Edited Main Story" },
    });
    expect(mainToggle.textContent).toContain("Edited Main Story");

    // Expand Sub-task 1 and edit its title & description
    await fireEvent.click(sub0Toggle);
    expect(sub0Toggle.getAttribute("aria-expanded")).toBe("true");
    const sub0TitleInput = screen.getByLabelText("Sub-task 1 Title");
    const sub0DescInput = screen.getByLabelText(
      "Sub-task 1 Description (Markdown)",
    );
    expect(sub0TitleInput.value).toBe("Backend API");
    expect(sub0DescInput.value).toBe("Create REST endpoint");

    await fireEvent.input(sub0TitleInput, {
      target: { value: "Backend API v2" },
    });
    await fireEvent.input(sub0DescInput, {
      target: { value: "Updated REST endpoint" },
    });
    expect(sub0Toggle.textContent).toContain("Backend API v2");

    // Collapse Sub-task 1 and re-expand to verify edits persist
    await fireEvent.click(sub0Toggle);
    expect(sub0Toggle.getAttribute("aria-expanded")).toBe("false");
    await fireEvent.click(sub0Toggle);
    expect(screen.getByLabelText("Sub-task 1 Title").value).toBe(
      "Backend API v2",
    );
    expect(
      screen.getByLabelText("Sub-task 1 Description (Markdown)").value,
    ).toBe("Updated REST endpoint");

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
    expect(
      screen.getByText("Review and edit before saving changes"),
    ).toBeTruthy();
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
});
