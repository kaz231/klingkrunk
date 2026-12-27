import { transport } from "../transport/index.js";

export function getPreventSystemSleepEnabled(): Promise<boolean> {
  return transport.request<boolean>("get_prevent_system_sleep_enabled");
}

export function setPreventSystemSleepEnabled(enabled: boolean): Promise<void> {
  return transport.request<void>("set_prevent_system_sleep_enabled", {
    enabled,
  });
}

export function getPreventDisplaySleepEnabled(): Promise<boolean> {
  return transport.request<boolean>("get_prevent_display_sleep_enabled");
}

export function setPreventDisplaySleepEnabled(enabled: boolean): Promise<void> {
  return transport.request<void>("set_prevent_display_sleep_enabled", {
    enabled,
  });
}
