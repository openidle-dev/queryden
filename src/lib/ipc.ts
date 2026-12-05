/**
 * Typed wrapper around Tauri's `invoke()`.
 *
 * Every Tauri command exposed by the Rust backend (see
 * `src-tauri/src/lib.rs` -> `tauri::generate_handler!`) appears here as an
 * entry in the `IpcCommands` map. The shape is:
 *
 *   command_name: { args: ArgsFromRust; result: ReturnFromRust }
 *
 * Naming conventions:
 *   - Args use camelCase. Tauri auto-converts these to snake_case for the
 *     Rust side, so `{ vaultPassword }` here lands as `vault_password: ...`
 *     in the Rust handler. Match the JS side, not Rust.
 *   - DTO field names match what comes over the wire literally. Most Rust
 *     structs in this project don't use `#[serde(rename_all)]`, so their
 *     fields stay snake_case in the JSON; the few that do (LocalHistoryEntry)
 *     are noted inline.
 *
 * Adding a new command:
 *   1. Add the `#[tauri::command]` in Rust and register it in `lib.rs`.
 *   2. Add an entry to `IpcCommands` below with `args` + `result`.
 *   3. Optionally export a per-command function for ergonomics.
 *
 * Call sites should prefer `invokeCmd("name", args)` over the per-command
 * helpers when the command is rarely used; helpers are only here for the
 * hottest paths so the IPC layer doesn't balloon.
 */

import { invoke as tauriInvoke } from "@tauri-apps/api/core";

// ─── DTOs (wire format) ──────────────────────────────────────────────────────

/**
 * Mirrors `src-tauri/src/storage.rs::StoredConnection`.
 * Rust serialization preserves snake_case; consumers that want camelCase
 * convert at the boundary.
 */
export interface StoredConnectionDto {
  id: string;
  name: string;
  db_type: string;
  host: string | null;
  port: number | null;
  database: string;
  username: string | null;
  password?: string | null;
  filepath: string | null;
  color?: string | null;
  is_vault?: boolean | null;
  vault_credential_id?: string | null;
  ssh_enabled?: boolean | null;
  ssh_host?: string | null;
  ssh_port?: number | null;
  ssh_username?: string | null;
  ssh_password?: string | null;
  ssh_key_path?: string | null;
  ssh_key_passphrase?: string | null;
  folder_id?: string | null;
}

/** Mirrors `storage.rs::Folder`. */
export interface FolderDto {
  id: string;
  name: string;
  parent_id?: string | null;
  order: number;
  color?: string | null;
}

/** Mirrors `storage.rs::ImportAdvancedResult`. */
export interface ImportAdvancedResultDto {
  imported: number;
  updated: number;
  skipped: number;
  connections: StoredConnectionDto[];
  vault_credentials: VaultCredentialDto[];
  folders: FolderDto[];
}

/** Mirrors `storage.rs::VaultCredential`. */
export interface VaultCredentialDto {
  id: string;
  name: string;
  username: string | null;
  password: string | null;
}

/** Mirrors `storage.rs::QueryHistoryItem`. */
export interface QueryHistoryItemDto {
  id: string;
  connection_id: string;
  connection_name: string;
  query: string;
  executed_at: number;
  duration: number | null;
  row_count: number | null;
  success: boolean;
}

/** Mirrors `storage.rs::SavedQueryItem`. */
export interface SavedQueryItemDto {
  id: string;
  name: string;
  query: string;
  database: string;
  connection_id: string;
  created_at: number;
}

/** Mirrors `storage.rs::LocalHistoryEntry` — NOTE: serde camelCase. */
export interface LocalHistoryEntryDto {
  timestamp: number;
  filePath: string;
  content: string;
  label: string | null;
}

/** Mirrors `ssh.rs::TunnelInfo`. */
export interface TunnelInfoDto {
  connection_id: string;
  local_port: number;
  remote_host: string;
  remote_port: number;
}

/** Mirrors `cli.rs::ToolInfo`. */
export interface CliToolInfoDto {
  kind: string;
  major_version: number | null;
  available: boolean;
  path: string | null;
  source: CliToolSource | null;
  version: string | null;
  downloadable: boolean;
  system_install_hint: string;
}

/** Where `cli.rs` found a tool: PATH, an OS install folder, or the download cache. */
export type CliToolSource = "path" | "install_dir" | "cached";

/** Mirrors `cli.rs::CachedTool`. */
export interface CachedToolDto {
  kind: string;
  major_version: number;
  binaries: string[];
  path: string;
  size_bytes: number;
}

/** Shape returned by `cli_check_tool` (built via `serde_json::json!`, camelCase). */
export interface CheckToolResult {
  available: boolean;
  path: string | null;
  needsDownload: boolean;
  downloadUrl: string | null;
  downloadFilename: string | null;
  cachedVersion: number | null;
  installHint?: string | null;
}

/** Shape returned by `cli_check_system_tool` (camelCase via `json!`). */
export interface CheckSystemToolResult {
  available: boolean;
  path: string | null;
}

