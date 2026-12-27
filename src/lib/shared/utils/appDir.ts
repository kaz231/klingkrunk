export const APP_DIR_NAME = ".sfapp" as const;

/**
 * Returns a display path inside the app's main directory (`~/.sfapp`).
 */
export function appDir(subpath: string | null | undefined = ""): string {
  const cleaned = String(subpath ?? "")
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join("/");
  return cleaned ? `~/${APP_DIR_NAME}/${cleaned}` : `~/${APP_DIR_NAME}`;
}
