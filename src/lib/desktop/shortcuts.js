import { isMacPlatform } from "../shared/utils/platform.js";

export const SHORTCUT_ID = Object.freeze({
  PROJECT_SEARCH: "project_search",
});

export const SHORTCUT_CATEGORY = Object.freeze({
  NAVIGATION: "navigation",
});

const SPECIAL_KEY_LABELS = Object.freeze({
  " ": "Space",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  Enter: "Enter",
  Escape: "Esc",
});

/**
 * @typedef {Object} ShortcutBinding
 * @property {string} key
 * @property {boolean} [mod]
 * @property {boolean} [ctrl]
 * @property {boolean} [meta]
 * @property {boolean} [alt]
 * @property {boolean} [shift]
 */

/**
 * @typedef {Object} ShortcutDefinition
 * @property {string} id
 * @property {string} label
 * @property {string} description
 * @property {string} category
 * @property {ShortcutBinding} binding
 * @property {boolean} [allowInDialog]
 * @property {boolean} [ignoreInTerminalOnNonMac]
 */

/**
 * @typedef {Object} ShortcutInfo
 * @property {string} id
 * @property {string} label
 * @property {string} description
 * @property {string} category
 * @property {string} shortcutLabel
 * @property {ShortcutBinding} binding
 */

/** @type {readonly ShortcutDefinition[]} */
export const SHORTCUT_DEFINITIONS = Object.freeze([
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

function formatKeyLabel(key) {
  const normalized = String(key ?? "");
  if (SPECIAL_KEY_LABELS[normalized]) {
    return SPECIAL_KEY_LABELS[normalized];
  }
  return normalized.length === 1 ? normalized.toUpperCase() : normalized;
}

/**
 * Format a shortcut binding into a platform-appropriate display label.
 *
 * @param {ShortcutBinding} binding
 * @param {boolean} [isMac]
 * @returns {string}
 */
export function formatShortcutBinding(binding, isMac = isMacPlatform()) {
  if (!binding) return "";
  const keyLabel = formatKeyLabel(binding.key);

  if (isMac) {
    const parts = [];
    if (binding.ctrl) parts.push("⌃");
    if (binding.alt) parts.push("⌥");
    if (binding.shift) parts.push("⇧");
    if (binding.mod || binding.meta) parts.push("⌘");
    parts.push(keyLabel);
    return parts.join("");
  }

  const parts = [];
  if (binding.mod || binding.ctrl) parts.push("Ctrl");
  if (binding.alt) parts.push("Alt");
  if (binding.shift) parts.push("Shift");
  if (binding.meta) parts.push("Meta");
  parts.push(keyLabel);
  return parts.join("+");
}

function matchesBinding(binding, event, isMac) {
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

function isBlockedByContext(definition, event, isMac) {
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

function toShortcutInfo(definition, isMac) {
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
 *
 * @param {readonly ShortcutDefinition[]} [definitions]
 */
export function createShortcutService(definitions = SHORTCUT_DEFINITIONS) {
  const byId = new Map(definitions.map((def) => [def.id, def]));
  /** @type {Map<EventTarget, { entries: Set<{ shortcutId: string, handler: (event: KeyboardEvent) => void, isMac: boolean, preventDefault: boolean, when?: (event: KeyboardEvent) => boolean }>, listener: (event: Event) => void }>} */
  const targetSubscriptions = new Map();

  function listShortcuts({ isMac = isMacPlatform(), category } = {}) {
    return definitions
      .filter((def) => !category || def.category === category)
      .map((def) => toShortcutInfo(def, isMac));
  }

  function getShortcut(shortcutId, isMac = isMacPlatform()) {
    const def = byId.get(shortcutId);
    return def ? toShortcutInfo(def, isMac) : null;
  }

  function getShortcutLabel(shortcutId, isMac = isMacPlatform()) {
    return getShortcut(shortcutId, isMac)?.shortcutLabel ?? "";
  }

  function matchesShortcut(shortcutId, event, isMac = isMacPlatform()) {
    const def = byId.get(shortcutId);
    if (!def) return false;
    return matchesBinding(def.binding, event, isMac);
  }

  function canTriggerShortcut(shortcutId, event, isMac = isMacPlatform()) {
    const def = byId.get(shortcutId);
    if (!def || !matchesBinding(def.binding, event, isMac)) {
      return false;
    }
    return !isBlockedByContext(def, event, isMac);
  }

  /**
   * Listen for a named shortcut on the given EventTarget (defaults to `window`).
   *
   * @param {string} shortcutId
   * @param {(event: KeyboardEvent) => void} handler
   * @param {{ isMac?: boolean, target?: EventTarget | null, preventDefault?: boolean, when?: (event: KeyboardEvent) => boolean }} [options]
   * @returns {() => void}
   */
  function listenShortcut(shortcutId, handler, options = {}) {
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
      const entries = new Set();
      const listener = (rawEvent) => {
        const event = /** @type {KeyboardEvent} */ (rawEvent);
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

    const entry = { shortcutId, handler, isMac, preventDefault, when };
    sub.entries.add(entry);

    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      sub.entries.delete(entry);
      if (sub.entries.size === 0) {
        target.removeEventListener("keydown", sub.listener);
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
