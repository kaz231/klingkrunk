import {
  createAtlassianStatus,
  createEmptySeed,
  createProject,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F16 Project Notes Tab & Markdown Drawer", () => {
  test("creates empty notes, renders Markdown, edits inline with re-sort, creates pre-filled draft tasks, and deletes open note after confirmation", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "alpha-notes",
      path: "/Users/dev/Projects/alpha-notes",
    });
    const otherProject = createProject({
      id: 2,
      name: "beta-empty-specs",
      path: "/Users/dev/Projects/beta-empty-specs",
    });
    const spec = {
      id: 101,
      project_id: 1,
      project_name: "alpha-notes",
      project_path: "/Users/dev/Projects/alpha-notes",
      title: "Feature Spec",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: [],
      title_spec: "Imperative",
      description_spec: "Include AC",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "medium",
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };
    const longLine =
      "Long architecture note explaining webhook retries and idempotency keys across distributed workers and queue consumers in detail";

    await app.boot(
      createEmptySeed({
        projects: [project, otherProject],
        issueSpecs: [spec],
        atlassianStatus: createAtlassianStatus({ status: "connected" }),
        projectNotes: [
          {
            id: 1,
            project_id: 1,
            content: "## Older Note\n\n- first item\n- **bold item**",
            updated_at: "2026-11-28T09:00:00.000Z",
            created_at: "2026-11-28T09:00:00.000Z",
          },
          {
            id: 2,
            project_id: 1,
            content: `${longLine} ${longLine}`,
            updated_at: "2026-11-28T10:00:00.000Z",
            created_at: "2026-11-28T10:00:00.000Z",
          },
          {
            id: 3,
            project_id: 2,
            content: "Beta note",
            updated_at: "2026-11-28T10:00:00.000Z",
            created_at: "2026-11-28T10:00:00.000Z",
          },
        ],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("alpha-notes");
    await app.projectPage.selectNotes();
    await expect(app.projectPage.notesPanel).toBeVisible();

    // Ordered by updated_at descending (note 2 then note 1) and long preview truncated with ellipsis
    await expect(app.projectPage.noteItems).toHaveCount(2);
    await expect(app.projectPage.noteItems.nth(0)).toHaveAttribute(
      "data-note-id",
      "2",
    );
    await expect(app.projectPage.noteItems.nth(1)).toHaveAttribute(
      "data-note-id",
      "1",
    );
    await expect(
      app.projectPage.noteItems.nth(0).getByTestId("project-note-preview"),
    ).toContainText("…");

    // Create an empty note -> opens directly in edit mode, save empty note -> keeps empty placeholder
    await app.projectPage.createNewNote();
    await expect(app.projectPage.noteEditorTextarea).toBeVisible();
    await expect(app.projectPage.noteEditorTextarea).toHaveValue("");
    await app.projectPage.noteEditorSaveButton.click();
    await expect(app.projectPage.noteDrawerEmptyContent).toBeVisible();
    await expect(
      app.projectPage.noteItem(4).getByTestId("project-note-preview"),
    ).toHaveText("Empty note");

    // Click older note (id 1) -> renders Markdown in right-side drawer
    await app.projectPage.openNote(1);
    await expect(app.projectPage.noteDrawerMarkdownView).toBeVisible();
    await expect(
      app.projectPage.noteDrawerMarkdownView.locator("h2"),
    ).toHaveText("Older Note");
    await expect(
      app.projectPage.noteDrawerMarkdownView.locator("strong"),
    ).toHaveText("bold item");

    // Click note text in drawer -> switches to inline edit mode, save -> updates Markdown and re-sorts to top
    await app.projectPage.noteDrawerMarkdownView.click();
    await expect(app.projectPage.noteEditorTextarea).toBeVisible();
    const updatedMarkdown = "# Updated Architecture\n\nAdd health probe";
    await app.projectPage.noteEditorTextarea.fill(updatedMarkdown);
    await app.projectPage.noteEditorSaveButton.click();

    await expect(
      app.projectPage.noteDrawerMarkdownView.locator("h1"),
    ).toHaveText("Updated Architecture");
    await expect(app.projectPage.noteItems.nth(0)).toHaveAttribute(
      "data-note-id",
      "1",
    );

    // Delete the currently open note via ActionMenu + Dialog confirmation -> removes note and closes drawer
    await app.projectPage.deleteNoteWithConfirm(1);
    await expect(app.projectPage.noteItem(1)).toHaveCount(0);
    await expect(app.projectPage.noteDrawer).toHaveAttribute("data-closed", "");

    // Create draft task from note 2 with Feature Spec -> opens pre-filled spec tab
    await app.projectPage.createDraftTaskFromNote(2, "Feature Spec");
    const specPanel = app.projectPage.activeIssueSpecPanel();
    await expect(specPanel).toBeVisible();
    await expect(specPanel.getByLabel("Describe the task")).toHaveValue(
      `${longLine} ${longLine}`,
    );

    // Switch to project without issue specs -> draft task menu shows disabled empty state
    await app.sidebar.openProjects();
    await app.projects.openProject("beta-empty-specs");
    await app.projectPage.selectNotes();
    await app.projectPage.openNoteDraftTaskMenu(3);
    const noSpecsItem = app.page.getByTestId("project-note-action-no-specs");
    await expect(noSpecsItem).toBeVisible();
    await expect(noSpecsItem).toBeDisabled();
  });
});
