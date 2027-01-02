export const SETTINGS_SECTION = Object.freeze({
  CONNECTORS: "connectors",
  NOTIFICATIONS: "notifications",
  OS: "os",
  LOGS: "logs",
  ABOUT: "about",
} as const);

export type SettingsSection =
  (typeof SETTINGS_SECTION)[keyof typeof SETTINGS_SECTION];
