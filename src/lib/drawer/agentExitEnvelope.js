// @ts-check

export const EXIT_ENVELOPE_YES_NO = Object.freeze({
  YES: "yes",
  NO: "no",
});

/** @type {Set<string>} */
const YES_NO_VALUES = new Set(Object.values(EXIT_ENVELOPE_YES_NO));

/**
 * Finds the start index of the balanced `{` matching `endIndex` (`}`),
 * respecting JSON string literals and escaped quotes.
 *
 * @param {string} text
 * @param {number} endIndex
 * @returns {number}
 */
function findMatchingBraceStart(text, endIndex) {
  let depth = 0;
  let inString = false;

  for (let i = endIndex; i >= 0; i -= 1) {
    const ch = text[i];
    if (inString) {
      if (ch === '"') {
        let backslashes = 0;
        let k = i - 1;
        while (k >= 0 && text[k] === "\\") {
          backslashes += 1;
          k -= 1;
        }
        if (backslashes % 2 === 0) {
          inString = false;
        }
      }
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "}") {
      depth += 1;
    } else if (ch === "{") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
}

/**
 * Validates that a parsed JSON value matches the AgentExitEnvelope schema.
 *
 * @param {unknown} value
 * @returns {{
 *   requires_approval: "yes" | "no",
 *   approval_request: string,
 *   summary: string,
 *   code_was_modified: "yes" | "no",
 * } | null}
 */
function validateExitEnvelope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const obj = /** @type {Record<string, unknown>} */ (value);
  if (
    !Object.hasOwn(obj, "requires_approval") ||
    !Object.hasOwn(obj, "approval_request") ||
    !Object.hasOwn(obj, "summary") ||
    !Object.hasOwn(obj, "code_was_modified")
  ) {
    return null;
  }
  if (
    typeof obj.requires_approval !== "string" ||
    !YES_NO_VALUES.has(obj.requires_approval) ||
    typeof obj.code_was_modified !== "string" ||
    !YES_NO_VALUES.has(obj.code_was_modified) ||
    typeof obj.summary !== "string"
  ) {
    return null;
  }
  if (
    obj.approval_request !== null &&
    typeof obj.approval_request !== "string"
  ) {
    return null;
  }
  const approvalRequest = obj.approval_request ?? "";
  if (
    obj.requires_approval === EXIT_ENVELOPE_YES_NO.YES &&
    !approvalRequest.trim()
  ) {
    return null;
  }
  return {
    requires_approval: /** @type {"yes" | "no"} */ (obj.requires_approval),
    approval_request: approvalRequest,
    summary: obj.summary,
    code_was_modified: /** @type {"yes" | "no"} */ (obj.code_was_modified),
  };
}

/**
 * Extracts the latest valid JSON exit envelope from a coding agent's step logs.
 *
 * @param {string | null | undefined} logs
 * @returns {{
 *   requires_approval: "yes" | "no",
 *   approval_request: string,
 *   summary: string,
 *   code_was_modified: "yes" | "no",
 * } | null}
 */
export function parseLatestAgentExitEnvelope(logs) {
  if (typeof logs !== "string" || !logs.trim()) {
    return null;
  }

  let searchEnd = logs.length - 1;
  while (searchEnd >= 0) {
    const closeIdx = logs.lastIndexOf("}", searchEnd);
    if (closeIdx === -1) {
      return null;
    }
    const openIdx = findMatchingBraceStart(logs, closeIdx);
    if (openIdx !== -1) {
      const candidate = logs.slice(openIdx, closeIdx + 1);
      try {
        const parsed = JSON.parse(candidate);
        const validated = validateExitEnvelope(parsed);
        if (validated) {
          return validated;
        }
      } catch {
        // Continue searching earlier JSON objects in the log.
      }
      searchEnd = openIdx - 1;
    } else {
      searchEnd = closeIdx - 1;
    }
  }

  return null;
}
