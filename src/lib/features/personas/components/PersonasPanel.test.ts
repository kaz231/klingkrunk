import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Persona } from "../types.js";
import PersonasPanel from "./PersonasPanel.svelte";

function makePersona(id: number, overrides: Partial<Persona> = {}): Persona {
  return {
    id,
    name: `Persona ${id}`,
    prompt: `Prompt instructions for persona ${id}`,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("PersonasPanel", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows empty state when no personas exist and opens creation form on add click", async () => {
    render(PersonasPanel, {
      props: {
        personas: [],
      },
    });

    expect(screen.getByTestId("personas-empty-state")).toBeTruthy();
    expect(screen.getByText("No personas yet")).toBeTruthy();
    expect(screen.queryByTestId("personas-list")).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: /New Persona/ }));

    expect(screen.getByRole("heading", { name: "New Persona" })).toBeTruthy();
    const nameInput = screen.getByLabelText(/^Name/);
    const promptInput = screen.getByLabelText(/^Prompt/);
    expect(nameInput.hasAttribute("required")).toBe(true);
    expect(promptInput.hasAttribute("required")).toBe(true);
    expect(screen.queryByRole("button", { name: /Delete/i })).toBeNull();
  });

  it("validates empty and whitespace-only fields and blocks creation", async () => {
    const onCreatePersona = vi.fn();

    render(PersonasPanel, {
      props: {
        personas: [],
        onCreatePersona,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: /New Persona/ }));

    // Empty submit
    await fireEvent.click(
      screen.getByRole("button", { name: "Create Persona" }),
    );
    expect(onCreatePersona).not.toHaveBeenCalled();
    expect(screen.getByText("Persona name is required.")).toBeTruthy();
    expect(screen.getByText("Persona prompt is required.")).toBeTruthy();
    expect(screen.getByLabelText(/^Name/).getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(screen.getByLabelText(/^Prompt/).getAttribute("aria-invalid")).toBe(
      "true",
    );

    // Whitespace-only submit
    await fireEvent.input(screen.getByLabelText(/^Name/), {
      target: { value: "   " },
    });
    await fireEvent.input(screen.getByLabelText(/^Prompt/), {
      target: { value: "\n\t " },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Create Persona" }),
    );

    expect(onCreatePersona).not.toHaveBeenCalled();
    expect(screen.getByText("Persona name is required.")).toBeTruthy();
    expect(screen.getByText("Persona prompt is required.")).toBeTruthy();
  });

  it("creates a persona with valid trimmed fields and returns to the list", async () => {
    const onCreatePersona = vi.fn().mockResolvedValue(
      makePersona(1, {
        name: "Security Reviewer",
        prompt: "Audit authentication and SQL queries.",
      }),
    );

    render(PersonasPanel, {
      props: {
        personas: [],
        onCreatePersona,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: /New Persona/ }));
    await fireEvent.input(screen.getByLabelText(/^Name/), {
      target: { value: "  Security Reviewer  " },
    });
    await fireEvent.input(screen.getByLabelText(/^Prompt/), {
      target: { value: "  Audit authentication and SQL queries.  " },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Create Persona" }),
    );

    expect(onCreatePersona).toHaveBeenCalledWith({
      name: "Security Reviewer",
      prompt: "Audit authentication and SQL queries.",
    });
  });

  it("displays all defined personas and allows opening and editing an existing persona", async () => {
    const personas = [
      makePersona(1, {
        name: "Security Reviewer",
        prompt: "Check auth boundaries.",
      }),
      makePersona(2, {
        name: "QA Engineer",
        prompt: "Write regression tests.",
      }),
    ];
    const onUpdatePersona = vi.fn().mockResolvedValue(
      makePersona(1, {
        name: "AppSec Lead",
        prompt: "Check auth boundaries and SSRF.",
      }),
    );

    render(PersonasPanel, {
      props: {
        personas,
        onUpdatePersona,
      },
    });

    const items = screen.getAllByTestId("persona-item");
    expect(items).toHaveLength(2);
    expect(screen.getByText("Security Reviewer")).toBeTruthy();
    expect(screen.getByText("QA Engineer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Delete/i })).toBeNull();

    await fireEvent.click(items[0]);

    expect(screen.getByRole("heading", { name: "Edit Persona" })).toBeTruthy();
    const nameInput = screen.getByLabelText(/^Name/) as HTMLInputElement;
    const promptInput = screen.getByLabelText(/^Prompt/) as HTMLTextAreaElement;
    expect(nameInput.value).toBe("Security Reviewer");
    expect(promptInput.value).toBe("Check auth boundaries.");

    // Whitespace edit is blocked
    await fireEvent.input(nameInput, { target: { value: "   " } });
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(onUpdatePersona).not.toHaveBeenCalled();
    expect(screen.getByText("Persona name is required.")).toBeTruthy();

    // Valid edit saves
    await fireEvent.input(nameInput, { target: { value: "  AppSec Lead " } });
    await fireEvent.input(promptInput, {
      target: { value: " Check auth boundaries and SSRF. " },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(onUpdatePersona).toHaveBeenCalledWith(1, {
      name: "AppSec Lead",
      prompt: "Check auth boundaries and SSRF.",
    });
  });

  it("cancels editor back to list without saving", async () => {
    const onCreatePersona = vi.fn();
    render(PersonasPanel, {
      props: {
        personas: [makePersona(1, { name: "Reviewer", prompt: "Review PRs." })],
        onCreatePersona,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: /New Persona/ }));
    expect(screen.getByRole("heading", { name: "New Persona" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCreatePersona).not.toHaveBeenCalled();
    expect(screen.getByTestId("personas-list")).toBeTruthy();
  });

  it("displays save errors and keeps the editor open when saving fails", async () => {
    const onCreatePersona = vi
      .fn()
      .mockRejectedValue(new Error("SQLite database is locked"));

    render(PersonasPanel, {
      props: {
        personas: [],
        onCreatePersona,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: /New Persona/ }));
    await fireEvent.input(screen.getByLabelText(/^Name/), {
      target: { value: "Security Reviewer" },
    });
    await fireEvent.input(screen.getByLabelText(/^Prompt/), {
      target: { value: "Check auth boundaries." },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Create Persona" }),
    );

    const errorBanner = await screen.findByTestId("persona-save-error");
    expect(errorBanner.textContent).toContain("SQLite database is locked");
    expect(screen.getByRole("heading", { name: "New Persona" })).toBeTruthy();
  });

  it("preserves unsaved edits when the personas list refreshes in the background", async () => {
    const { rerender } = render(PersonasPanel, {
      props: {
        personas: [
          makePersona(1, {
            name: "Security Reviewer",
            prompt: "Initial prompt.",
          }),
        ],
      },
    });

    await fireEvent.click(screen.getByTestId("persona-item"));
    const nameInput = screen.getByLabelText(/^Name/);
    await fireEvent.input(nameInput, { target: { value: "AppSec Draft" } });

    await rerender({
      personas: [
        makePersona(1, {
          name: "Security Reviewer",
          prompt: "Initial prompt.",
        }),
      ],
    });

    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe(
      "AppSec Draft",
    );
  });
});
