import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { makeScriptStep } from "../stepSchema.js";
import FailureTriggerNodeConfig from "./FailureTriggerNodeConfig.svelte";

describe("FailureTriggerNodeConfig", () => {
  it("forwards retry limit edits to onUpdateStep", async () => {
    const onUpdateStep = vi.fn();
    const { getByTestId } = render(FailureTriggerNodeConfig, {
      props: {
        step: makeScriptStep("", "cargo test", { retryLimit: 3 }),
        subStepCount: 1,
        onUpdateStep,
        onRemoveSubWorkflow: vi.fn(),
        onAddFailureStep: vi.fn(),
      },
    });

    const input = getByTestId("script-retry-limit-input");
    await fireEvent.input(input, { target: { value: "5" } });

    expect(onUpdateStep).toHaveBeenCalledWith({ retryLimit: "5" });
  });
});
