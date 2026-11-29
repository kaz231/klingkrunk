// @ts-check
import { invoke } from "@tauri-apps/api/core";

/**
 * @typedef {Object} LlmModelInfo
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} filename
 * @property {number} expectedSizeBytes
 * @property {string} sha256
 * @property {"installed" | "downloading" | "not_installed" | string} status
 * @property {number | null} installedBytes
 * @property {number} downloadedBytes
 * @property {number} totalBytes
 * @property {string} localPath
 */

/**
 * @typedef {Object} LlmUsageLog
 * @property {number} id
 * @property {string} modelId
 * @property {string} taskType
 * @property {boolean} coldLoad
 * @property {number} modelLoadMs
 * @property {number} inferenceMs
 * @property {number} totalMs
 * @property {number} promptChars
 * @property {number | null} promptTokens
 * @property {number | null} completionTokens
 * @property {string | null} outputText
 * @property {string | null} error
 * @property {string} createdAt
 */

/**
 * @returns {Promise<LlmModelInfo[]>}
 */
export function listLlmModels() {
  return invoke("list_llm_models");
}

/**
 * @param {string} modelId
 * @returns {Promise<void>}
 */
export function downloadLlmModel(modelId) {
  return invoke("download_llm_model", { modelId });
}

/**
 * @param {string} modelId
 * @returns {Promise<void>}
 */
export function cancelLlmDownload(modelId) {
  return invoke("cancel_llm_download", { modelId });
}

/**
 * @param {string} modelId
 * @returns {Promise<void>}
 */
export function deleteLlmModel(modelId) {
  return invoke("delete_llm_model", { modelId });
}

/**
 * @param {string} title
 * @param {string} [description=""]
 * @returns {Promise<string>}
 */
export function generateBranchTitle(title, description = "") {
  return invoke("generate_branch_title", { title, description });
}

/**
 * @param {number | null} [limit=30]
 * @returns {Promise<LlmUsageLog[]>}
 */
export function listLlmUsageLogs(limit = 30) {
  return invoke("list_llm_usage_logs", { limit });
}

/**
 * @returns {Promise<void>}
 */
export function clearLlmUsageLogs() {
  return invoke("clear_llm_usage_logs");
}
