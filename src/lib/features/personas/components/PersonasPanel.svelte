<script lang="ts">
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronRightIcon,
  } from "$lib/ui";
  import {
    PERSONAS_PANEL_MODE,
    type Persona,
    type PersonaInput,
    type PersonasPanelMode,
  } from "../types.js";
  import PersonaEditor from "./PersonaEditor.svelte";

  const PANEL_MODE = PERSONAS_PANEL_MODE;

  interface Props {
    personas?: Persona[];
    loading?: boolean;
    error?: string;
    onCreatePersona?:
      ((input: PersonaInput) => Promise<unknown> | void) | undefined;
    onUpdatePersona?:
      | ((id: number, input: PersonaInput) => Promise<unknown> | void)
      | undefined;
  }

  let {
    personas = [],
    loading = false,
    error = "",
    onCreatePersona = undefined,
    onUpdatePersona = undefined,
  }: Props = $props();

  let mode = $state<PersonasPanelMode>(PANEL_MODE.LIST);
  let editingPersonaId = $state<number | null>(null);
  let saving = $state(false);

  let editingPersona = $derived(
    personas.find((p) => p.id === editingPersonaId) ?? null,
  );

  function openCreate(): void {
    editingPersonaId = null;
    mode = PANEL_MODE.CREATE;
  }

  function openEdit(id: number): void {
    editingPersonaId = id;
    mode = PANEL_MODE.EDIT;
  }

  function closeEditor(): void {
    editingPersonaId = null;
    mode = PANEL_MODE.LIST;
  }

  async function handleSave(input: PersonaInput): Promise<void> {
    saving = true;
    try {
      if (mode === PANEL_MODE.EDIT && editingPersona) {
        await onUpdatePersona?.(editingPersona.id, input);
      } else {
        await onCreatePersona?.(input);
      }
      closeEditor();
    } finally {
      saving = false;
    }
  }
</script>

<div class="flex h-full flex-col overflow-hidden">
  {#if mode === PANEL_MODE.CREATE || (mode === PANEL_MODE.EDIT && editingPersona)}
    <PersonaEditor
      persona={mode === PANEL_MODE.EDIT ? editingPersona : null}
      {saving}
      onSave={handleSave}
      onCancel={closeEditor}
    />
  {:else}
    <header
      class="flex shrink-0 flex-wrap items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-8 py-ui-5"
    >
      <div>
        <h1 class="text-ui-xl font-bold tracking-tight text-text-strong">
          Personas
        </h1>
        <p class="mt-ui-1 text-ui-xs text-text-muted">
          Define reusable personas with names and prompts for AI agents.
        </p>
      </div>

      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.MD}
        data-testid="new-persona-button"
        onclick={openCreate}
      >
        <span aria-hidden="true">+</span>
        <span>New Persona</span>
      </Button>
    </header>

    {#if error}
      <div class="shrink-0 px-ui-8 pt-ui-6">
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.MD}
          class="mx-auto max-w-4xl"
          data-testid="personas-error-banner"
        >
          {error}
        </Alert>
      </div>
    {/if}

    <div class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6">
      {#if loading && personas.length === 0}
        <div
          class="flex h-full items-center justify-center text-ui-sm text-text-subtle"
        >
          Loading personas...
        </div>
      {:else if personas.length === 0}
        <div class="flex h-full items-center justify-center">
          <div
            data-testid="personas-empty-state"
            class="max-w-sm rounded-ui-2xl border border-dashed border-border-subtle bg-surface-subtle p-ui-8 text-center"
          >
            <h2 class="text-ui-base font-semibold text-text-primary">
              No personas yet
            </h2>
            <p class="mt-ui-2 text-ui-sm text-text-muted">
              Create your first persona with a name and prompt using New
              Persona.
            </p>
          </div>
        </div>
      {:else}
        <ul data-testid="personas-list" class="mx-auto max-w-4xl space-y-ui-3">
          {#each personas as persona (persona.id)}
            <li>
              <button
                type="button"
                data-testid="persona-item"
                data-persona-id={persona.id}
                onclick={() => openEdit(persona.id)}
                class="group flex w-full cursor-pointer items-start justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5 text-left transition hover:border-border-default hover:bg-surface-elevated/60 focus-visible:border-accent-border focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
              >
                <div class="min-w-0 flex-1">
                  <h2
                    data-testid="persona-item-name"
                    class="truncate text-ui-sm font-semibold text-text-strong group-hover:text-accent-hover"
                  >
                    {persona.name}
                  </h2>
                  <p
                    data-testid="persona-item-prompt"
                    class="mt-ui-1-5 line-clamp-2 text-ui-xs whitespace-pre-line text-text-muted"
                  >
                    {persona.prompt}
                  </p>
                </div>
                <span
                  class="mt-0.5 flex shrink-0 items-center gap-ui-1 text-ui-xs font-medium text-text-subtle group-hover:text-text-secondary"
                >
                  <span>Edit</span>
                  <ChevronRightIcon class="size-3.5" />
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>
