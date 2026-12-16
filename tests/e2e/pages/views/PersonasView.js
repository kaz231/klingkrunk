export class PersonasView {
  constructor(page) {
    this.page = page;
    this.heading = page.getByRole("heading", { level: 1, name: "Personas" });
    this.newPersonaButton = page.getByTestId("new-persona-button");
    this.emptyState = page.getByTestId("personas-empty-state");
    this.list = page.getByTestId("personas-list");
    this.items = page.getByTestId("persona-item");

    this.nameInput = page.getByLabel(/^Name/);
    this.promptInput = page.getByLabel(/^Prompt/);
    this.nameError = page.locator("#persona-name-error");
    this.promptError = page.locator("#persona-prompt-error");
    this.createPersonaButton = page.getByRole("button", {
      name: "Create Persona",
    });
    this.saveChangesButton = page.getByRole("button", {
      name: "Save Changes",
    });
    this.cancelButton = page.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
  }

  editorHeading(title) {
    return this.page.getByRole("heading", { level: 2, name: title });
  }

  personaItem(name) {
    return this.items.filter({ hasText: name });
  }
}
