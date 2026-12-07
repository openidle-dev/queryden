const UNSAFE_FILENAME_CHARS = /[^a-zA-Z0-9_-]/g;

/** `{folderOrConnection}_{database}_{tabId8}.sql`, safe on Windows, macOS and Linux. */
export function autoSaveFileName(folderOrConnectionName: string | undefined, database: string | undefined, tabId: string): string {
  const folderPart = (folderOrConnectionName || "unknown").replace(UNSAFE_FILENAME_CHARS, "_");
  const dbPart = (database || "none").replace(UNSAFE_FILENAME_CHARS, "_");
  return `${folderPart}_${dbPart}_${tabId.slice(0, 8)}.sql`;
}

export const AUTO_SAVE_DIR_PICKER = { directory: true, multiple: false, recursive: true, title: "Choose Auto-Save Directory" } as const;

const FS_SCOPE_ERROR = /forbidden|not allowed|scope/i;

export function autoSaveErrorMessage(reason: string): string {
  return FS_SCOPE_ERROR.test(reason)
    ? `QueryDen has no write access to the auto-save folder. Choose it again with Browse under Settings → Auto Save to grant access. (${reason})`
    : `Could not open the file manager: ${reason}`;
}
