import { createEmptySeed, expect, test } from "./helpers/fixtures.js";

test.describe("Personas sidebar view", () => {
  test("opens Personas from sidebar, checks empty state, validates, creates, and edits a persona", async ({
    app,
  }) => {
    await app.boot(createEmptySeed());

    // Personas item is placed between Issue Specs and Settings
    const footerButtons = app.sidebar.root
      .locator("> div")
      .last()
      .getByRole("button");
    await expect(footerButtons).toHaveCount(3);
    await expect(footerButtons.nth(0)).toContainText("Issue Specs");
    await expect(footerButtons.nth(1)).toContainText("Personas");
    await expect(footerButtons.nth(2)).toHaveText("Settings");

    // Open Personas and verify active highlight + empty state
    await app.sidebar.openPersonas();
    await expect(app.sidebar.personasButton).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(app.personas.heading).toBeVisible();
    await expect(app.personas.emptyState).toBeVisible();
    await expect(app.personas.emptyState).toContainText("No personas yet");

    // Click New Persona -> form with required Name and Prompt
    await app.personas.newPersonaButton.click();
    await expect(app.personas.editorHeading("New Persona")).toBeVisible();
    await expect(app.personas.nameInput).toHaveAttribute("required", "");
    await expect(app.personas.promptInput).toHaveAttribute("required", "");

    // Whitespace-only input shows validation errors and blocks saving
    await app.personas.nameInput.fill("   ");
    await app.personas.promptInput.fill("\n\t ");
    await app.personas.createPersonaButton.click();

    await expect(app.personas.nameError).toHaveText(
      "Persona name is required.",
    );
    await expect(app.personas.promptError).toHaveText(
      "Persona prompt is required.",
    );
    expect(await app.getCalls("create_persona")).toHaveLength(0);

    // Fill valid fields and create persona
    await app.personas.nameInput.fill("Security Reviewer");
    await app.personas.promptInput.fill(
      "Audit authentication, authorization, and SQL queries.",
    );
    await app.personas.createPersonaButton.click();

    await expect
      .poll(async () => (await app.getCalls("create_persona")).length)
      .toBe(1);
    expect((await app.getCalls("create_persona"))[0].args).toEqual({
      input: {
        name: "Security Reviewer",
        prompt: "Audit authentication, authorization, and SQL queries.",
      },
    });

    await expect(app.personas.list).toBeVisible();
    const createdCard = app.personas.personaItem("Security Reviewer");
    await expect(createdCard).toBeVisible();
    await expect(createdCard).toContainText(
      "Audit authentication, authorization, and SQL queries.",
    );
    await expect(app.sidebar.personasButton).toContainText("1");

    // Open existing persona and edit its name and prompt
    await createdCard.click();
    await expect(app.personas.editorHeading("Edit Persona")).toBeVisible();
    await expect(app.personas.nameInput).toHaveValue("Security Reviewer");
    await expect(app.personas.promptInput).toHaveValue(
      "Audit authentication, authorization, and SQL queries.",
    );

    await app.personas.nameInput.fill("AppSec Lead");
    await app.personas.promptInput.fill(
      "Focus on SSRF, auth boundaries, and input validation.",
    );
    await app.personas.saveChangesButton.click();

    await expect
      .poll(async () => (await app.getCalls("update_persona")).length)
      .toBe(1);
    expect((await app.getCalls("update_persona"))[0].args).toEqual({
      id: 1,
      input: {
        name: "AppSec Lead",
        prompt: "Focus on SSRF, auth boundaries, and input validation.",
      },
    });

    const updatedCard = app.personas.personaItem("AppSec Lead");
    await expect(updatedCard).toBeVisible();
    await expect(updatedCard).toContainText(
      "Focus on SSRF, auth boundaries, and input validation.",
    );
    await expect(app.personas.personaItem("Security Reviewer")).toHaveCount(0);
  });

  test("loads persisted personas from backend on app startup", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        personas: [
          {
            id: 10,
            name: "QA Engineer",
            prompt: "Verify edge cases and regression coverage.",
            created_at: "2026-12-01T10:00:00Z",
            updated_at: "2026-12-01T10:00:00Z",
          },
        ],
      }),
    );

    await expect(app.sidebar.personasButton).toContainText("1");
    await app.sidebar.openPersonas();
    await expect(app.personas.personaItem("QA Engineer")).toBeVisible();
    await expect(app.personas.personaItem("QA Engineer")).toContainText(
      "Verify edge cases and regression coverage.",
    );
  });
});
