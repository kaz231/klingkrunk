import { highlight, type LanguageName } from "sugar-high";
import { lang as resolveSugarHighLang } from "sugar-high/lang";

/**
 * Extra fence/extension aliases not included in `sugar-high/lang`.
 */
const EXTRA_LANGUAGE_ALIASES: Readonly<Record<string, LanguageName>> =
  Object.freeze({
    mjs: "javascript",
    cjs: "javascript",
    mts: "typescript",
    cts: "typescript",
    pyw: "python",
    fish: "shell",
    shellscript: "shell",
    psm1: "powershell",
    hpp: "cpp",
    hh: "cpp",
    hxx: "cpp",
    h: "c",
    svg: "html",
    sass: "css",
    less: "css",
    tfvars: "hcl",
    containerfile: "dockerfile",
    json5: "json",
  });

export interface HighlightCodeOptions {
  lang?: string | null;
  filePath?: string | null;
}

/**
 * Normalizes a fence language identifier or alias to a canonical `sugar-high` language name.
 * Returns `undefined` when the language is empty or has no preset mapping.
 */
export function normalizeHighlightLanguage(
  lang: string | null | undefined,
): LanguageName | undefined {
  if (typeof lang !== "string") return undefined;
  const normalized = lang.trim().toLowerCase().replace(/^\./, "");
  if (!normalized) return undefined;
  const builtIn = resolveSugarHighLang(normalized);
  if (builtIn) return builtIn;
  return Object.hasOwn(EXTRA_LANGUAGE_ALIASES, normalized)
    ? EXTRA_LANGUAGE_ALIASES[normalized]
    : undefined;
}

/**
 * Infers a canonical `sugar-high` language name from a file path.
 */
export function inferLanguageFromPath(
  filePath: string | null | undefined,
): LanguageName | undefined {
  if (typeof filePath !== "string") return undefined;
  const trimmed = filePath.trim();
  if (!trimmed) return undefined;

  const baseName = trimmed.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (!baseName) return undefined;
  if (baseName === "dockerfile" || baseName.startsWith("dockerfile.")) {
    return "dockerfile";
  }

  const dotIdx = baseName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === baseName.length - 1) {
    return undefined;
  }
  return normalizeHighlightLanguage(baseName.slice(dotIdx + 1));
}

/**
 * Highlights source code into HTML using `sugar-high`.
 * Accepts a fence language tag (`lang`) and/or a `filePath` fallback.
 */
export function highlightCode(
  code: string | null | undefined,
  options: HighlightCodeOptions = {},
): string {
  if (code == null) return "";
  const source = String(code);
  if (source.length === 0) return "";

  const lang =
    normalizeHighlightLanguage(options?.lang) ??
    inferLanguageFromPath(options?.filePath);

  return lang ? highlight(source, { lang }) : highlight(source);
}
