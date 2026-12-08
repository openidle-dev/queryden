use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::process::Command;
use sha2::{Sha256, Digest};
use argon2::{
    password_hash::{PasswordHasher, SaltString},
    Algorithm, Argon2, Params, Version,
};
use keyring::Entry;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tracing::warn;

static FAILED_ATTEMPTS: AtomicU32 = AtomicU32::new(0);
static LOCKOUT_UNTIL: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize, Deserialize)]
struct LockoutState {
    failed_attempts: u32,
    lockout_until: u64,
}

/// Replace `path` atomically: write a sibling temp file (created 0600 on
/// Unix, so secrets are never briefly world-readable), fsync it, then rename
/// it over the target. A crash or power loss mid-write leaves either the old
/// file or the new one — never a truncated, undecryptable file. One lock
/// serializes all writers, since commands no longer run on the main thread.
fn write_atomic(path: &Path, contents: impl AsRef<[u8]>) -> std::io::Result<()> {
    use std::io::Write;
    static WRITE_LOCK: Mutex<()> = Mutex::new(());
    let _guard = WRITE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());

    let mut tmp_name = path.file_name().unwrap_or_default().to_os_string();
    tmp_name.push(".tmp");
    let tmp = path.with_file_name(tmp_name);

    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp)?;
    file.write_all(contents.as_ref())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, path)
}

fn set_restricted_permissions(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) = fs::set_permissions(path, fs::Permissions::from_mode(0o600)) {
            warn!("Failed to set 0o600 permissions on {:?}: {}", path, e);
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}

fn load_lockout_state(app_dir: &Path) {
    let path = app_dir.join(".vault_lockout");
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(state) = serde_json::from_str::<LockoutState>(&content) {
            FAILED_ATTEMPTS.store(state.failed_attempts, Ordering::SeqCst);
            LOCKOUT_UNTIL.store(state.lockout_until, Ordering::SeqCst);
        }
    }
}

fn save_lockout_state(app_dir: &Path) {
    let state = LockoutState {
        failed_attempts: FAILED_ATTEMPTS.load(Ordering::SeqCst),
        lockout_until: LOCKOUT_UNTIL.load(Ordering::SeqCst),
    };
    let path = app_dir.join(".vault_lockout");
    if let Ok(json) = serde_json::to_string(&state) {
        let _ = write_atomic(&path, &json);
        set_restricted_permissions(&path);
    }
}

static VAULT_SALT: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn get_vault_salt() -> &'static Mutex<Option<String>> {
    VAULT_SALT.get_or_init(|| Mutex::new(None))
}

// Sentinel returned when platform-specific machine-ID detection fails entirely.
// Kept as a literal because legacy decrypt paths (pre-1.0) used this value as
// part of the key seed — removing it would brick those users' data.
const FALLBACK_MACHINE_ID: &str = "default-machine-id";

// Process-wide cache for the platform machine ID. Detection on Windows shells
// out to PowerShell + WMI which can take seconds (and on slow / EDR-scanned
// machines, tens of seconds). Startup fires ~6 storage loads in parallel and
// each one historically re-ran detection 1–2 times, stacking PowerShell spawns
// until the WebView hung with "Not Responding". Cache the first successful
// result so the cost is paid once per process.
static MACHINE_ID_CACHE: OnceLock<String> = OnceLock::new();

// Lock guarding machine ID initialization to prevent concurrent cache-miss
// races (issue: concurrent threads could all miss the cache, run detection,
// and then race to persist different values to the keyring).
static MACHINE_ID_INIT_LOCK: Mutex<()> = Mutex::new(());

// Process-wide cache for the *derived* 32-byte encryption key.
//
// `get_encryption_key()` runs Argon2id on every call. With OWASP defaults
// (m=19 MiB, t=2, p=1) one derivation is ~100–250 ms on Windows. Startup fires
// 8 parallel `load_*` IPC calls — and `load_connections` adds one more per
// encrypted field per connection — so we historically paid 2–4 s of CPU work
// before any decrypt even began. Every one of those derivations produces the
// same 32 bytes for the same `(use_machine_id, vault_password)` tuple, so the
// fix is to memoize.
//
// `DERIVED_KEY_NO_VAULT_MACHINE` covers the only path the frontend hits at
// startup (no vault password, machine-locked). `DERIVED_KEY_NO_VAULT_LEGACY`
// covers the legacy non-machine-locked decrypt path. Vault-password keys are
// kept in a separate map keyed by a hash of the password bytes so a user with
// multiple vault profiles in one session doesn't have to repay Argon2 each
// time they switch.
type VaultKeyCache = Mutex<HashMap<(bool, [u8; 32]), [u8; 32]>>;

static DERIVED_KEY_NO_VAULT_MACHINE: OnceLock<[u8; 32]> = OnceLock::new();
static DERIVED_KEY_NO_VAULT_LEGACY: OnceLock<[u8; 32]> = OnceLock::new();
static DERIVED_KEY_VAULT_CACHE: OnceLock<VaultKeyCache> = OnceLock::new();

/// Clear the vault-password key cache. Call when the user changes their vault
/// password so the old derived key can't be replayed against new ciphertext.
/// The non-vault cache stays intact — its inputs (machine ID, master key,
/// salt) didn't change.
#[allow(dead_code)] // Reserved for the future change-vault-password command.
pub fn invalidate_vault_key_cache() {
    if let Some(cache) = DERIVED_KEY_VAULT_CACHE.get() {
        if let Ok(mut map) = cache.lock() {
            map.clear();
        }
    }
}

fn vault_password_fingerprint(pwd: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(b"queryden-vault-pwd-fp-v1");
    hasher.update(pwd.as_bytes());
    hasher.finalize().into()
}

// Returns the platform machine ID, or `FALLBACK_MACHINE_ID` if detection fails.
// Use `try_get_machine_id()` for new encryption — it errors instead of weakening
// the key with a globally-known sentinel.
fn get_machine_id() -> String {
    // Fast path: if cache is already populated, return immediately.
    if let Some(cached) = MACHINE_ID_CACHE.get() {
        return cached.clone();
    }

    // Acquire the init lock to serialize cache-miss initialization (double-
    // checked locking pattern). Only one thread will perform detection and
    // persist to the keyring; others will wait and then recheck the cache.
    let _guard = MACHINE_ID_INIT_LOCK.lock().unwrap();

    // Recheck the cache after acquiring the lock — a concurrent thread may
    // have already populated it while we were waiting.
    if let Some(cached) = MACHINE_ID_CACHE.get() {
        return cached.clone();
    }

    // Windows machine-id detection shells out to PowerShell/WMI, which can be
    // slow or transiently unavailable (AV/EDR hooks, WMI service not yet up
    // on a fresh boot). A different result across app launches silently
    // rotates the encryption key, so once we detect a real ID we persist it
    // in the OS keyring and prefer that value over live re-detection.
    if let Ok(entry) = Entry::new("queryden", "machine_id_cache") {
        if let Ok(id) = entry.get_password() {
            if !id.is_empty() {
                let _ = MACHINE_ID_CACHE.set(id.clone());
                return id;
            }
        }
    }

    let id = detect_machine_id();

    // Only memoize real IDs. A transient detection failure (e.g. PowerShell
    // missing from PATH momentarily) must not lock the process into the
    // fallback sentinel — that would silently weaken every subsequent key.
    if id != FALLBACK_MACHINE_ID {
        // The lock is still held, so only the winning thread persists to both
        // the cache and the keyring. Concurrent losers get nothing — they'll
        // read the winner's cached value on their cache recheck above.
        let _ = MACHINE_ID_CACHE.set(id.clone());
        if let Ok(entry) = Entry::new("queryden", "machine_id_cache") {
            if let Err(e) = entry.set_password(&id) {
                warn!("Failed to persist machine ID to OS keyring: {e}");
            }
        }
    }

    id
}

