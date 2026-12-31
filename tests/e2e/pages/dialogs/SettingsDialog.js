export class SettingsDialog {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("dialog", { name: "Settings" });
    this.nav = this.root.getByRole("complementary", {
      name: "Settings navigation",
    });
    this.heading = this.root.getByRole("heading", {
      level: 2,
      name: "Settings",
    });
    this.connectorsHeading = this.root.getByRole("heading", {
      level: 3,
      name: "Connectors",
    });
    this.notificationsHeading = this.root.getByRole("heading", {
      level: 3,
      name: "Notifications",
    });
    this.llmsHeading = this.root.getByRole("heading", {
      level: 3,
      name: "LLMs",
    });
    this.osHeading = this.root.getByRole("heading", {
      level: 3,
      name: "OS",
    });
    this.aboutHeading = this.root.getByRole("heading", {
      level: 3,
      name: "About",
    });
    this.aboutAppVersion = this.root.getByTestId("about-app-version");
    this.aboutUpdateStatus = this.root.getByTestId("about-update-status");
    this.aboutUpdateError = this.root.getByTestId("about-update-error");
    this.checkUpdatesButton = this.root.getByRole("button", {
      name: "Check for updates",
    });
    this.installUpdateButton = this.root.getByRole("button", {
      name: "Install update",
    });
    this.closeButton = this.root.getByRole("button", {
      name: "Close settings",
    });
    this.atlassianCard = this.root.getByTestId("connector-card-atlassian");
    this.githubCard = this.root.getByTestId("connector-card-github");
    this.slackCard = this.root.getByTestId("connector-card-slack");
    this.avgInferenceStat = this.root.getByTestId("llm-stat-avg-inference");
    this.avgTotalStat = this.root.getByTestId("llm-stat-avg-total");
    this.sendTestNotificationButton = this.root.getByRole("button", {
      name: "Send test notification",
    });
    this.downloadModelButton = this.root.getByRole("button", {
      name: "Download",
    });
    this.cancelDownloadButton = this.root.getByRole("button", {
      name: "Cancel",
    });
    this.clearUsageLogsButton = this.root.getByRole("button", {
      name: "Clear",
    });
    this.deleteModelButton = this.root.getByRole("button", {
      name: "Delete",
    });
  }

  tabButton(name) {
    return this.nav.getByRole("button", { name });
  }

  notificationSwitch(name) {
    return this.root.getByRole("switch", { name });
  }

  osSwitch(name) {
    return this.root.getByRole("switch", { name });
  }

  llmModelHeading(name) {
    return this.root.getByRole("heading", { name, exact: true });
  }

  async openTab(name) {
    await this.tabButton(name).click();
  }

  async close() {
    await this.closeButton.click();
  }
}
