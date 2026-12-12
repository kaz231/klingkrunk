export class TitleBarComponent {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("title-bar");
    this.dragRegions = this.root.locator(
      '[data-tauri-drag-region]:not([data-tauri-drag-region="false"])',
    );
    this.brand = this.root.getByText("KlingKrunk");
    this.logo = this.root.getByAltText("KlingKrunk logo");
    this.backButton = this.root.getByRole("button", {
      name: "Go back",
      exact: true,
    });
    this.forwardButton = this.root.getByRole("button", {
      name: "Go forward",
      exact: true,
    });
    this.searchInput = this.root.getByTestId("project-search-input");
    this.searchShortcutHint = this.root.getByTestId("project-search-shortcut");
    this.clearSearchButton = this.root.getByRole("button", {
      name: "Clear project search",
      exact: true,
    });
    this.searchResults = this.root.getByTestId("project-search-results");
    this.searchEmpty = this.root.getByTestId("project-search-empty");
    this.pendingSpecTasksButton = this.root.getByTestId(
      "pending-spec-tasks-trigger",
    );
    this.pendingSpecTasksCount = this.root.getByTestId(
      "pending-spec-tasks-count",
    );
    this.pendingSpecTasksMenu = this.root.getByTestId(
      "pending-spec-tasks-menu",
    );
    this.pendingSpecTasksEmpty = this.root.getByTestId(
      "pending-spec-tasks-empty",
    );
    this.pendingSpecTaskItems = this.root.getByTestId("pending-spec-task-item");
  }

  searchOption(name) {
    return this.searchResults.getByRole("option", { name });
  }

  get searchOptions() {
    return this.searchResults.getByRole("option");
  }

  async goBack() {
    await this.backButton.click();
  }

  async goForward() {
    await this.forwardButton.click();
  }

  async focusSearchWithShortcut() {
    const platform = await this.root.getAttribute("data-platform");
    await this.page.keyboard.press(
      platform === "macos" ? "Meta+k" : "Control+k",
    );
  }

  async searchProjects(query) {
    await this.searchInput.click();
    await this.searchInput.fill(query);
  }

  async selectSearchResult(name) {
    await this.searchOption(name).click();
  }

  pendingSpecTaskItem(specTitle) {
    return this.pendingSpecTaskItems.filter({ hasText: specTitle });
  }

  pendingSpecTaskStatus(specTitle) {
    return this.pendingSpecTaskItem(specTitle).getByTestId(
      "pending-spec-task-status",
    );
  }

  async openPendingSpecTasksMenu() {
    await this.pendingSpecTasksButton.click();
  }

  async selectPendingSpecTask(specTitle) {
    await this.pendingSpecTaskItem(specTitle).click();
  }
}