fn detect_machine_id() -> String {
    #[cfg(target_os = "linux")]
    {
        // An existing-but-empty /etc/machine-id (cloned VMs, minimal images)
        // must fall through to the D-Bus copy rather than yield "".
        for path in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
            if let Ok(id) = fs::read_to_string(path) {
                let id = id.trim();
                if !id.is_empty() {
                    return id.to_string();
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        // -NoProfile: text printed by a user's PowerShell profile must never
        // become part of the machine ID (a changed profile would change the
        // fingerprint and lock the encrypted files). Only the UUID-shaped
        // token of the output is used.
        if let Ok(output) = Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance -Class Win32_ComputerSystemProduct).UUID"])
            .output() {
            let text = String::from_utf8_lossy(&output.stdout);
            if let Some(uuid) = text.split_whitespace().find(|t| t.len() == 36 && t.chars().filter(|c| *c == '-').count() == 4) {
                return uuid.to_string();
            }
            let s = text.trim().to_string();
            if !s.is_empty() { return s; }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(output) = Command::new("ioreg")
            .args(&["-rd1", "-c", "IOPlatformExpertDevice"])
            .output() {
            let s = String::from_utf8_lossy(&output.stdout);
            if let Some(line) = s.lines().find(|l| l.contains("IOPlatformUUID")) {
                if let Some(uuid) = line.split('"').nth(3) {
                    return uuid.to_string();
                }
            }
        }
    }

    FALLBACK_MACHINE_ID.to_string()
}

// Strict variant — errors if no platform path produced a real machine ID.
// New encryption must use this so a key derived from a known constant is never
// silently produced.
fn try_get_machine_id() -> Result<String, String> {
    let id = get_machine_id();
    if id == FALLBACK_MACHINE_ID || id.is_empty() {
        Err("Failed to detect machine ID; encryption requires a real hardware identifier".into())
    } else {
        Ok(id)
    }
}

fn get_machine_fingerprint() -> String {
    let id = get_machine_id();
    let mut hasher = Sha256::new();
    hasher.update(id.as_bytes());
    hasher.update(b"queryden-machine-lock-v1");
    hex::encode(hasher.finalize())
}

fn get_master_app_key(app_dir: &Path) -> Result<String, String> {
    if let Ok(entry) = Entry::new("queryden", "master_app_key") {
        if let Ok(key) = entry.get_password() {
            return Ok(key);
        }
    }

    let mk_path = app_dir.join(".master_key");
    if mk_path.exists() {
        if let Ok(key) = fs::read_to_string(&mk_path) {
            return Ok(key);
        }
    }

    let mut key_bytes = [0u8; 32];
    rand::thread_rng().fill(&mut key_bytes);
    let new_key = hex::encode(key_bytes);

    // At least one persistence path MUST succeed, otherwise the next run will
    // generate a different key and the user's data becomes unrecoverable.
    let mut persisted = false;
    if let Ok(entry) = Entry::new("queryden", "master_app_key") {
        if entry.set_password(&new_key).is_ok() {
            persisted = true;
        } else {
            warn!("Failed to persist master key to OS keyring");
        }
    }
    if let Err(e) = write_atomic(&mk_path, &new_key) {
        warn!("Failed to persist master key to {mk_path:?}: {e}");
    } else {
        persisted = true;
        set_restricted_permissions(&mk_path);
    }

    if !persisted {
        return Err("Cannot persist master encryption key: OS keyring and app data directory are both unavailable".into());
    }
    Ok(new_key)
}

fn get_encryption_key(vault_password: Option<&str>, use_machine_id: bool, app_dir: &Path) -> Result<[u8; 32], String> {
    // Fast path: serve from the derived-key cache. See the static declarations
    // at the top of the file for why this matters (~2 s startup win).
    match vault_password {
        None if use_machine_id => {
            if let Some(cached) = DERIVED_KEY_NO_VAULT_MACHINE.get() {
                return Ok(*cached);
            }
        }
        None => {
            if let Some(cached) = DERIVED_KEY_NO_VAULT_LEGACY.get() {
                return Ok(*cached);
            }
        }
        Some(pwd) => {
            let cache = DERIVED_KEY_VAULT_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
            let cache_key = (use_machine_id, vault_password_fingerprint(pwd));
            if let Ok(map) = cache.lock() {
                if let Some(cached) = map.get(&cache_key) {
                    return Ok(*cached);
                }
            }
        }
    }

    let key = derive_encryption_key_uncached(vault_password, use_machine_id, app_dir)?;

    // Populate the cache for future callers.
    match vault_password {
        None if use_machine_id => {
            let _ = DERIVED_KEY_NO_VAULT_MACHINE.set(key);
        }
        None => {
            let _ = DERIVED_KEY_NO_VAULT_LEGACY.set(key);
        }
        Some(pwd) => {
            let cache = DERIVED_KEY_VAULT_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
            let cache_key = (use_machine_id, vault_password_fingerprint(pwd));
            if let Ok(mut map) = cache.lock() {
                map.insert(cache_key, key);
            }
        }
    }

    Ok(key)
}

fn derive_encryption_key_uncached(
    vault_password: Option<&str>,
    use_machine_id: bool,
    app_dir: &Path,
) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];

    let machine_id = if use_machine_id {
        try_get_machine_id()?
    } else {
        "universal-legacy-id".to_string()
    };

    let master_key = get_master_app_key(app_dir)?;

    let vault_salt_str = if vault_password.is_some() {
        get_vault_salt().lock().ok().and_then(|s| s.clone())
    } else {
        None
    };

    let (salt_text, argon_salt_b64) = if let Some(ref per_vault_salt) = vault_salt_str {
        let hex_bytes = hex::decode(per_vault_salt).unwrap_or_default();
        (per_vault_salt.clone(), BASE64.encode(&hex_bytes))
    } else {
        ("queryden-production-salt-2024-v2".to_string(), "cXVlcnlkZW5fc2FsdF8wMQ".to_string())
    };

    let seed = if let Some(pwd) = vault_password {
        format!("{}:{}:{}:{}", pwd, machine_id, master_key, salt_text)
    } else {
        format!("{}:{}:{}", machine_id, master_key, salt_text)
    };

    let params = Params::new(19456, 2, 1, None)
        .map_err(|e| format!("Invalid Argon2 params: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);

    let salt = SaltString::from_b64(&argon_salt_b64)
        .map_err(|e| format!("Invalid salt encoding: {e}"))?;

    let hash = argon2
        .hash_password(seed.as_bytes(), &salt)
        .map_err(|e| format!("Argon2 key derivation failed: {e}"))?;
    let output = hash.hash.ok_or("Argon2 produced no hash output")?;
    key.copy_from_slice(&output.as_bytes()[..32]);

    Ok(key)
}

fn get_app_data_dir(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn ensure_app_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = get_app_data_dir(app);
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(dir)
}

fn encrypt(data: &str, vault_password: Option<&str>, app_dir: &Path) -> Result<String, String> {
    // New data always uses machine-locked encryption.
    let key = get_encryption_key(vault_password, true, app_dir)?;
    let cipher = Aes256Gcm::new(&key.into());
    let nonce_bytes: [u8; 12] = rand::thread_rng().gen();
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, data.as_bytes())
        .map_err(|e| format!("AES-256-GCM encryption failed: {e}"))?;
    let mut combined = nonce_bytes.to_vec();
    combined.extend(ciphertext);
    Ok(BASE64.encode(combined))
}

fn decrypt(encoded: &str, vault_password: Option<&str>, app_dir: &Path) -> String {
    let combined = match BASE64.decode(encoded) {
        Ok(c) => c,
        Err(_) => return encoded.to_string(),
    };
    if combined.len() < 12 {
        return encoded.to_string();
    }
    let (nonce_bytes, ciphertext) = combined.split_at(12);
    let nonce = Nonce::from_slice(nonce_bytes);

    // ===== PRIMARY: Try the SAME key as encrypt() uses (Argon2id + master_key + salt-v2) =====
    // If modern key derivation fails (e.g. machine ID unavailable) we still try
    // legacy paths below — they may succeed on older data.
    if let Ok(modern_key) = get_encryption_key(vault_password, true, app_dir) {
        let cipher = Aes256Gcm::new(&modern_key.into());
        if let Ok(plain) = cipher.decrypt(nonce, ciphertext) {
            if let Ok(s) = String::from_utf8(plain) {
                return s;
            }
        }
    }

    // ===== LEGACY FALLBACKS: For data encrypted with older key derivation methods =====

    // 1. Try XOR-based Machine-Locked Key (salt-v1)
    if let Ok(plain) = cipher_decrypt(encoded, vault_password, &get_machine_id(), "queryden-production-salt-2024-v1", nonce_bytes, ciphertext) {
        return plain;
    }

    // 2. Try XOR-based Generic Machine-Locked Key (Fallback ID, salt-v1)
    if let Ok(plain) = cipher_decrypt(encoded, vault_password, "default-machine-id", "queryden-production-salt-2024-v1", nonce_bytes, ciphertext) {
        return plain;
    }

    // 3. Try Universal/Legacy Key (Prior to hardware locking)
    if let Ok(plain) = cipher_decrypt(encoded, vault_password, "universal-legacy-id", "queryden-production-salt-2024-v1", nonce_bytes, ciphertext) {
        return plain;
    }

    // 4. Try Direct Salt Key (No Machine ID at all)
    if let Ok(plain) = cipher_decrypt_no_id(encoded, vault_password, "queryden-production-salt-2024-v1", nonce_bytes, ciphertext) {
        return plain;
    }

    // 5. Try Early Development Salts
    if let Ok(plain) = cipher_decrypt(encoded, vault_password, "universal-legacy-id", "queryden-production-salt-2024", nonce_bytes, ciphertext) {
        return plain;
    }
    if let Ok(plain) = cipher_decrypt(encoded, vault_password, &get_machine_id(), "queryden-production-salt-2024", nonce_bytes, ciphertext) {
        return plain;
    }
    if let Ok(plain) = cipher_decrypt_no_id(encoded, vault_password, "queryden-production-salt-2024", nonce_bytes, ciphertext) {
        return plain;
    }

    encoded.to_string()
}

fn cipher_decrypt_no_id(_encoded: &str, vault_password: Option<&str>, salt: &str, nonce_bytes: &[u8], ciphertext: &[u8]) -> Result<String, ()> {
    let mut key = [0u8; 32];
    let seed = if let Some(pwd) = vault_password {
        format!("{}:{}", pwd, salt)
    } else {
        salt.to_string()
    };
    let seed_bytes = seed.as_bytes();
    for i in 0..32 {
        key[i] = seed_bytes[i % seed_bytes.len()] ^ (i as u8);
    }
    let cipher = Aes256Gcm::new(&key.into());
    let nonce = Nonce::from_slice(nonce_bytes);
    match cipher.decrypt(nonce, ciphertext) {
        Ok(plain) => String::from_utf8(plain).map_err(|_| ()),
        Err(_) => Err(()),
    }
}

fn cipher_decrypt(_encoded: &str, vault_password: Option<&str>, machine_id: &str, salt: &str, nonce_bytes: &[u8], ciphertext: &[u8]) -> Result<String, ()> {
    let mut key = [0u8; 32];
    
    let seed = if let Some(pwd) = vault_password {
        format!("{}:{}:{}", pwd, machine_id, salt)
    } else {
        format!("{}:{}", machine_id, salt)
    };
    
    let seed_bytes = seed.as_bytes();
    for i in 0..32 {
        key[i] = seed_bytes[i % seed_bytes.len()] ^ (i as u8);
    }

    let cipher = Aes256Gcm::new(&key.into());
    let nonce = Nonce::from_slice(nonce_bytes);
    match cipher.decrypt(nonce, ciphertext) {
        Ok(plain) => String::from_utf8(plain).map_err(|_| ()),
        Err(_) => Err(()),
    }
}


#[derive(Serialize, Deserialize, Clone)]
pub struct StoredConnection {
    pub id: String,
    pub name: String,
    pub db_type: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: String,
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    pub filepath: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_vault: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vault_credential_id: Option<String>,
    // SSH/Tunneling fields
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_password: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_key_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_key_passphrase: Option<String>,
    /// ID of the containing folder. `None` means the connection lives at
    /// the root of the explorer. Missing in old connections.json files —
    /// serde defaults `Option<String>` to `None` on deserialize, so older
    /// files load cleanly.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
}

impl StoredConnection {
    pub fn to_stored(&self, encrypt_passwords: bool) -> Self {
        let password = if encrypt_passwords {
            self.password.clone()
        } else {
            None
        };
        let (ssh_enabled, ssh_host, ssh_port, ssh_username, ssh_password, ssh_key_path, ssh_key_passphrase) =
            if encrypt_passwords {
                (
                    self.ssh_enabled,
                    self.ssh_host.clone(),
                    self.ssh_port,
                    self.ssh_username.clone(),
                    self.ssh_password.clone(),
                    self.ssh_key_path.clone(),
                    self.ssh_key_passphrase.clone(),
                )
            } else {
                // Keep non-secret SSH metadata so re-import can recreate tunnels.
                // Only drop the secrets.
                (
                    self.ssh_enabled,
                    self.ssh_host.clone(),
                    self.ssh_port,
                    self.ssh_username.clone(),
                    None, // ssh_password
                    self.ssh_key_path.clone(),
                    None, // ssh_key_passphrase
                )
            };
        Self {
            id: self.id.clone(),
            name: self.name.clone(),
            db_type: self.db_type.clone(),
            host: self.host.clone(),
            port: self.port,
            database: self.database.clone(),
            username: self.username.clone(),
            password,
            filepath: self.filepath.clone(),
            color: self.color.clone(),
            is_vault: self.is_vault,
            vault_credential_id: self.vault_credential_id.clone(),
            ssh_enabled,
            ssh_host,
            ssh_port,
            ssh_username,
            ssh_password,
            ssh_key_path,
            ssh_key_passphrase,
            folder_id: self.folder_id.clone(),
        }
    }
}

// ── Folder hierarchy ────────────────────────────────────────────────────
//
// Folders are user-defined groupings of connections in the Database
// Explorer (issue #104). Each folder has a stable id, a display name,
// an optional `parent_id` (None = root level), and an `order` for sibling
// sorting. Folders are encrypted + machine-bound like query history — the
// names can leak environment hints ("Production / EU") so we don't store
// them in plaintext.

#[derive(Serialize, Deserialize, Clone)]
pub struct Folder {
    pub id: String,
    pub name: String,
    /// None for root-level folders. The frontend enforces no-cycle
    /// invariants; we just store what we're told.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    /// Sort key among siblings of the same parent. The frontend assigns
    /// these; ties broken by id for determinism.
    pub order: i32,
    /// Explorer colour; connections in the folder without their own colour
    /// inherit it. Absent in files written before folder colours existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct FoldersData {
    pub folders: Vec<Folder>,
    pub version: u32,
    pub machine_fingerprint: String,
}

#[tauri::command(async)]
pub fn save_folders(app: tauri::AppHandle, folders: Vec<Folder>) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let data = FoldersData {
        folders,
        version: 1,
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let encrypted = encrypt(&json, None, &dir)?;
    let path = dir.join("folders.json");
    write_atomic(&path, encrypted).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_folders(app: tauri::AppHandle) -> Result<Vec<Folder>, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("folders.json");
    if !path.exists() {
        // First-run / never-saved → genuine empty state.
        return Ok(vec![]);
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let json = decrypt(&content, None, &dir);
    match serde_json::from_str::<FoldersData>(&json) {
        Ok(data) => {
            // Cross-machine: treat as empty intentionally. The user's
            // folder tree from machine A simply doesn't belong here, and
            // we deliberately ignore it the way query-history does.
            // Frontend treats this as "no folders" — safe because the
            // file was never encrypted for this machine's key and any
            // save will overwrite with this machine's content.
            if data.machine_fingerprint != get_machine_fingerprint() {
                return Ok(vec![]);
            }
            Ok(data.folders)
        }
        // Parse failure on a file that EXISTS and decrypted-on-this-machine
        // is a real error — return Err so the frontend can refuse to save
        // (and thereby refuse to overwrite the existing on-disk file with
        // an empty list). Query history takes the opposite stance because
        // history is high-volume / low-value; folders are user-curated
        // and clobbering them would be a serious incident.
        Err(e) => Err(format!("Failed to parse folders.json: {e}")),
    }
}

#[tauri::command(async)]
pub fn save_connections(app: tauri::AppHandle, connections: Vec<StoredConnection>, vault_password: Option<String>) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let encrypted: Vec<StoredConnection> = connections
        .into_iter()
        .map(|c| {
            let use_vault = c.is_vault.unwrap_or(false);
            let pwd = if use_vault { vault_password.as_deref() } else { None };
            let password = c.password.map(|p| encrypt(&p, pwd, &dir)).transpose()?;
            let ssh_password = c.ssh_password.map(|p| encrypt(&p, pwd, &dir)).transpose()?;
            let ssh_key_passphrase = c.ssh_key_passphrase.map(|p| encrypt(&p, pwd, &dir)).transpose()?;
            Ok(StoredConnection {
                password,
                ssh_password,
                ssh_key_passphrase,
                ..c
            })
        })
        .collect::<Result<_, String>>()?;
    let data = ConnectionData {
        connections: encrypted,
        version: 1,
        vault_credentials: None,
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let path = dir.join("connections.json");
    write_atomic(&path, json).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_connections(app: tauri::AppHandle, vault_password: Option<String>) -> Result<Vec<StoredConnection>, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("connections.json");
    if !path.exists() {
        return Ok(vec![]);
    }
    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let data: ConnectionData = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    
    // Safety check: Machine Lock
    if data.machine_fingerprint != get_machine_fingerprint() {
        return Err("Machine Lock Error: This connections file belongs to another computer and cannot be loaded for security.".to_string());
    }

    let decrypted: Vec<StoredConnection> = data
        .connections
        .into_iter()
        .map(|mut c| {
            let use_vault = c.is_vault.unwrap_or(false);
            let pwd = if use_vault { vault_password.as_deref() } else { None };
            if let Some(enc_pw) = c.password.take() {
                c.password = Some(decrypt(&enc_pw, pwd, &dir));
            }
            if let Some(enc_ssh_pw) = c.ssh_password.take() {
                c.ssh_password = Some(decrypt(&enc_ssh_pw, pwd, &dir));
            }
            if let Some(enc_ssh_pp) = c.ssh_key_passphrase.take() {
                c.ssh_key_passphrase = Some(decrypt(&enc_ssh_pp, pwd, &dir));
            }
            c
        })
        .collect();
    Ok(decrypted)
}

#[derive(Serialize, Deserialize)]
pub struct ConnectionData {
    pub connections: Vec<StoredConnection>,
    pub version: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vault_credentials: Option<Vec<VaultCredential>>,
    pub machine_fingerprint: String,
}

#[tauri::command(async)]
pub fn export_connections(
    app: tauri::AppHandle,
    path: String,
    include_passwords: bool,
    vault_password: Option<String>,
) -> Result<(), String> {
    let connections = load_connections(app.clone(), vault_password.clone())?;
    let vault_creds = load_vault_credentials(app, vault_password)?;
    
    // Determine which vault credentials are actually used by the connections being exported
    let used_vault_ids: std::collections::HashSet<_> = connections.iter()
        .filter_map(|c| c.vault_credential_id.as_ref())
        .collect();
        
    let exported_vault_creds: Vec<VaultCredential> = vault_creds.into_iter()
        .filter(|vc| used_vault_ids.contains(&vc.id))
        .map(|mut vc| {
            if !include_passwords {
                vc.password = None;
            }
            vc
        })
        .collect();

    let to_export: Vec<StoredConnection> = connections
        .into_iter()
        .map(|c| c.to_stored(include_passwords))
        .collect();
        
    let data = ConnectionData {
        connections: to_export,
        version: 2,
        vault_credentials: Some(exported_vault_creds),
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    write_atomic(Path::new(&path), json).map_err(|e| e.to_string())?;
    set_restricted_permissions(path.as_ref());
    Ok(())
}

#[tauri::command(async)]
pub fn import_connections(app: tauri::AppHandle, path: String, vault_password: Option<String>) -> Result<usize, String> {
    let existing = load_connections(app.clone(), vault_password.clone())?;
    let data: ConnectionData = serde_json::from_str(
      &fs::read_to_string(&path).map_err(|e| e.to_string())?
    ).map_err(|e| e.to_string())?;

    // No machine check on import files, as they are meant to be portable (passwords stripped)
    
    // Import Vault Credentials if present
    if let Some(new_vault_creds) = data.vault_credentials {
        let mut existing_vault_creds = load_vault_credentials(app.clone(), vault_password.clone())?;
        let existing_vault_ids: std::collections::HashSet<String> = existing_vault_creds.iter().map(|vc| vc.id.clone()).collect();
        
        let mut imported_count = 0;
        for vc in new_vault_creds {
            if !existing_vault_ids.contains(&vc.id) {
                existing_vault_creds.push(vc);
                imported_count += 1;
            }
        }
        if imported_count > 0 {
            save_vault_credentials(app.clone(), existing_vault_creds, vault_password.clone())?;
        }
    }

    let existing_ids: std::collections::HashSet<_> = existing.iter().map(|c| &c.id).collect();
    let new_conns: Vec<_> = data
        .connections
        .into_iter()
        .filter(|c| !existing_ids.contains(&c.id))
        .map(|mut c| {
            if c.vault_credential_id.is_none() {
                c.password = None;
            }
            c
        })
        .collect();
        
    let count = new_conns.len();
    let mut all = existing;
    all.extend(new_conns);
    save_connections(app, all, vault_password)?;
    Ok(count)
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ImportAdvancedResult {
    pub imported: usize,
    pub updated: usize,
    pub skipped: usize,
    pub connections: Vec<StoredConnection>,
    pub vault_credentials: Vec<VaultCredential>,
    pub folders: Vec<Folder>,
}

#[tauri::command(async)]
pub fn import_connections_advanced(
    app: tauri::AppHandle,
    connections: Vec<StoredConnection>,
    vault_credentials: Option<Vec<VaultCredential>>,
    mode: String,
    vault_password: Option<String>,
) -> Result<ImportAdvancedResult, String> {
    let sanitized: Vec<StoredConnection> = connections
        .into_iter()
        .map(|mut c| {
            if c.vault_credential_id.is_none() {
                c.password = None;
            }
            // Always strip SSH secrets on import for safety.
            c.ssh_password = None;
            c.ssh_key_passphrase = None;
            c
        })
        .collect();

    let dir = ensure_app_dir(&app)?;

    let (final_conns, imported, updated, skipped) = match mode.as_str() {
        "override" => {
            let count = sanitized.len();
            let encrypted: Vec<StoredConnection> = encrypt_connection_fields(sanitized.clone(), vault_password.as_deref(), &dir)?;
            write_connection_data(&dir, encrypted)?;
            save_folders_inner(&dir, vec![])?;
            (sanitized, count, 0usize, 0usize)
        }
        "upsert" => {
            let existing = load_connections(app.clone(), vault_password.clone())?;
            let (result, imported_count, updated_count) = upsert_connections(existing, &sanitized);

            let encrypted = encrypt_connection_fields(result.clone(), vault_password.as_deref(), &dir)?;
            write_connection_data(&dir, encrypted)?;
            (result, imported_count, updated_count, 0usize)
        }
        _ => {
            return Err(format!("Unknown import mode: '{}'. Expected one of: override, upsert, skip.", mode));
        }
    };

    let vault_creds = if let Some(vcs) = vault_credentials {
        let mut existing_creds = load_vault_credentials(app.clone(), vault_password.clone())?;
        let existing_ids: std::collections::HashSet<String> = existing_creds.iter().map(|vc| vc.id.clone()).collect();
        for vc in &vcs {
            if !existing_ids.contains(&vc.id) {
                existing_creds.push(vc.clone());
            }
        }
        save_vault_credentials(app.clone(), existing_creds.clone(), vault_password)?;
        existing_creds
    } else {
        load_vault_credentials(app.clone(), vault_password)?
    };

    let folders = match mode.as_str() {
        "override" => vec![],
        _ => load_folders(app)?,
    };

    Ok(ImportAdvancedResult {
        imported,
        updated,
        skipped,
        connections: final_conns,
        vault_credentials: vault_creds,
        folders,
    })
}

fn upsert_connections(existing: Vec<StoredConnection>, incoming: &[StoredConnection]) -> (Vec<StoredConnection>, usize, usize) {
    let existing_len = existing.len();
    let mut result = existing;
    let mut replaced = vec![false; existing_len];
    let mut ids: std::collections::HashSet<String> = result.iter().map(|c| c.id.clone()).collect();
    let mut imported = 0usize;
    let mut updated = 0usize;

    for new_conn in incoming {
        let match_idx = (0..existing_len).find(|&i| {
            !replaced[i]
                && result[i].host == new_conn.host
                && result[i].port == new_conn.port
                && result[i].database == new_conn.database
        });
        let mut cloned = new_conn.clone();
        if let Some(idx) = match_idx {
            cloned.id = result[idx].id.clone();
            cloned.folder_id = result[idx].folder_id.clone();
            result[idx] = cloned;
            replaced[idx] = true;
            updated += 1;
        } else {
            let base = cloned.id.clone();
            let mut suffix = 2;
            while ids.contains(&cloned.id) {
                cloned.id = format!("{base}-{suffix}");
                suffix += 1;
            }
            ids.insert(cloned.id.clone());
            result.push(cloned);
            imported += 1;
        }
    }
    (result, imported, updated)
}

fn encrypt_connection_fields(
    connections: Vec<StoredConnection>,
    vault_password: Option<&str>,
    dir: &std::path::Path,
) -> Result<Vec<StoredConnection>, String> {
    connections
        .into_iter()
        .map(|c| {
            let use_vault = c.is_vault.unwrap_or(false);
            let pwd = if use_vault { vault_password } else { None };
            let password = c.password.map(|p| encrypt(&p, pwd, dir)).transpose()?;
            let ssh_password = c.ssh_password.map(|p| encrypt(&p, pwd, dir)).transpose()?;
            let ssh_key_passphrase = c.ssh_key_passphrase.map(|p| encrypt(&p, pwd, dir)).transpose()?;
            Ok(StoredConnection {
                password,
                ssh_password,
                ssh_key_passphrase,
                ..c
            })
        })
        .collect()
}

fn write_connection_data(dir: &std::path::Path, connections: Vec<StoredConnection>) -> Result<(), String> {
    let data = ConnectionData {
        connections,
        version: 1,
        vault_credentials: None,
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let path = dir.join("connections.json");
    write_atomic(&path, json).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

fn save_folders_inner(dir: &std::path::Path, folders: Vec<Folder>) -> Result<(), String> {
    let data = FoldersData {
        folders,
        version: 1,
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let encrypted = encrypt(&json, None, dir)?;
    let path = dir.join("folders.json");
    write_atomic(&path, encrypted).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[derive(Serialize, Deserialize)]
pub struct SettingsData {
    pub settings: serde_json::Value,
    pub version: u32,
}

#[tauri::command(async)]
pub fn save_settings(app: tauri::AppHandle, settings: serde_json::Value) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let mut settings = settings;
    seal_secret_settings(&mut settings, &dir)?;
    let data = SettingsData {
        settings,
        version: 1,
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let path = dir.join("settings.json");
    write_atomic(&path, json).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_settings(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("settings.json");
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut data: SettingsData = serde_json::from_str(&json).map_err(|e| e.to_string())?;

    // Files written before secrets were sealed hold the API key in plaintext;
    // rewrite them sealed right away rather than waiting for the next save.
    let had_plaintext = SECRET_SETTING_KEYS.iter().any(|k| {
        data.settings
            .get(*k)
            .and_then(|v| v.as_str())
            .is_some_and(|v| !v.is_empty() && !v.starts_with(SEALED_PREFIX))
    });
    if had_plaintext {
        let mut sealed = data.settings.clone();
        if seal_secret_settings(&mut sealed, &dir).is_ok() {
            if let Ok(json) = serde_json::to_string_pretty(&SettingsData { settings: sealed, version: data.version }) {
                if write_atomic(&path, json).is_ok() {
                    set_restricted_permissions(&path);
                }
            }
        }
    }

    open_secret_settings(&mut data.settings, &dir);
    Ok(data.settings)
}

/// Settings fields that hold secrets. `settings.json` is otherwise plain
/// JSON; these are stored AES-256-GCM sealed with the same machine-locked key
/// as the credential vault.
const SECRET_SETTING_KEYS: &[&str] = &["aiApiKey"];
const SEALED_PREFIX: &str = "sealed:v1:";

fn seal_secret_settings(settings: &mut serde_json::Value, dir: &Path) -> Result<(), String> {
    for key in SECRET_SETTING_KEYS {
        let Some(slot) = settings.get_mut(*key) else { continue };
        let Some(plain) = slot.as_str() else { continue };
        if plain.is_empty() || plain.starts_with(SEALED_PREFIX) {
            continue;
        }
        let sealed = encrypt(plain, None, dir)?;
        *slot = serde_json::Value::String(format!("{SEALED_PREFIX}{sealed}"));
    }
    Ok(())
}

/// Reverse of `seal_secret_settings`. A value that can't be opened (file
/// copied from another machine) becomes empty so the user re-enters it,
/// rather than sending ciphertext to a provider as the key.
fn open_secret_settings(settings: &mut serde_json::Value, dir: &Path) {
    for key in SECRET_SETTING_KEYS {
        let Some(slot) = settings.get_mut(*key) else { continue };
        let Some(sealed) = slot.as_str().and_then(|v| v.strip_prefix(SEALED_PREFIX)) else { continue };
        let plain = decrypt(sealed, None, dir);
        *slot = serde_json::Value::String(if plain == sealed { String::new() } else { plain });
    }
}

#[derive(Serialize, Deserialize)]
pub struct QueryHistoryData {
    pub history: Vec<QueryHistoryItem>,
    pub version: u32,
    pub machine_fingerprint: String,
}

#[derive(Serialize, Deserialize)]
pub struct QueryHistoryItem {
    pub id: String,
    pub connection_id: String,
    pub connection_name: String,
    pub query: String,
    pub executed_at: i64,
    pub duration: Option<i64>,
    pub row_count: Option<i64>,
    pub success: bool,
}

#[tauri::command(async)]
pub fn save_query_history(app: tauri::AppHandle, history: Vec<QueryHistoryItem>) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let data = QueryHistoryData {
        history,
        version: 1,
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let encrypted = encrypt(&json, None, &dir)?;
    let path = dir.join("query-history.json");
    write_atomic(&path, encrypted).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_query_history(app: tauri::AppHandle) -> Result<Vec<QueryHistoryItem>, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("query-history.json");
    if !path.exists() {
        return Ok(vec![]);
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let json = decrypt(&content, None, &dir);
    match serde_json::from_str::<QueryHistoryData>(&json) {
        Ok(data) => {
            if data.machine_fingerprint != get_machine_fingerprint() {
                return Ok(vec![]); // Refuse to show history from another machine
            }
            Ok(data.history)
        },
        Err(_) => Ok(vec![])
    }
}

#[tauri::command(async)]
pub fn save_keymaps(app: tauri::AppHandle, keymaps: serde_json::Value) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let json = serde_json::to_string_pretty(&keymaps).map_err(|e| e.to_string())?;
    let path = dir.join("keymaps.json");
    write_atomic(&path, json).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn load_keymaps(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("keymaps.json");
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let data = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    Ok(data)
}

#[tauri::command(async)]
pub fn save_templates(app: tauri::AppHandle, templates: serde_json::Value) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let json = serde_json::to_string_pretty(&templates).map_err(|e| e.to_string())?;
    let path = dir.join("templates.json");
    write_atomic(&path, json).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn load_templates(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("templates.json");
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let data = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    Ok(data)
}

#[tauri::command(async)]
pub fn get_app_data_path(app: tauri::AppHandle) -> String {
    get_app_data_dir(&app).to_string_lossy().to_string()
}

#[derive(Serialize, Deserialize, Clone)]
pub struct VaultCredential {
    pub id: String,
    pub name: String,
    pub username: Option<String>,
    pub password: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct VaultData {
    pub credentials: Vec<VaultCredential>,
    pub version: u32,
    pub machine_fingerprint: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub salt: Option<String>,
}

#[tauri::command(async)]
pub fn save_vault_credentials(app: tauri::AppHandle, credentials: Vec<VaultCredential>, vault_password: Option<String>) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;

    // Generate a per-vault random salt on first save.  The salt is stored
    // alongside the vault file so it can be loaded on subsequent opens and
    // used during key derivation (see derive_encryption_key_uncached).
    {
        if let Ok(mut salt_guard) = get_vault_salt().lock() {
            if salt_guard.is_none() {
                let salt_bytes: [u8; 16] = rand::random();
                *salt_guard = Some(hex::encode(salt_bytes));
            }
        }
    }

    let vault_salt = get_vault_salt().lock().ok().and_then(|s| s.clone());

    let encrypted: Vec<VaultCredential> = credentials
        .into_iter()
        .map(|c| {
            let username = c.username.map(|u| encrypt(&u, vault_password.as_deref(), &dir)).transpose()?;
            let password = c.password.map(|p| encrypt(&p, vault_password.as_deref(), &dir)).transpose()?;
            Ok(VaultCredential {
                id: c.id,
                name: c.name,
                username,
                password,
            })
        })
        .collect::<Result<_, String>>()?;
    let data = VaultData {
        credentials: encrypted,
        version: 1,
        machine_fingerprint: get_machine_fingerprint(),
        salt: vault_salt,
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let path = dir.join("vault.json");
    write_atomic(&path, json).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_vault_credentials(app: tauri::AppHandle, vault_password: Option<String>) -> Result<Vec<VaultCredential>, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("vault.json");
    if !path.exists() {
        return Ok(vec![]);
    }

    // Load persisted lockout state so it survives app restarts (#65).
    load_lockout_state(&dir);

    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let data: VaultData = serde_json::from_str(&json).map_err(|e| e.to_string())?;

    if data.machine_fingerprint != get_machine_fingerprint() {
        return Err("Machine Lock Error: This vault file belongs to another computer and cannot be opened.".to_string());
    }

    // Load the per-vault salt for key derivation (#14).
    if let Some(ref salt) = data.salt {
        if let Ok(mut s) = get_vault_salt().lock() {
            *s = Some(salt.clone());
        }
    } else if let Ok(mut s) = get_vault_salt().lock() {
        *s = None;
    }

    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let lockout = LOCKOUT_UNTIL.load(Ordering::SeqCst);
    if now < lockout {
        return Err(format!("Vault locked due to too many failed attempts. Try again in {} seconds.", lockout - now));
    }

    let mut any_failed = false;
    let decrypted: Vec<VaultCredential> = data
        .credentials
        .into_iter()
        .map(|mut c| {
            if let Some(enc_u) = c.username.clone() {
                let dec = decrypt(&enc_u, vault_password.as_deref(), &dir);
                if dec == enc_u && vault_password.is_some() { any_failed = true; }
                c.username = Some(dec);
            }
            if let Some(enc_pw) = c.password.clone() {
                let dec = decrypt(&enc_pw, vault_password.as_deref(), &dir);
                if dec == enc_pw && vault_password.is_some() { any_failed = true; }
                c.password = Some(dec);
            }
            c
        })
        .collect();

    if any_failed {
        let attempts = FAILED_ATTEMPTS.fetch_add(1, Ordering::SeqCst) + 1;
        println!("VAULT SECURITY WARNING: Failed unlock attempt {}/5", attempts);
        if attempts >= 5 {
            LOCKOUT_UNTIL.store(now + 60, Ordering::SeqCst);
            println!("VAULT SECURITY ALERT: Brute force detected. Lockout for 60 seconds.");
            save_lockout_state(&dir);
            return Err("Too many failed attempts. Vault locked for 1 minute.".to_string());
        }
        save_lockout_state(&dir);
        return Err("Invalid vault password. Decryption failed.".to_string());
    } else {
        FAILED_ATTEMPTS.store(0, Ordering::SeqCst);
        LOCKOUT_UNTIL.store(0, Ordering::SeqCst);
        save_lockout_state(&dir);
    }

    Ok(decrypted)
}

#[derive(Serialize, Deserialize)]
pub struct SavedQueryData {
    pub queries: Vec<SavedQueryItem>,
    pub version: u32,
    pub machine_fingerprint: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct SavedQueryItem {
    pub id: String,
    pub name: String,
    pub query: String,
    pub database: String,
    pub connection_id: String,
    pub created_at: i64,
}

#[tauri::command(async)]
pub fn save_saved_queries(app: tauri::AppHandle, queries: Vec<SavedQueryItem>) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let data = SavedQueryData {
        queries,
        version: 1,
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let encrypted = encrypt(&json, None, &dir)?;
    let path = dir.join("saved-queries.json");
    write_atomic(&path, encrypted).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_saved_queries(app: tauri::AppHandle) -> Result<Vec<SavedQueryItem>, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("saved-queries.json");
    if !path.exists() {
        return Ok(vec![]);
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let json = decrypt(&content, None, &dir);
    match serde_json::from_str::<SavedQueryData>(&json) {
        Ok(data) => {
            if data.machine_fingerprint != get_machine_fingerprint() {
                warn!("saved-queries.json machine fingerprint mismatch — refusing to load (file was created on a different machine, or machine ID detection is unstable on this one)");
                return Ok(vec![]);
            }
            Ok(data.queries)
        },
        Err(e) => {
            warn!("saved-queries.json failed to decrypt/parse — treating as empty: {e}");
            Ok(vec![])
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocalHistoryEntry {
    pub timestamp: i64,
    pub file_path: String,
    pub content: String,
    pub label: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalHistoryData {
    pub entries: Vec<LocalHistoryEntry>,
    pub version: u32,
    pub machine_fingerprint: String,
}

#[tauri::command(async)]
pub fn save_local_history(app: tauri::AppHandle, entries: Vec<LocalHistoryEntry>) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let data = LocalHistoryData {
        entries,
        version: 1,
        machine_fingerprint: get_machine_fingerprint(),
    };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let encrypted = encrypt(&json, None, &dir)?;
    let path = dir.join("local-history.json");
    write_atomic(&path, encrypted).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_local_history(app: tauri::AppHandle) -> Result<Vec<LocalHistoryEntry>, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("local-history.json");
    if !path.exists() {
        return Ok(vec![]);
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let json = decrypt(&content, None, &dir);
    match serde_json::from_str::<LocalHistoryData>(&json) {
        Ok(data) => {
            if data.machine_fingerprint != get_machine_fingerprint() {
                return Ok(vec![]);
            }
            Ok(data.entries)
        },
        Err(_) => Ok(vec![])
    }
}

#[tauri::command(async)]
pub fn clear_local_history(app: tauri::AppHandle) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let path = dir.join("local-history.json");
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ─── Session persistence (open query tabs) ───────────────────────────────────

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionTabDto {
    pub id: String,
    pub name: String,
    pub query: String,
    pub original_query: Option<String>,
    pub saved_query_name: Option<String>,
    pub target_connection_id: Option<String>,
    pub target_connection_name: Option<String>,
    pub target_database: Option<String>,
    pub use_psql: Option<bool>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionsData {
    pub tabs: Vec<SessionTabDto>,
    pub active_tab_id: Option<String>,
    /// Connection that was globally active at save time (auto-reconnect).
    /// `#[serde(default)]` keeps pre-existing sessions.json files readable.
    #[serde(default)]
    pub active_connection_id: Option<String>,
    /// Database selected on the active connection at save time.
    #[serde(default)]
    pub active_database: Option<String>,
    pub version: u32,
}

#[tauri::command(async)]
pub fn save_sessions(app: tauri::AppHandle, tabs: Vec<SessionTabDto>, active_tab_id: Option<String>, active_connection_id: Option<String>, active_database: Option<String>) -> Result<(), String> {
    let dir = ensure_app_dir(&app)?;
    let data = SessionsData { tabs, active_tab_id, active_connection_id, active_database, version: 1 };
    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let path = dir.join("sessions.json");
    write_atomic(&path, json).map_err(|e| e.to_string())?;
    set_restricted_permissions(&path);
    Ok(())
}

#[tauri::command(async)]
pub fn load_sessions(app: tauri::AppHandle) -> Result<SessionsData, String> {
    let dir = get_app_data_dir(&app);
    let path = dir.join("sessions.json");
    if !path.exists() {
        return Ok(SessionsData { tabs: vec![], active_tab_id: None, active_connection_id: None, active_database: None, version: 1 });
    }
    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

// ─── Master key storage status ────────────────────────────────────────────────

#[derive(Serialize)]
pub struct MasterKeyStorageStatus {
    pub status: String,
}

#[tauri::command(async)]
pub fn get_master_key_storage_status(app: tauri::AppHandle) -> Result<MasterKeyStorageStatus, String> {
    let dir = ensure_app_dir(&app)?;
    let mk_path = dir.join(".master_key");

    if let Ok(entry) = Entry::new("queryden", "master_app_key") {
        if entry.get_password().is_ok() {
            return Ok(MasterKeyStorageStatus {
                status: "keyring".to_string(),
            });
        }
    }

    if mk_path.exists() {
        return Ok(MasterKeyStorageStatus {
            status: "file_fallback".to_string(),
        });
    }

    Ok(MasterKeyStorageStatus {
        status: "unavailable".to_string(),
    })
}

#[cfg(test)]
mod atomic_write_tests {
    use super::*;

    #[test]
    fn replaces_contents_and_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("qd-atomic-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("connections.json");
        write_atomic(&path, "old").unwrap();
        write_atomic(&path, "new contents").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new contents");
        assert!(!dir.join("connections.json.tmp").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::remove_dir_all(&dir).ok();
    }
}

#[cfg(test)]
mod secret_settings_tests {
    use super::*;

    // The derived key is cached process-wide (the app has one data dir);
    // tests with separate temp dirs must not derive it concurrently.
    static SERIAL: Mutex<()> = Mutex::new(());

    #[test]
    fn api_key_is_sealed_on_disk_and_opened_on_load() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        let dir = std::env::temp_dir().join(format!("qd-secrets-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let mut settings = serde_json::json!({ "aiApiKey": "sk-test-123", "aiModel": "m" });
        seal_secret_settings(&mut settings, &dir).unwrap();
        let stored = settings["aiApiKey"].as_str().unwrap().to_string();
        assert!(stored.starts_with(SEALED_PREFIX), "{stored}");
        assert!(!stored.contains("sk-test-123"));
        assert_eq!(settings["aiModel"], "m");

        // Sealing twice must not double-encrypt.
        seal_secret_settings(&mut settings, &dir).unwrap();
        assert_eq!(settings["aiApiKey"].as_str().unwrap(), stored);

        open_secret_settings(&mut settings, &dir);
        assert_eq!(settings["aiApiKey"], "sk-test-123");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unreadable_sealed_value_becomes_empty() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        let dir = std::env::temp_dir().join(format!("qd-secrets-bad-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let mut settings = serde_json::json!({ "aiApiKey": format!("{SEALED_PREFIX}bm90LXZhbGlkLWNpcGhlcnRleHQ=") });
        open_secret_settings(&mut settings, &dir);
        assert_eq!(settings["aiApiKey"], "");
        fs::remove_dir_all(&dir).ok();
    }
}

#[cfg(test)]
mod folder_serde_tests {
    use super::*;

    #[test]
    fn folders_written_before_colours_still_load() {
        let json = r#"{"folders":[{"id":"f1","name":"Prod","order":0}],"version":1,"machine_fingerprint":"m"}"#;
        let data: FoldersData = serde_json::from_str(json).unwrap();
        assert_eq!(data.folders[0].color, None);
        assert_eq!(data.folders[0].parent_id, None);
    }

    #[test]
    fn folder_colour_round_trips_and_is_omitted_when_unset() {
        let coloured = Folder { id: "f1".into(), name: "Prod".into(), parent_id: None, order: 2, color: Some("#ef4444".into()) };
        let back: Folder = serde_json::from_str(&serde_json::to_string(&coloured).unwrap()).unwrap();
        assert_eq!(back.color.as_deref(), Some("#ef4444"));
        assert_eq!(back.order, 2);

        let plain = Folder { color: None, ..coloured };
        assert!(!serde_json::to_string(&plain).unwrap().contains("color"));
    }
}

#[cfg(test)]
mod upsert_tests {
    use super::*;

    fn conn(id: &str, name: &str, user: &str) -> StoredConnection {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": name, "db_type": "postgres", "host": "10.0.0.5", "port": 5432,
            "database": "app", "username": user, "filepath": null
        }))
        .unwrap()
    }

    #[test]
    fn same_file_entries_for_one_server_are_both_kept() {
        let incoming = [conn("a1", "App (admin)", "admin"), conn("a2", "App (readonly)", "readonly")];
        let (result, imported, updated) = upsert_connections(vec![], &incoming);
        assert_eq!((imported, updated), (2, 0));
        let names: Vec<_> = result.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["App (admin)", "App (readonly)"]);
    }

    #[test]
    fn an_existing_connection_is_updated_once_and_the_rest_are_added() {
        let existing = vec![conn("old", "App", "admin")];
        let incoming = [conn("a1", "App (admin)", "admin"), conn("a2", "App (readonly)", "readonly")];
        let (result, imported, updated) = upsert_connections(existing, &incoming);
        assert_eq!((imported, updated), (1, 1));
        assert_eq!(result[0].id, "old");
        assert_eq!(result[0].name, "App (admin)");
        assert_eq!(result[1].name, "App (readonly)");
    }

    #[test]
    fn colliding_ids_from_the_file_are_made_unique() {
        let incoming = [conn("same", "App", "admin"), conn("same", "App", "readonly")];
        let (result, _, _) = upsert_connections(vec![], &incoming);
        assert_eq!(result[0].id, "same");
        assert_eq!(result[1].id, "same-2");
    }
}