/** Result of `cli_execute_query`. */
export interface CliQueryResult {
  columns: string[];
  /** Cell values; `null` is SQL NULL (distinct from an empty string). */
  rows: (string | null)[][];
  /** Raw stdout lines: command tags, meta-command and expanded (`\x`) output. */
  stdout: string[];
  /** Server NOTICE/WARNING lines from a successful run. */
  notices: string[];
  rowsAffected: number;
  executionTimeMs: number;
  error: string | null;
}

/** Mirrors `sysinfo.rs::SystemInfo`. */
export interface SystemInfoDto {
  os_name: string;
  os_version: string;
  kernel_version: string;
  hostname: string;
  cpu_model: string;
  cpu_count: number;
  memory_total_kb: number;
  memory_used_kb: number;
  memory_free_kb: number;
  uptime_seconds: number;
  app_version: string;
}

/** Mirrors `ai.rs::AiModel`. */
export interface AiModelDto {
  id: string;
  label: string;
}

/** Mirrors `storage.rs::MasterKeyStorageStatus`. */
export interface MasterKeyStorageStatusDto {
  status: "keyring" | "file_fallback" | "unavailable";
}

/**
 * Mirror of `storage.rs::SessionTabDto` (serde `rename_all = "camelCase"`).
 * Fields use camelCase to match the Rust-side serialization.
 */
export interface SessionTabDto {
  id: string;
  name: string;
  query: string;
  originalQuery?: string;
  savedQueryName?: string;
  targetConnectionId?: string;
  targetConnectionName?: string;
  targetDatabase?: string;
  usePsql?: boolean;
}

export interface SessionsDataDto {
  tabs: SessionTabDto[];
  activeTabId: string | null;
  /** Previously-active connection for startup auto-reconnect (absent in old files). */
  activeConnectionId?: string | null;
  /** Previously-selected database on that connection. */
  activeDatabase?: string | null;
  version: number;
}

// ─── Command map ─────────────────────────────────────────────────────────────

/**
 * Single source of truth for the IPC contract.
 *
 * Args of type `void` mean the command takes no arguments — call
 * `invokeCmd("name")` without a second arg.
 */
export interface IpcCommands {
  // storage — connections
  save_connections: {
    args: { connections: StoredConnectionDto[]; vaultPassword: string | null };
    result: void;
  };
  load_connections: {
    args: { vaultPassword: string | null };
    result: StoredConnectionDto[];
  };
  export_connections: {
    args: { path: string; includePasswords: boolean; vaultPassword: string | null };
    result: void;
  };
  import_connections: {
    args: { path: string; vaultPassword: string | null };
    result: number;
  };
  import_connections_advanced: {
    args: {
      connections: StoredConnectionDto[];
      vaultCredentials: VaultCredentialDto[] | null;
      mode: string;
      vaultPassword: string | null;
    };
    result: ImportAdvancedResultDto;
  };

  // storage — settings / keymaps / templates (arbitrary user JSON)
  save_settings: { args: { settings: unknown }; result: void };
  load_settings: { args: void; result: unknown };
  save_keymaps: { args: { keymaps: unknown }; result: void };
  load_keymaps: { args: void; result: unknown };
  save_templates: { args: { templates: unknown }; result: void };
  load_templates: { args: void; result: unknown };

  // storage — history
  save_query_history: { args: { history: QueryHistoryItemDto[] }; result: void };
  load_query_history: { args: void; result: QueryHistoryItemDto[] };
  save_saved_queries: { args: { queries: SavedQueryItemDto[] }; result: void };
  load_saved_queries: { args: void; result: SavedQueryItemDto[] };
  save_local_history: { args: { entries: LocalHistoryEntryDto[] }; result: void };
  load_local_history: { args: void; result: LocalHistoryEntryDto[] };
  clear_local_history: { args: void; result: void };

  // storage — vault
  save_vault_credentials: {
    args: { credentials: VaultCredentialDto[]; vaultPassword: string | null };
    result: void;
  };
  load_vault_credentials: {
    args: { vaultPassword: string | null };
    result: VaultCredentialDto[];
  };
  get_app_data_path: { args: void; result: string };
  get_master_key_storage_status: { args: void; result: MasterKeyStorageStatusDto };

  // storage — folders (connection grouping, #104)
  save_folders: { args: { folders: FolderDto[] }; result: void };
  load_folders: { args: void; result: FolderDto[] };

  // storage — sessions (open query tab persistence)
  save_sessions: {
    args: { tabs: SessionTabDto[]; activeTabId: string | null; activeConnectionId: string | null; activeDatabase: string | null };
    result: void;
  };
  load_sessions: { args: void; result: SessionsDataDto };

