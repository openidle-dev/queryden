const UNSAFE_FILENAME_CHARS = /[^a-zA-Z0-9_-]/g;

/** `{folderOrConnection}_{database}_{tabId8}.sql`, safe on Windows, macOS and Linux. */
export function autoSaveFileName(folderOrConnectionName: string | undefined, database: string | undefined, tabId: string): string {
  const folderPart = (folderOrConnectionName || "unknown").replace(UNSAFE_FILENAME_CHARS, "_");
  const dbPart = (database || "none").replace(UNSAFE_FILENAME_CHARS, "_");
  return `${folderPart}_${dbPart}_${tabId.slice(0, 8)}.sql`;
}
