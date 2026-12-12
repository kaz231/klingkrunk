export class IssueSpecsView {
  constructor(page) {
    this.page = page;
    this.sidebar = page.locator("aside[aria-label='Issue spec templates']");
    this.heading = this.sidebar.getByRole("heading", {
      level: 1,
      name: "Issue Specs",
    });
    this.newSpecButton = this.sidebar.getByRole("button", {
      name: /New Spec/,
    });
    this.specActionsMenu = this.sidebar.getByTestId("issue-spec-actions-menu");
    this.specTitleTooltip = this.sidebar.getByTestId(
      "issue-spec-title-tooltip",
    );
    this.duplicateMenuItem = this.sidebar.getByRole("menuitem", {
      name: "Duplicate",
    });
    this.errorBanner = this.sidebar.getByTestId("issue-spec-error-banner");

    // Editor fields
    this.specTitleInput = page.getByLabel("Spec Title");
    this.projectSelect = page.getByLabel("KlingKrunk Project");
    this.jiraHostingButton = page.getByRole("button", {
      name: "Jira (Atlassian MCP)",
    });
    this.githubHostingButton = page.getByRole("button", {
      name: "GitHub (GitHub MCP)",
    });
    this.jiraProjectField = page.getByLabel("Jira Project");
    this.jiraIssueTypeField = page.getByLabel(/Issue Type/);
    this.githubRepoInput = page.getByLabel(/GitHub Repository/);
    this.labelsInput = page.getByLabel(/Labels/);
    this.titleSpecInput = page.getByLabel("Title Spec");
    this.descriptionSpecInput = page.getByLabel("Description Spec");
    this.createSpecButton = page.getByRole("button", { name: "Create Spec" });
    this.saveChangesButton = page.getByRole("button", { name: "Save Changes" });

    // Runner fields
    this.editButton = page.getByRole("button", { name: "Edit", exact: true });
    this.taskDescriptionInput = page.getByLabel("Describe the task");
    this.reviewDraftCheckbox = page.getByLabel(
      "See a draft first before creating the issue",
    );
    this.generateDraftButton = page.getByRole("button", {
      name: "Generate Draft",
    });
    this.generateAndCreateButton = page.getByRole("button", {
      name: "Generate & Create Issue",
    });
    this.generationProgressBanner = page.getByText("Generating issue draft...");
    this.cancelGenerationButton = page.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
    this.runnerErrorAlert = page.getByRole("alert");
    this.draftPreview = page.locator(
      "section[aria-label='Issue Draft Preview']",
    );
    this.draftTitleInput = page.getByLabel("Issue Title");
    this.draftDescriptionInput = page.getByLabel(
      "Issue Description (Markdown)",
    );
    this.regenFeedbackInput = this.draftPreview.getByLabel(
      "Feedback to regenerate",
    );
    this.regenerateButton = this.draftPreview.getByRole("button", {
      name: "Regenerate",
    });
    this.discardDraftButton = this.draftPreview.getByRole("button", {
      name: "Discard",
    });
    this.approveAndCreateButton = page.getByRole("button", {
      name: "Approve & Create Issue",
    });
  }

  specListItem(title) {
    return this.sidebar.getByRole("button", { name: new RegExp(title) });
  }

  specItem(title) {
    return this.sidebar.getByTestId("issue-spec-item").filter({
      has: this.page.getByRole("button", { name: new RegExp(title) }),
    });
  }

  specActionsButton(title) {
    return this.specItem(title).getByTestId("issue-spec-actions-trigger");
  }

  specTitle(title) {
    return this.specItem(title).getByTestId("issue-spec-title");
  }

  specHostingBadge(title) {
    return this.specItem(title).getByText(/^(jira|github)$/i);
  }

  async openSpecActions(title) {
    await this.specActionsButton(title).click();
  }

  async duplicateSpec(title) {
    await this.openSpecActions(title);
    await this.duplicateMenuItem.click();
  }

  runnerHeading(title) {
    return this.page.getByRole("heading", { level: 2, name: title });
  }
}
