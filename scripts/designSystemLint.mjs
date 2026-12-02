export const LINT_RULE = Object.freeze({
  RAW_HEX_COLOR: "no-raw-hex-color",
  RAW_COLOR_FUNCTION: "no-raw-color-function",
  HARDCODED_VALUE: "no-hardcoded-value",
});

const LINTABLE_EXTENSIONS = [".svelte", ".css", ".js"];
const EXCLUDED_PATH_PREFIXES = ["src/lib/ui/tokens/"];
const EXCLUDED_SUFFIXES = [".test.js", ".bench.js"];

const TOKEN_GOVERNED_CSS_PROPERTIES = new Set([
  "font-size",
  "line-height",
  "letter-spacing",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "padding-inline",
  "padding-inline-start",
  "padding-inline-end",
  "padding-block",
  "padding-block-start",
  "padding-block-end",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-inline",
  "margin-inline-start",
  "margin-inline-end",
  "margin-block",
  "margin-block-start",
  "margin-block-end",
  "gap",
  "row-gap",
  "column-gap",
  "border-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
  "border-start-start-radius",
  "border-start-end-radius",
  "border-end-start-radius",
  "border-end-end-radius",
]);

const HEX_COLOR_RE =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g;
const COLOR_FUNCTION_RE = /\b(?:rgba?|hsla?|oklch|oklab|lch|lab)\s*\([^)]*\)/gi;
const CSS_HARDCODED_UNIT_RE =
  /(?<![a-zA-Z0-9_-])(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|pt)\b/gi;

const TAILWIND_ARBITRARY_HEX_RE =
  /(?<![a-zA-Z0-9_-])(?:[a-z0-9-]+:)*[a-z][a-z0-9-]*-\[#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?:\/[0-9]+)?\]/g;
const TAILWIND_ARBITRARY_COLOR_FN_RE =
  /(?<![a-zA-Z0-9_-])(?:[a-z0-9-]+:)*[a-z][a-z0-9-]*-\[(?:rgba?|hsla?|oklch|oklab|lch|lab)\([^\]]*\)\]/gi;
const TAILWIND_ARBITRARY_UNIT_RE =
  /(?<![a-zA-Z0-9_-])(?:[a-z0-9-]+:)*-?[a-z][a-z0-9-]*-\[(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|pt|ch|vw|vh|dvh|svh)\]/g;

