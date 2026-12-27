<script lang="ts">
  import { untrack } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import { validateAndBuildPersonaInput } from "../personaForm.js";
  import type { Persona, PersonaInput } from "../types.js";

  interface Props {
    persona?: Persona | null;
    saving?: boolean;
    onSave?: ((input: PersonaInput) => Promise<unknown> | void) | undefined;
    onCancel?: (() => void) | undefined;
  }

  let {
    persona = null,
    saving = false,
    onSave = undefined,
    onCancel = undefined,
  }: Props = $props();

  let name = $state("");
  let prompt = $state("");
  let nameError = $state("");
  let promptError = $state("");
  let saveError = $state("");
  let nameEdited = $state(false);
  let promptEdited = $state(false);

  let nameInputEl = $state<HTMLInputElement | null>(null);
  let promptInputEl = $state<HTMLTextAreaElement | null>(null);

  let personaId = $derived(persona?.id ?? null);

  $effect(() => {
    void personaId;
    const initial = untrack(() => persona);
    name = initial?.name ?? "";
    prompt = initial?.prompt ?? "";
    nameError = "";
    promptError = "";
    saveError = "";
    nameEdited = false;
    promptEdited = false;
  });

  function handleNameInput(): void {
    nameEdited = true;
    nameError = "";
    saveError = "";
  }

  function handlePromptInput(): void {
    promptEdited = true;
    promptError = "";
    saveError = "";
  }

  function handleNameBlur(): void {
    if (!nameEdited) return;
    const result = validateAndBuildPersonaInput({ name, prompt });
    nameError = result.valid ? "" : result.errors.name;
  }

  function handlePromptBlur(): void {
    if (!promptEdited) return;
    const result = validateAndBuildPersonaInput({ name, prompt });
    promptError = result.valid ? "" : result.errors.prompt;
  }

  async function handleSubmit(event: Event): Promise<void> {
    event.preventDefault();
    saveError = "";

    const result = validateAndBuildPersonaInput({ name, prompt });
    if (!result.valid) {
      nameError = result.errors.name;
      promptError = result.errors.prompt;
      if (result.errors.name) {
        nameInputEl?.focus();
      } else if (result.errors.prompt) {
        promptInputEl?.focus();
      }
      return;
    }

    try {
      await onSave?.(result.payload);
    } catch (err) {
      saveError = String(err);
    }
  }
</script>

<form
  novalidate
  onsubmit={handleSubmit}
  aria-labelledby="persona-editor-heading"
  class="flex h-full flex-col overflow-hidden"
>
  <header
    class="flex shrink-0 items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-8 py-ui-5"
  >
    <div class="min-w-0">
      <h2
        id="persona-editor-heading"
        class="text-ui-lg font-semibold text-text-strong"
      >
        {persona ? "Edit Persona" : "New Persona"}
      </h2>
      <p class="mt-ui-1 text-ui-xs text-text-muted">
        Provide a clear name and prompt describing how this persona should
        behave.
      </p>
    </div>
    <div class="flex shrink-0 items-center gap-ui-2">
      <Button
        type="button"
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        disabled={saving}
        onclick={() => onCancel?.()}
      >
        Cancel
      </Button>
      <Button
        type="submit"
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.SM}
        disabled={saving}
      >
        {saving ? "Saving..." : persona ? "Save Changes" : "Create Persona"}
      </Button>
    </div>
  </header>

  <div class="flex-1 overflow-y-auto px-ui-8 py-ui-6">
    <div class="mx-auto max-w-2xl space-y-ui-5">
      {#if saveError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.SM}
          data-testid="persona-save-error"
        >
          {saveError}
        </Alert>
      {/if}

      <div>
        <label
          for="persona-name"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Name
          <span aria-hidden="true" class="text-status-danger">*</span>
        </label>
        <input
          bind:this={nameInputEl}
          id="persona-name"
          name="name"
          type="text"
          required
          bind:value={name}
          oninput={handleNameInput}
          onblur={handleNameBlur}
          aria-invalid={nameError ? "true" : "false"}
          aria-describedby={nameError ? "persona-name-error" : undefined}
          placeholder="e.g. Security Reviewer"
          class="mt-ui-1 w-full rounded-ui-lg border bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary placeholder:text-text-subtle focus:ring-1 focus:outline-none {nameError
            ? 'border-status-danger focus:border-status-danger focus:ring-status-danger'
            : 'border-border-default focus:border-accent-primary focus:ring-focus-ring'}"
        />
        {#if nameError}
          <p
            id="persona-name-error"
            role="alert"
            class="mt-ui-1-5 text-ui-xs text-status-danger-text"
          >
            {nameError}
          </p>
        {/if}
      </div>

      <div>
        <label
          for="persona-prompt"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Prompt
          <span aria-hidden="true" class="text-status-danger">*</span>
        </label>
        <textarea
          bind:this={promptInputEl}
          id="persona-prompt"
          name="prompt"
          rows="8"
          required
          bind:value={prompt}
          oninput={handlePromptInput}
          onblur={handlePromptBlur}
          aria-invalid={promptError ? "true" : "false"}
          aria-describedby={promptError ? "persona-prompt-error" : undefined}
          placeholder="e.g. Review code changes with a focus on authentication, authorization, and input validation."
          class="mt-ui-1 w-full rounded-ui-lg border bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary placeholder:text-text-subtle focus:ring-1 focus:outline-none {promptError
            ? 'border-status-danger focus:border-status-danger focus:ring-status-danger'
            : 'border-border-default focus:border-accent-primary focus:ring-focus-ring'}"
        ></textarea>
        {#if promptError}
          <p
            id="persona-prompt-error"
            role="alert"
            class="mt-ui-1-5 text-ui-xs text-status-danger-text"
          >
            {promptError}
          </p>
        {/if}
      </div>
    </div>
  </div>
</form>
