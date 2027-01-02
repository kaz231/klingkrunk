import { transport } from "../transport/index.js";

export function getDebugLogsEnabled(): Promise<boolean> {
  return transport.request<boolean>("get_debug_logs_enabled");
}

export function setDebugLogsEnabled(enabled: boolean): Promise<void> {
  return transport.request<void>("set_debug_logs_enabled", {
    enabled,
  });
}