const JS_STANDALONE_HEX_LITERAL_RE =
  /(["'`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\1/g;
const JS_STANDALONE_COLOR_FN_LITERAL_RE =
  /(["'`])\s*(?:rgba?|hsla?|oklch|oklab|lch|lab)\s*\([^)]*\)\s*\1/gi;

function normalizePath(filePath) {
  return String(filePath || "")
    .replaceAll("\\", "/")
    .replace(/^\.\//, "");
}

export function isLintableFrontendFile(filePath) {
  const normalized = normalizePath(filePath);
  if (!normalized.startsWith("src/")) return false;
  if (
    EXCLUDED_PATH_PREFIXES.some((prefix) => normalized.startsWith(prefix)) ||
    EXCLUDED_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
  ) {
    return false;
  }
  return LINTABLE_EXTENSIONS.some((ext) => normalized.endsWith(ext));
}

function blankPreservingNewlines(text) {
  return text.replace(/[^\n]/g, " ");
}

function stripCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, blankPreservingNewlines);
}

function stripHtmlComments(source) {
  return source.replace(/<!--[\s\S]*?-->/g, blankPreservingNewlines);
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blankPreservingNewlines)
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (match, prefix) => {
      return prefix + " ".repeat(match.length - prefix.length);
    });
}

function lineNumberAt(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isZeroDimension(token) {
  const numeric = parseFloat(token);
  return Number.isFinite(numeric) && numeric === 0;
}

function scanCssDeclarations(filePath, cssText, baseLine, violations) {
  const cleaned = stripCssComments(cssText);
  const declarationRe =
    /(^|[;{\n])\s*([a-z-]+)\s*:\s*([^;{}\n]+)(?=[;}\n]|$)/gi;

  for (const match of cleaned.matchAll(declarationRe)) {
    const property = match[2].toLowerCase();
    const rawValue = match[3];
    const valueOffset = match.index + match[0].indexOf(rawValue);
    const line = baseLine + lineNumberAt(cleaned, valueOffset) - 1;

    // Ignore Svelte dynamic expressions like `width: {pct}%`.
    const staticValue = rawValue.replace(/\{[^}]*\}/g, " ");

    for (const hexMatch of staticValue.matchAll(HEX_COLOR_RE)) {
      violations.push({
        filePath,
        line,
        rule: LINT_RULE.RAW_HEX_COLOR,
        match: hexMatch[0],
        message: `Raw hex color "${hexMatch[0]}" is forbidden; use a design token from src/lib/ui/tokens.`,
      });
    }

    for (const fnMatch of staticValue.matchAll(COLOR_FUNCTION_RE)) {
      violations.push({
        filePath,
        line,
        rule: LINT_RULE.RAW_COLOR_FUNCTION,
        match: fnMatch[0],
        message: `Raw color function "${fnMatch[0]}" is forbidden; use a design token from src/lib/ui/tokens.`,
      });
    }

    if (TOKEN_GOVERNED_CSS_PROPERTIES.has(property)) {
      const withoutTokenVars = staticValue.replace(
        /\bvar\(\s*--[a-zA-Z0-9_-]+\s*\)/g,
        " ",
      );
      for (const unitMatch of withoutTokenVars.matchAll(
        CSS_HARDCODED_UNIT_RE,
      )) {
        if (isZeroDimension(unitMatch[0])) continue;
        violations.push({
          filePath,
          line,
          rule: LINT_RULE.HARDCODED_VALUE,
          match: `${property}: ${unitMatch[0]}`,
          message: `Hardcoded CSS value "${unitMatch[0]}" on "${property}" is forbidden; use a design token.`,
        });
      }
    }
  }
}

function scanTailwindArbitraryValues(filePath, text, baseLine, violations) {
  for (const match of text.matchAll(TAILWIND_ARBITRARY_HEX_RE)) {
    violations.push({
      filePath,
      line: baseLine + lineNumberAt(text, match.index) - 1,
      rule: LINT_RULE.RAW_HEX_COLOR,
      match: match[0],
      message: `Raw hex color utility "${match[0]}" is forbidden; use a design token class.`,
    });
  }

  for (const match of text.matchAll(TAILWIND_ARBITRARY_COLOR_FN_RE)) {
    violations.push({
      filePath,
      line: baseLine + lineNumberAt(text, match.index) - 1,
      rule: LINT_RULE.RAW_COLOR_FUNCTION,
      match: match[0],
      message: `Raw color function utility "${match[0]}" is forbidden; use a design token class.`,
    });
  }

  for (const match of text.matchAll(TAILWIND_ARBITRARY_UNIT_RE)) {
    const innerValue = match[0].slice(match[0].indexOf("[") + 1, -1);
    if (isZeroDimension(innerValue)) continue;
    violations.push({
      filePath,
      line: baseLine + lineNumberAt(text, match.index) - 1,
      rule: LINT_RULE.HARDCODED_VALUE,
      match: match[0],
      message: `Hardcoded arbitrary value "${match[0]}" is forbidden; use a design token scale class.`,
    });
  }
}

function scanJsColorLiterals(filePath, jsText, baseLine, violations) {
  const cleaned = stripJsComments(jsText);
  for (const match of cleaned.matchAll(JS_STANDALONE_HEX_LITERAL_RE)) {
    violations.push({
      filePath,
      line: baseLine + lineNumberAt(cleaned, match.index) - 1,
      rule: LINT_RULE.RAW_HEX_COLOR,
      match: match[0],
      message: `Raw hex color literal ${match[0]} is forbidden; reference a design token instead.`,
    });
  }

  for (const match of cleaned.matchAll(JS_STANDALONE_COLOR_FN_LITERAL_RE)) {
    violations.push({
      filePath,
      line: baseLine + lineNumberAt(cleaned, match.index) - 1,
      rule: LINT_RULE.RAW_COLOR_FUNCTION,
      match: match[0],
      message: `Raw color function literal ${match[0]} is forbidden; reference a design token instead.`,
    });
  }
}

function scanSvelteSource(filePath, source, violations) {
  const withoutHtmlComments = stripHtmlComments(source);
  const styleBlockRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  const scriptBlockRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;

  let templateSource = withoutHtmlComments;

  for (const match of withoutHtmlComments.matchAll(styleBlockRe)) {
    const body = match[1];
    const bodyStart = match.index + match[0].indexOf(body);
    const baseLine = lineNumberAt(withoutHtmlComments, bodyStart);
    scanCssDeclarations(filePath, body, baseLine, violations);
    templateSource =
      templateSource.slice(0, match.index) +
      blankPreservingNewlines(match[0]) +
      templateSource.slice(match.index + match[0].length);
  }

  for (const match of withoutHtmlComments.matchAll(scriptBlockRe)) {
    const body = match[1];
    const bodyStart = match.index + match[0].indexOf(body);
    const baseLine = lineNumberAt(withoutHtmlComments, bodyStart);
    scanJsColorLiterals(filePath, body, baseLine, violations);
    scanTailwindArbitraryValues(
      filePath,
      stripJsComments(body),
      baseLine,
      violations,
    );
    templateSource =
      templateSource.slice(0, match.index) +
      blankPreservingNewlines(match[0]) +
      templateSource.slice(match.index + match[0].length);
  }

  scanTailwindArbitraryValues(filePath, templateSource, 1, violations);

  const inlineStyleRe = /\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi;
  for (const match of templateSource.matchAll(inlineStyleRe)) {
    const styleValue = match[2];
    const valueOffset = match.index + match[0].indexOf(styleValue);
    const baseLine = lineNumberAt(templateSource, valueOffset);
    scanCssDeclarations(filePath, styleValue, baseLine, violations);
  }

  const styleDirectiveRe = /\bstyle:([a-z-]+)\s*=\s*(["'])([\s\S]*?)\2/gi;
  for (const match of templateSource.matchAll(styleDirectiveRe)) {
    const property = match[1];
    const styleValue = match[3];
    const valueOffset = match.index + match[0].indexOf(styleValue);
    const baseLine = lineNumberAt(templateSource, valueOffset);
    scanCssDeclarations(
      filePath,
      `${property}: ${styleValue}`,
      baseLine,
      violations,
    );
  }
}

export function lintDesignSystemSource(filePath, content) {
  const normalized = normalizePath(filePath);
  if (!isLintableFrontendFile(normalized)) return [];

  const violations = [];

  if (normalized.endsWith(".css")) {
    scanCssDeclarations(normalized, content, 1, violations);
  } else if (normalized.endsWith(".svelte")) {
    scanSvelteSource(normalized, content, violations);
  } else if (normalized.endsWith(".js")) {
    const cleaned = stripJsComments(content);
    scanJsColorLiterals(normalized, content, 1, violations);
    scanTailwindArbitraryValues(normalized, cleaned, 1, violations);
  }

  return violations.sort((a, b) => a.line - b.line);
}

export function formatViolations(violations) {
  return violations
    .map(
      (violation) =>
        `${violation.filePath}:${violation.line} [${violation.rule}] ${violation.message}`,
    )
    .join("\n");
}
