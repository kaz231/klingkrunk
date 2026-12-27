import { isMacPlatform } from "../shared/utils/platform.js";

export const SHORTCUT_ID = Object.freeze({
  PROJECT_SEARCH: "project_search",
} as const);

export const SHORTCUT_CATEGORY = Object.freeze({
  NAVIGATION: "navigation",
} as const);

const SPECIAL_KEY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  " ": "Space",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  Enter: "Enter",
  Escape: "Esc",
});

export interface ShortcutBinding {
  key: string;
  mod?: boolean;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export interface ShortcutDefinition {
  id: string;
  label: string;
  description: string;
  category: string;
  binding: ShortcutBinding;
  allowInDialog?: boolean;
  ignoreInTerminalOnNonMac?: boolean;
}

export interface ShortcutInfo {
  id: string;
  label: string;
  description: string;
  category: string;
  shortcutLabel: string;
  binding: ShortcutBinding;
}

export interface ShortcutMatchEvent {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  target?: EventTarget | null;
}

export interface ListShortcutsOptions {
  isMac?: boolean;
  category?: string;
}

export interface ListenShortcutOptions {
  isMac?: boolean;
  target?: EventTarget | null;
  preventDefault?: boolean;
  when?: (event: KeyboardEvent) => boolean;
}

interface ShortcutListenerEntry {
  shortcutId: string;
  handler: (event: KeyboardEvent) => void;
  isMac: boolean;
  preventDefault: boolean;
  when?: (event: KeyboardEvent) => boolean;
}

interface TargetSubscription {
  entries: Set<ShortcutListenerEntry>;
  listener: (event: Event) => void;
}

export interface ShortcutService {
  listShortcuts(options?: ListShortcutsOptions): ShortcutInfo[];
  getShortcut(shortcutId: string, isMac?: boolean): ShortcutInfo | null;
  getShortcutLabel(shortcutId: string, isMac?: boolean): string;
  matchesShortcut(
    shortcutId: string,
    event: ShortcutMatchEvent | null | undefined,
    isMac?: boolean,
  ): boolean;
  canTriggerShortcut(
    shortcutId: string,
    event: ShortcutMatchEvent | null | undefined,
    isMac?: boolean,
  ): boolean;
  listenShortcut(
    shortcutId: string,
    handler: (event: KeyboardEvent) => void,
    options?: ListenShortcutOptions,
  ): () => void;
}

export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] =
  Object.freeze([
    Object.freeze({
      id: SHORTCUT_ID.PROJECT_SEARCH,
      label: "Search projects",
      description: "Focus project search in the title bar",
      category: SHORTCUT_CATEGORY.NAVIGATION,
      binding: Object.freeze({
        key: "k",
        mod: true,
      }),
      allowInDialog: false,
      ignoreInTerminalOnNonMac: true,
    }),
  ]);

function formatKeyLabel(key: string): string {
  const normalized = String(key ?? "");
  if (SPECIAL_KEY_LABELS[normalized]) {
    return SPECIAL_KEY_LABELS[normalized];
  }
  return normalized.length === 1 ? normalized.toUpperCase() : normalized;
}

/**
 * Format a shortcut binding into a platform-appropriate display label.
 */
export function formatShortcutBinding(
  binding: ShortcutBinding | null | undefined,
  isMac: boolean = isMacPlatform(),
): string {
  if (!binding) return "";
  const keyLabel = formatKeyLabel(binding.key);

  if (isMac) {
    const parts: string[] = [];
    if (binding.ctrl) parts.push("⌃");
    if (binding.alt) parts.push("⌥");
    if (binding.shift) parts.push("⇧");
    if (binding.mod || binding.meta) parts.push("⌘");
    parts.push(keyLabel);
    return parts.join("");
  }

  const parts: string[] = [];
  if (binding.mod || binding.ctrl) parts.push("Ctrl");
  if (binding.alt) parts.push("Alt");
  if (binding.shift) parts.push("Shift");
  if (binding.meta) parts.push("Meta");
  parts.push(keyLabel);
  return parts.join("+");
}

function matchesBinding(
  binding: ShortcutBinding | null | undefined,
  event: ShortcutMatchEvent | null | undefined,
  isMac: boolean,
): boolean {
  if (!binding || !event || event.isComposing) {
    return false;
  }

  if (
    String(event.key ?? "").toLowerCase() !==
    String(binding.key ?? "").toLowerCase()
  ) {
    return false;
  }

  const expectMeta = isMac
    ? Boolean(binding.mod || binding.meta)
    : Boolean(binding.meta);
  const expectCtrl = isMac
    ? Boolean(binding.ctrl)
    : Boolean(binding.mod || binding.ctrl);
  const expectAlt = Boolean(binding.alt);
  const expectShift = Boolean(binding.shift);

  return (
    Boolean(event.metaKey) === expectMeta &&
    Boolean(event.ctrlKey) === expectCtrl &&
    Boolean(event.altKey) === expectAlt &&
    Boolean(event.shiftKey) === expectShift
  );
}

