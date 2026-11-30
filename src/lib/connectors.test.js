import { describe, expect, it } from "vitest";
import { CONNECTOR_STATUS, isConnectorConnected } from "./connectors.js";

describe("connectors helpers", () => {
  it("checks whether a connector record is connected", () => {
    expect(isConnectorConnected({ status: CONNECTOR_STATUS.CONNECTED })).toBe(
      true,
    );
    expect(isConnectorConnected({ status: "disconnected" })).toBe(false);
    expect(isConnectorConnected(null)).toBe(false);
    expect(isConnectorConnected(undefined)).toBe(false);
  });
});