  // ssh
  create_ssh_tunnel: {
    args: {
      connectionId: string;
      sshHost: string;
      sshPort: number;
      sshUsername: string;
      sshPassword: string | null;
      sshKeyPath: string | null;
      sshKeyPassphrase: string | null;
      remoteHost: string;
      remotePort: number;
    };
    result: TunnelInfoDto;
  };
  close_ssh_tunnel: { args: { connectionId: string }; result: boolean };
  get_tunnel_status: { args: { connectionId: string }; result: TunnelInfoDto | null };
  close_all_tunnels: { args: void; result: void };
  test_ssh_connection: {
    args: {
      sshHost: string;
      sshPort: number;
      sshUsername: string;
      sshPassword: string | null;
      sshKeyPath: string | null;
      sshKeyPassphrase: string | null;
      /** Database host/port as the SSH server sees them; forwarding is tested when both are set. */
      remoteHost: string | null;
      remotePort: number | null;
    };
    /** Step-by-step report; a failed step is reported, not thrown. */
    result: {
      success: boolean;
      checks: { name: string; status: "ok" | "warn" | "fail" | "skipped"; detail: string }[];
      hostKeyFingerprint: string | null;
    };
  };

  // cli
  cli_check_tools: { args: void; result: CliToolInfoDto[] };
  cli_list_cached: { args: void; result: CachedToolDto[] };
  cli_remove_cached: {
    args: { toolKind: string; majorVersion: number };
    result: void;
  };
  cli_check_tool: {
    args: { toolKind: string; majorVersion: number };
    result: CheckToolResult;
  };
  cli_check_system_tool: {
    args: { toolKind: string };
    result: CheckSystemToolResult;
  };
  cli_ensure: {
    args: { toolKind: string; majorVersion: number | null };
    result: string;
  };
  cli_get_version: {
    args: { toolKind: string; majorVersion: number | null };
    result: string;
  };
  cli_download_version: {
    args: { toolKind: string; majorVersion: number };
    result: string;
  };
  cli_detect_pg_version: {
    args: {
      host: string;
      port: number;
      database: string;
      username: string;
      password: string;
    };
    result: number;
  };
  cli_execute_query: {
    args: {
      toolKind: string;
      query: string;
      host: string;
      port: number;
      database: string;
      username: string;
      password: string;
      majorVersion: number;
      expandedDisplay: boolean;
    };
    result: CliQueryResult;
  };
  cli_test_connection: {
    args: {
      toolKind: string;
      host: string;
      port: number;
      database: string;
      username: string;
      password: string;
      majorVersion: number;
    };
    result: string;
  };
  cli_list_databases: {
    args: {
      toolKind: string;
      host: string;
      port: number;
      database: string;
      username: string;
      password: string;
      majorVersion: number;
    };
    result: string[];
  };

  // export
  export_xlsx: {
    args: { path: string; sheetName: string | null; columns: string[]; rows: unknown[][] };
    result: number;
  };

  // sysinfo + build info (updater itself now goes through tauri-plugin-updater)
  get_build_info: { args: void; result: string };
  get_system_info: { args: void; result: SystemInfoDto };

  // updater — channel-aware check. The download/install side stays on the
  // plugin's own commands (plugin:updater|download / plugin:updater|install)
  // via the JS-side Update handle constructed from this result.
  check_for_update_on_channel: {
    args: { channel: "stable" | "beta" };
    result: UpdateMetadataDto | null;
  };

  // ai — provider HTTP runs in Rust (the webview CSP blocks provider hosts)
  ai_list_models: {
    args: { provider: string; endpoint: string | null; apiKey: string | null };
    result: AiModelDto[];
  };
  ai_complete: {
    args: {
      provider: string;
      endpoint: string | null;
      apiKey: string | null;
      model: string;
      systemPrompt: string;
      userPrompt: string;
    };
    result: string;
  };
}

/** Wire shape of `check_for_update_on_channel`. Mirrors the plugin's
 *  crate-private `Metadata` struct, so it can be passed directly to
 *  `new Update(...)` from `@tauri-apps/plugin-updater`. */
export interface UpdateMetadataDto {
  rid: number;
  currentVersion: string;
  version: string;
  date: string | null;
  body: string | null;
  rawJson: unknown;
}

export type IpcCommandName = keyof IpcCommands;

// ─── Typed `invoke` ──────────────────────────────────────────────────────────

type ArgsOf<K extends IpcCommandName> = IpcCommands[K]["args"];
type ResultOf<K extends IpcCommandName> = IpcCommands[K]["result"];

/**
 * Typed Tauri `invoke`. Args are checked against the `IpcCommands` map and
 * the return type is inferred from it.
 *
 *   const conns = await invokeCmd("load_connections", { vaultPassword: null });
 *   //    ^? StoredConnectionDto[]
 *
 * If you need to invoke a command not yet in `IpcCommands`, add it there
 * rather than reaching for the untyped `invoke()` from `@tauri-apps/api/core`.
 */
export function invokeCmd<K extends IpcCommandName>(
  cmd: K,
  ...args: ArgsOf<K> extends void ? [] : [ArgsOf<K>]
): Promise<ResultOf<K>> {
  return tauriInvoke<ResultOf<K>>(cmd, args[0] as Record<string, unknown> | undefined);
}