function isBlockedByContext(
  definition: ShortcutDefinition,
  event: ShortcutMatchEvent | null | undefined,
  isMac: boolean,
): boolean {
  if (
    !definition.allowInDialog &&
    typeof document !== "undefined" &&
    document.querySelector("dialog[open]")
  ) {
    return true;
  }

  if (
    definition.ignoreInTerminalOnNonMac &&
    !isMac &&
    typeof Element !== "undefined" &&
    event?.target instanceof Element &&
    event.target.closest(".xterm")
  ) {
    return true;
  }

  return false;
}

function toShortcutInfo(
  definition: ShortcutDefinition,
  isMac: boolean,
): ShortcutInfo {
  return {
    id: definition.id,
    label: definition.label,
    description: definition.description,
    category: definition.category,
    shortcutLabel: formatShortcutBinding(definition.binding, isMac),
    binding: definition.binding,
  };
}

/**
 * Create a centralized shortcut registry and listener service.
 */
export function createShortcutService(
  definitions: readonly ShortcutDefinition[] = SHORTCUT_DEFINITIONS,
): ShortcutService {
  const byId = new Map<string, ShortcutDefinition>(
    definitions.map((def) => [def.id, def]),
  );
  const targetSubscriptions = new Map<EventTarget, TargetSubscription>();

  function listShortcuts({
    isMac = isMacPlatform(),
    category,
  }: ListShortcutsOptions = {}): ShortcutInfo[] {
    return definitions
      .filter((def) => !category || def.category === category)
      .map((def) => toShortcutInfo(def, isMac));
  }

  function getShortcut(
    shortcutId: string,
    isMac: boolean = isMacPlatform(),
  ): ShortcutInfo | null {
    const def = byId.get(shortcutId);
    return def ? toShortcutInfo(def, isMac) : null;
  }

  function getShortcutLabel(
    shortcutId: string,
    isMac: boolean = isMacPlatform(),
  ): string {
    return getShortcut(shortcutId, isMac)?.shortcutLabel ?? "";
  }

  function matchesShortcut(
    shortcutId: string,
    event: ShortcutMatchEvent | null | undefined,
    isMac: boolean = isMacPlatform(),
  ): boolean {
    const def = byId.get(shortcutId);
    if (!def) return false;
    return matchesBinding(def.binding, event, isMac);
  }

  function canTriggerShortcut(
    shortcutId: string,
    event: ShortcutMatchEvent | null | undefined,
    isMac: boolean = isMacPlatform(),
  ): boolean {
    const def = byId.get(shortcutId);
    if (!def || !matchesBinding(def.binding, event, isMac)) {
      return false;
    }
    return !isBlockedByContext(def, event, isMac);
  }

  /**
   * Listen for a named shortcut on the given EventTarget (defaults to `window`).
   */
  function listenShortcut(
    shortcutId: string,
    handler: (event: KeyboardEvent) => void,
    options: ListenShortcutOptions = {},
  ): () => void {
    const {
      isMac = isMacPlatform(),
      target = typeof window !== "undefined" ? window : null,
      preventDefault = true,
      when,
    } = options;

    if (!byId.has(shortcutId) || typeof handler !== "function" || !target) {
      return () => {};
    }

    let sub = targetSubscriptions.get(target);
    if (!sub) {
      const entries = new Set<ShortcutListenerEntry>();
      const listener = (rawEvent: Event): void => {
        const event = rawEvent as KeyboardEvent;
        for (const entry of Array.from(entries)) {
          if (entry.when && !entry.when(event)) continue;
          if (!canTriggerShortcut(entry.shortcutId, event, entry.isMac)) {
            continue;
          }
          if (entry.preventDefault) {
            event.preventDefault?.();
          }
          entry.handler(event);
        }
      };
      sub = { entries, listener };
      targetSubscriptions.set(target, sub);
      target.addEventListener("keydown", listener);
    }

    const activeSub = sub;
    const entry: ShortcutListenerEntry = {
      shortcutId,
      handler,
      isMac,
      preventDefault,
      when,
    };
    activeSub.entries.add(entry);

    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      activeSub.entries.delete(entry);
      if (activeSub.entries.size === 0) {
        target.removeEventListener("keydown", activeSub.listener);
        targetSubscriptions.delete(target);
      }
    };
  }

  return {
    listShortcuts,
    getShortcut,
    getShortcutLabel,
    matchesShortcut,
    canTriggerShortcut,
    listenShortcut,
  };
}

const defaultShortcutService = createShortcutService();

export const {
  listShortcuts,
  getShortcut,
  getShortcutLabel,
  matchesShortcut,
  canTriggerShortcut,
  listenShortcut,
} = defaultShortcutService;
