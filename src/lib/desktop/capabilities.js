// @ts-check
import {
  openProjectFileInVscode,
  openProjectFolder,
  openProjectInVscode,
  revealProjectFileInFinder,
} from "$lib/features/projects";
import {
  isVscodeAvailable,
  openDirectoryDialog,
  openExternalUrl,
} from "./system.js";

/**
 * Create explicit desktop capability callbacks injected from the app shell
 * into platform-agnostic feature views and stores.
 */
export function createDesktopCapabilities() {
  return Object.freeze({
    isVscodeAvailable,
    openExternalUrl,
    openDirectoryDialog,
    openProjectFolder,
    openProjectInVscode,
    openProjectFileInVscode,
    revealProjectFileInFinder,
  });
}
