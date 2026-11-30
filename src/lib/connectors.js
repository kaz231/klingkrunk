// @ts-check

export const CONNECTOR_STATUS = Object.freeze({
  CONNECTED: "connected",
});

/**
 * @param {{ status?: string | null } | null | undefined} connector
 * @returns {boolean}
 */
export function isConnectorConnected(connector) {
  return connector?.status === CONNECTOR_STATUS.CONNECTED;
}
