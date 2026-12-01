import { DiffReviewDrawer } from "./DiffReviewDrawer.js";
import { IssueDetailDrawer } from "./IssueDetailDrawer.js";
import { PrDetailsDrawer } from "./PrDetailsDrawer.js";
import { PrReviewDetailDrawer } from "./PrReviewDetailDrawer.js";
import { StepLogsDrawer } from "./StepLogsDrawer.js";

export class RightSidebarDrawer {
  constructor(page) {
    this.page = page;
    this.closedIndicator = page.locator("aside[data-closed]");
    this.issue = new IssueDetailDrawer(page);
    this.logs = new StepLogsDrawer(page);
    this.diff = new DiffReviewDrawer(page);
    this.pr = new PrDetailsDrawer(page);
    this.prReview = new PrReviewDetailDrawer(page);
  }
}
