export class PrReviewDetailDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("pr-review-detail-drawer");
    this.reviewType = this.root.getByTestId("pr-review-drawer-type");
    this.commentCount = this.root.getByTestId("pr-review-drawer-comment-count");
    this.body = this.root.getByTestId("pr-review-drawer-body");
    this.commentItems = this.root.getByTestId("pr-review-comment-item");
    this.commentBodies = this.root.getByTestId("pr-review-comment-body");
    this.diffHunks = this.root.getByTestId("pr-review-diff-hunk");
    this.diffLines = this.root.getByTestId("pr-review-diff-line");
  }

  diffLinesByType(type) {
    return this.root.locator(
      `[data-testid="pr-review-diff-line"][data-diff-line-type="${type}"]`,
    );
  }
}
