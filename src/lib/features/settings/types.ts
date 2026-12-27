export const SETTINGS_SECTION = Object.freeze({
  CONNECTORS: "connectors",
  NOTIFICATIONS: "notifications",
  LLMS: "llms",
  OS: "os",
} as const);

export type SettingsSection =
  (typeof SETTINGS_SECTION)[keyof typeof SETTINGS_SECTION];
