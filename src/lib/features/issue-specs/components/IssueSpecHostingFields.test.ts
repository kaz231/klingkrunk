import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
import IssueSpecHostingFields from "./IssueSpecHostingFields.svelte";

describe("IssueSpecHostingFields", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Issue Hosting and GitHub Repository inputs when lockProjectContext is false", async () => {
    render(IssueSpecHostingFields, {
      props: {
        issueHosting: ISSUE_HOSTING.JIRA,
        lockProjectContext: false,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        githubConnected: true,
      },
    });

    expect(screen.getByText("Issue Hosting")).toBeTruthy();
    const jiraBtn = screen.getByRole("button", {
      name: /Jira \(Atlassian MCP\)/,
    }) as HTMLButtonElement;
    const githubBtn = screen.getByRole("button", {
      name: /GitHub \(GitHub MCP\)/,
    }) as HTMLButtonElement;
    expect(jiraBtn.disabled).toBe(false);
    expect(githubBtn.disabled).toBe(false);
    expect(screen.getByLabelText("Jira Project")).toBeTruthy();

    await fireEvent.click(githubBtn);
    expect(screen.getByLabelText(/GitHub Repository/)).toBeTruthy();
    expect(screen.getByLabelText(/Labels/)).toBeTruthy();
  });

  it("hides Issue Hosting and GitHub Repository inputs when lockProjectContext is true while keeping Labels and connector alerts", async () => {
    const onOpenSettings = vi.fn();

    render(IssueSpecHostingFields, {
      props: {
        issueHosting: ISSUE_HOSTING.GITHUB,
        lockProjectContext: true,
        githubConnected: false,
        onOpenSettings,
      },
    });

    expect(screen.queryByText("Issue Hosting")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Jira \(Atlassian MCP\)/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /GitHub \(GitHub MCP\)/ }),
    ).toBeNull();
    expect(screen.queryByLabelText(/GitHub Repository/)).toBeNull();
    expect(screen.getByLabelText(/Labels/)).toBeTruthy();

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Connect a GitHub account in Settings");
    await fireEvent.click(
      screen.getByRole("button", { name: "Connector Settings" }),
    );
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("omits hosting warning container in locked context when connected and renders Jira fields", () => {
    const { container } = render(IssueSpecHostingFields, {
      props: {
        issueHosting: ISSUE_HOSTING.JIRA,
        lockProjectContext: true,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
      },
    });

    expect(screen.queryByText("Issue Hosting")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Jira Project")).toBeTruthy();
    expect(screen.getByLabelText(/Issue Type/)).toBeTruthy();
    expect(screen.getByLabelText(/Labels/)).toBeTruthy();
    expect(container.firstElementChild?.tagName).toBe("DIV");
  });
});
