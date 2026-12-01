export class PrReviewDetailDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("pr-review-detail-drawer");
    this.reviewType = this.root.getByTestId("pr-review-drawer-type");
    this.commentCount = this.root.getByTestId("pr-review-drawer-comment-count");
    this.body = this.root.getByTestId("pr-review-drawer-body");
    this.commentItems = this.root.getByTestId("pr-review-comment-item");
  }
}
