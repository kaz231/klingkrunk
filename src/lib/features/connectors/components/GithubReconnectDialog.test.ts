import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";

const connectorsMocks = vi.hoisted(() => ({
  startGithubDeviceFlow: vi.fn(),
  pollGithubDeviceFlow: vi.fn(),
}));

vi.mock("../api.js", () => ({
  startGithubDeviceFlow: connectorsMocks.startGithubDeviceFlow,
  pollGithubDeviceFlow: connectorsMocks.pollGithubDeviceFlow,
}));

import GithubReconnectDialog from "./GithubReconnectDialog.svelte";

async function flushUi(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await tick();
  }
}

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
});

describe("GithubReconnectDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("starts Device Flow on open, displays URL/code with copy button, and auto-closes after connected", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    connectorsMocks.startGithubDeviceFlow.mockResolvedValueOnce({
      device_code: "dev-123",
      user_code: "WXYZ-5678",
      verification_uri: "https://github.com/login/device",
      expires_in: 900,
      interval: 1,
      client_id: "cid-1",
    });
    connectorsMocks.pollGithubDeviceFlow
      .mockResolvedValueOnce({ status: "pending", interval: null })
      .mockResolvedValueOnce({
        status: "connected",
        account: { id: "gh-1", account_name: "@octocat", status: "connected" },
      });

    const onConnected = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(GithubReconnectDialog, {
      props: {
        open: true,
        onConnected,
        onClose,
      },
    });
    await flushUi();

    expect(connectorsMocks.startGithubDeviceFlow).toHaveBeenCalledTimes(1);
    expect(connectorsMocks.startGithubDeviceFlow).toHaveBeenCalledWith(null);

    const link = screen.getByRole("link", {
      name: "https://github.com/login/device",
    });
    expect(link.getAttribute("href")).toBe("https://github.com/login/device");
    expect(screen.getByText("WXYZ-5678")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await flushUi();
    expect(writeText).toHaveBeenCalledWith("WXYZ-5678");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

    // First poll: pending
    await vi.advanceTimersByTimeAsync(1000);
    expect(connectorsMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(1);
    expect(onConnected).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Second poll: connected -> refreshes accounts and closes dialog automatically
    await vi.advanceTimersByTimeAsync(1000);
    await flushUi();
    expect(connectorsMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(2);
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("cancels active Device Flow polling when the user clicks Cancel or closes the dialog", async () => {
    connectorsMocks.startGithubDeviceFlow.mockResolvedValueOnce({
      device_code: "dev-cancel",
      user_code: "CANC-1111",
      verification_uri: "https://github.com/login/device",
      expires_in: 900,
      interval: 2,
      client_id: "cid-1",
    });
    connectorsMocks.pollGithubDeviceFlow.mockResolvedValue({
      status: "pending",
      interval: null,
    });

    const onConnected = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(GithubReconnectDialog, {
      props: {
        open: true,
        onConnected,
        onClose,
      },
    });
    await flushUi();

    expect(screen.getByText("CANC-1111")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();
    expect(onClose).toHaveBeenCalledTimes(1);

    // Simulate parent updating `open` to false
    await rerender({ open: false, onConnected, onClose });
    await vi.advanceTimersByTimeAsync(10000);
    expect(connectorsMocks.pollGithubDeviceFlow).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("shows error alert on failed Device Flow and allows retrying", async () => {
    connectorsMocks.startGithubDeviceFlow
      .mockRejectedValueOnce(new Error("GitHub unavailable"))
      .mockResolvedValueOnce({
        device_code: "dev-retry",
        user_code: "RTRY-9999",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 2,
        client_id: "cid-1",
      });

    render(GithubReconnectDialog, {
      props: {
        open: true,
        onConnected: vi.fn(),
        onClose: vi.fn(),
      },
    });
    await flushUi();

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("GitHub unavailable");

    await fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    await flushUi();

    expect(connectorsMocks.startGithubDeviceFlow).toHaveBeenCalledTimes(2);
    expect(screen.getByText("RTRY-9999")).toBeTruthy();
  });
});
