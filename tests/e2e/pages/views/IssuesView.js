export class IssuesView {
  constructor(page) {
    this.page = page;
    this.atlassianHeading = page.getByRole("heading", {
      level: 1,
      name: "Atlassian Issues",
    });
    this.githubHeading = page.getByRole("heading", {
      level: 1,
      name: "GitHub Issues",
    });
    this.jiraSearchInput = page.getByPlaceholder(
      /Search issues by text, key \(e\.g\. PROJ-123\)/,
    );
    this.githubSearchInput = page.getByPlaceholder(
      /Search issues by text, #number \(e\.g\. #123\)/,
    );
    this.searchButton = page.getByRole("button", {
      name: "Search",
      exact: true,
    });
    this.myOpenButton = page.getByRole("button", { name: "My Open" });
    this.assignedToMeButton = page.getByRole("button", {
      name: "Assigned to me",
    });
    this.repoSelect = page.getByLabel("Select repository");
    this.jiraResults = page.getByRole("region", {
      name: "Issue search results",
    });
    this.jiraDetail = page.getByRole("region", { name: "Issue details" });
    this.githubResults = page.getByRole("region", {
      name: "GitHub issue search results",
    });
    this.githubDetail = page.getByRole("region", {
      name: "GitHub issue details",
    });
    this.connectAtlassianButton = page.getByRole("button", {
      name: "Connect Atlassian",
    });
    this.goToProjectsButton = page.getByRole("button", {
      name: "Go to Projects",
    });
  }

  async searchJira(query) {
    await this.jiraSearchInput.fill(query);
    await this.searchButton.click();
  }

  async searchGithub(query) {
    await this.githubSearchInput.fill(query);
    await this.searchButton.click();
  }

  async selectJiraResult(keyOrPattern) {
    const matcher =
      keyOrPattern instanceof RegExp
        ? keyOrPattern
        : new RegExp(keyOrPattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    await this.jiraResults.getByRole("button", { name: matcher }).click();
  }

  async selectGithubResult(keyOrPattern) {
    const matcher =
      keyOrPattern instanceof RegExp
        ? keyOrPattern
        : new RegExp(keyOrPattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    await this.githubResults.getByRole("button", { name: matcher }).click();
  }

  async selectRepo(repoSlug) {
    await this.repoSelect.selectOption(repoSlug);
  }
}
