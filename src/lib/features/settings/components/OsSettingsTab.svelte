<script lang="ts">
  import { onDestroy } from "svelte";
  import { Alert, ALERT_SIZE, ALERT_VARIANT, Switch } from "$lib/ui";
  import {
    getPreventDisplaySleepEnabled,
    getPreventSystemSleepEnabled,
    setPreventDisplaySleepEnabled,
    setPreventSystemSleepEnabled,
  } from "$lib/desktop/os.js";

  interface Props {
    open?: boolean;
  }

  interface SleepToggleParams {
    isSaving: () => boolean;
    setSaving: (value: boolean) => void;
    currentValue: () => boolean;
    persist: (enabled: boolean) => Promise<void>;
    applyValue: (value: boolean) => void;
  }

  interface SleepOption {
    id: string;
    title: string;
    description: string;
    ariaLabel: string;
    checked: boolean;
    disabled: boolean;
    onToggle: () => Promise<void>;
  }

  let { open = false }: Props = $props();

  let preventSystemSleep = $state(false);
  let preventDisplaySleep = $state(false);
  let osLoading = $state(false);
  let savingSystemSleep = $state(false);
  let savingDisplaySleep = $state(false);
  let osError = $state("");
  let loadSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));

  async function loadOsSettings(): Promise<void> {
    const seq = ++loadSeq;
    osLoading = true;
    osError = "";
    try {
      const [systemEnabled, displayEnabled] = await Promise.all([
        getPreventSystemSleepEnabled(),
        getPreventDisplaySleepEnabled(),
      ]);
      if (disposed || !isOpen || seq !== loadSeq) return;
      preventSystemSleep = Boolean(systemEnabled);
      preventDisplaySleep = Boolean(displayEnabled);
    } catch (err) {
      if (!disposed && seq === loadSeq) {
        osError = String(err);
      }
    } finally {
      if (!disposed && seq === loadSeq) {
        osLoading = false;
      }
    }
  }

  $effect(() => {
    if (!isOpen) return;
    loadOsSettings();
  });

  async function updateSleepToggle({
    isSaving,
    setSaving,
    currentValue,
    persist,
    applyValue,
  }: SleepToggleParams): Promise<void> {
    if (osLoading || isSaving()) return;
    const next = !currentValue();
    setSaving(true);
    osError = "";
    try {
      await persist(next);
      if (!disposed) {
        applyValue(next);
      }
    } catch (err) {
      if (!disposed) {
        osError = String(err);
      }
    } finally {
      if (!disposed) {
        setSaving(false);
      }
    }
  }

  let sleepOptions = $derived<SleepOption[]>([
    {
      id: "system-sleep",
      title: "Prevent idle system sleep",
      description:
        "Keep macOS awake from idle system sleep while any workflow is running.",
      ariaLabel: "Toggle prevent idle system sleep",
      checked: preventSystemSleep,
      disabled: osLoading || savingSystemSleep,
      onToggle: () =>
        updateSleepToggle({
          isSaving: () => savingSystemSleep,
          setSaving: (value) => (savingSystemSleep = value),
          currentValue: () => preventSystemSleep,
          persist: setPreventSystemSleepEnabled,
          applyValue: (value) => (preventSystemSleep = value),
        }),
    },
    {
      id: "display-sleep",
      title: "Prevent display sleep",
      description:
        "Keep the macOS display awake while any workflow is running.",
      ariaLabel: "Toggle prevent display sleep",
      checked: preventDisplaySleep,
      disabled: osLoading || savingDisplaySleep,
      onToggle: () =>
        updateSleepToggle({
          isSaving: () => savingDisplaySleep,
          setSaving: (value) => (savingDisplaySleep = value),
          currentValue: () => preventDisplaySleep,
          persist: setPreventDisplaySleepEnabled,
          applyValue: (value) => (preventDisplaySleep = value),
        }),
    },
  ]);
</script>

<div class="space-y-ui-4">
  {#each sleepOptions as option (option.id)}
    <div
      class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5"
    >
      <div class="flex items-start justify-between gap-ui-4">
        <div class="min-w-0">
          <h4 class="text-ui-sm font-semibold text-text-strong">
            {option.title}
          </h4>
          <p class="mt-ui-1 text-ui-xs/relaxed text-text-muted">
            {option.description}
          </p>
        </div>
        <Switch
          checked={option.checked}
          disabled={option.disabled}
          ariaLabel={option.ariaLabel}
          onclick={option.onToggle}
        />
      </div>
    </div>
  {/each}

  {#if osError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>{osError}</Alert>
  {/if}
</div>
