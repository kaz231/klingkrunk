// @ts-check
import { TOAST_TYPE } from "./ToastBanner.svelte";

export const ISSUE_HOSTING = Object.freeze({
  JIRA: "jira",
  GITHUB: "github",
});

/**
 * @param {string | null | undefined} hosting
 * @returns {boolean}
 */
export function isJiraHosting(hosting) {
  return hosting === ISSUE_HOSTING.JIRA;
}

/**
 * @param {string | null | undefined} hosting
 * @returns {boolean}
 */
export function isGithubHosting(hosting) {
  return hosting === ISSUE_HOSTING.GITHUB;
}

/**
 * @param {string | null | undefined} hosting
 * @returns {string}
 */
export function formatIssueHostingLabel(hosting) {
  return isJiraHosting(hosting) ? "Jira" : "GitHub";
}

/**
 * @param {{ hosting: string, key: string, url?: string | null }} created
 * @returns {{ message: string, type: "success", linkUrl: string | null, linkLabel: string, persistent: boolean }}
 */
export function formatIssueCreatedToast({ hosting, key, url = null }) {
  const provider = formatIssueHostingLabel(hosting);
  return {
    message: `Created ${provider} issue ${key}.`,
    type: TOAST_TYPE.SUCCESS,
    linkUrl: url ?? null,
    linkLabel: `Open ${key}`,
    persistent: true,
  };
}
