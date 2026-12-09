export class PrCodeReviewModal {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("pr-code-review-view");
    this.header = this.root.getByTestId("code-review-header");
    this.returnButton = this.root.getByTestId("code-review-return-button");
    this.githubLink = this.root.getByTestId("code-review-github-link");
    this.loading = this.root.getByTestId("code-review-loading");
    this.error = this.root.getByTestId("code-review-error");
    this.empty = this.root.getByTestId("code-review-empty");
    this.fileTree = this.root.getByTestId("code-review-file-tree");
    this.diffPane = this.root.getByTestId("code-review-diff-pane");
    this.selectedFileHeader = this.root.getByTestId(
      "code-review-selected-file-header",
    );
  }

  titleHeading(name) {
    return this.header.getByRole("heading", { level: 1, name });
  }

  fileTreeItem(filePath) {
    return this.fileTree.locator(
      `[data-testid="code-review-tree-file"][data-file-path="${filePath}"]`,
    );
  }

  diffLines(type) {
    if (type) {
      return this.diffPane.locator(
        `[data-testid="code-review-diff-line"][data-line-type="${type}"]`,
      );
    }
    return this.diffPane.getByTestId("code-review-diff-line");
  }

  async selectFile(filePath) {
    await this.fileTreeItem(filePath).click();
  }

  async returnToPrevious() {
    await this.returnButton.click();
  }
}
