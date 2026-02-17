import { Database } from "bun:sqlite";
import { THEME_CSS } from "./theme";

// --- Settings table (auto-generated HMAC secret) ---

export function initSettingsTable(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)
  `);
}

export function getOrCreateHmacSecret(db: Database): string {
  initSettingsTable(db);
  const row = db.query("SELECT value FROM settings WHERE key = 'hmac_secret'").get() as { value: string } | null;
  if (row) return row.value;
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map(b => b.toString(16).padStart(2, "0")).join("");
  db.run("INSERT INTO settings (key, value) VALUES ('hmac_secret', ?)", [secret]);
  return secret;
}

// --- User CRUD ---

export function initUsersTable(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created TEXT NOT NULL
    )
  `);
}

export function userCount(db: Database): number {
  return (db.query("SELECT COUNT(*) as count FROM users").get() as any).count;
}

export async function createUser(db: Database, username: string, password: string): Promise<number> {
  const hash = await Bun.password.hash(password, "argon2id");
  const now = new Date().toISOString();
  const result = db.run(
    "INSERT INTO users (username, password_hash, created) VALUES (?, ?, ?)",
    [username, hash, now]
  );
  return Number(result.lastInsertRowid);
}

export async function verifyUser(db: Database, username: string, password: string): Promise<boolean> {
  const row = db.query("SELECT password_hash FROM users WHERE username = ?").get(username) as { password_hash: string } | null;
  if (!row) return false;
  return Bun.password.verify(password, row.password_hash);
}

// --- Cookie signing ---

async function getSigningKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

export async function signCookie(payload: string, secret: string): Promise<string> {
  const key = await getSigningKey(secret);
  const enc = new TextEncoder();
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return `${payload}.${toHex(sig)}`;
}

export async function verifyCookie(cookie: string, secret: string): Promise<string | null> {
  const dotIndex = cookie.lastIndexOf(".");
  if (dotIndex === -1) return null;
  const payload = cookie.substring(0, dotIndex);
  const sigHex = cookie.substring(dotIndex + 1);
  try {
    const key = await getSigningKey(secret);
    const enc = new TextEncoder();
    const valid = await crypto.subtle.verify("HMAC", key, fromHex(sigHex), enc.encode(payload));
    if (!valid) return null;
    // Check expiry
    const parts = payload.split("|");
    if (parts.length < 2) return null;
    const expiry = parseInt(parts[1], 10);
    if (Date.now() > expiry) return null;
    return parts[0]; // username
  } catch {
    return null;
  }
}

export function makeSessionPayload(username: string, daysValid: number = 7): string {
  const expiry = Date.now() + daysValid * 24 * 60 * 60 * 1000;
  return `${username}|${expiry}`;
}

// --- Cookie parsing ---

export function getSessionCookie(req: Request): string | null {
  const header = req.headers.get("Cookie");
  if (!header) return null;
  const match = header.match(/(?:^|;\s*)session=([^\s;]+)/);
  return match ? match[1] : null;
}

export function sessionCookieHeader(value: string, maxAgeDays: number = 7): string {
  const maxAge = maxAgeDays * 24 * 60 * 60;
  return `session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

export function clearCookieHeader(): string {
  return "session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0";
}

// --- Auth middleware ---

export async function checkSession(req: Request, secret: string): Promise<string | null> {
  const cookie = getSessionCookie(req);
  if (!cookie) return null;
  return verifyCookie(cookie, secret);
}

// --- HTML pages ---

export function loginPage(service: string, error?: string): Response {
  const errorHtml = error ? `<div class="auth-error" style="display:block">${escapeHtml(error)}</div>` : "";
  const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Login — ${escapeHtml(service)}</title>
<style>${THEME_CSS}</style>
</head><body>
<div class="auth-container">
  <h1>${escapeHtml(service)}</h1>
  <p>Sign in to continue</p>
  ${errorHtml}
  <form method="POST" action="/api/login">
    <label for="username">Username</label>
    <input type="text" id="username" name="username" required autocomplete="username">
    <label for="password">Password</label>
    <input type="password" id="password" name="password" required autocomplete="current-password">
    <button type="submit" class="btn btn-primary">Sign in</button>
  </form>
</div>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html" } });
}

export function setupPage(service: string, error?: string): Response {
  const errorHtml = error ? `<div class="auth-error" style="display:block">${escapeHtml(error)}</div>` : "";
  const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Setup — ${escapeHtml(service)}</title>
<style>${THEME_CSS}</style>
</head><body>
<div class="auth-container">
  <h1>${escapeHtml(service)}</h1>
  <p>Create your account to get started</p>
  ${errorHtml}
  <form method="POST" action="/api/setup">
    <label for="username">Username</label>
    <input type="text" id="username" name="username" required autocomplete="username">
    <label for="password">Password</label>
    <input type="password" id="password" name="password" required minlength="8" autocomplete="new-password">
    <button type="submit" class="btn btn-primary">Create account</button>
  </form>
</div>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html" } });
}

// --- API key management ---

export function initApiKeysTable(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      prefix TEXT NOT NULL,
      created TEXT NOT NULL,
      last_used TEXT
    )
  `);
}

function hashKey(key: string): string {
  return new Bun.CryptoHasher("sha256").update(key).digest("hex");
}

export function createApiKey(db: Database, name: string): { id: number; name: string; key: string; prefix: string } {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map(b => b.toString(16).padStart(2, "0")).join("");
  const key = `sk-${random}`;
  const prefix = key.substring(0, 8);
  const keyHash = hashKey(key);
  const now = new Date().toISOString();
  const result = db.run(
    "INSERT INTO api_keys (name, key_hash, prefix, created) VALUES (?, ?, ?, ?)",
    [name, keyHash, prefix, now]
  );
  return { id: Number(result.lastInsertRowid), name, key, prefix };
}

export function listApiKeys(db: Database): Array<{ id: number; name: string; prefix: string; created: string; last_used: string | null }> {
  return db.query("SELECT id, name, prefix, created, last_used FROM api_keys ORDER BY id").all() as any;
}

export function deleteApiKey(db: Database, id: number): boolean {
  const result = db.run("DELETE FROM api_keys WHERE id = ?", [id]);
  return result.changes > 0;
}

export function validateApiKeyFromDb(db: Database, token: string): boolean {
  const keyHash = hashKey(token);
  const row = db.query("SELECT id FROM api_keys WHERE key_hash = ?").get(keyHash) as { id: number } | null;
  if (!row) return false;
  db.run("UPDATE api_keys SET last_used = ? WHERE id = ?", [new Date().toISOString(), row.id]);
  return true;
}

// --- Admin page ---

export function adminPage(service: string): Response {
  const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>API Keys — ${escapeHtml(service)}</title>
<style>${THEME_CSS}
  .key-table { width: 100%; border-collapse: collapse; margin: 20px 0; }
  .key-table th, .key-table td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); }
  .key-table th { color: var(--text-muted); font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.05em; }
  .key-prefix { font-family: monospace; color: var(--accent); }
  .key-reveal { font-family: monospace; background: var(--bg-input); padding: 8px 12px; border-radius: 4px; border: 1px solid var(--accent); word-break: break-all; margin: 12px 0; }
  .create-form { display: flex; gap: 8px; margin-bottom: 20px; }
  .create-form input { flex: 1; padding: 8px 12px; background: var(--bg-input); border: 1px solid var(--border); border-radius: 6px; color: var(--text); }
  .create-form input:focus { outline: none; border-color: var(--accent); }
  .back-link { display: inline-block; margin-bottom: 16px; color: var(--text-muted); font-size: 0.85rem; }
  .back-link:hover { color: var(--accent); }
  #new-key-banner { display: none; background: var(--bg-card); border: 1px solid var(--accent); border-radius: 8px; padding: 16px; margin-bottom: 20px; }
  #new-key-banner .warning { color: var(--danger); font-size: 0.85rem; margin-top: 8px; }
</style>
</head><body>
<header><div class="container">
  <h1>${escapeHtml(service)} — API Keys</h1>
  <a href="/" class="btn btn-ghost">Back</a>
</div></header>
<div class="container">
  <div id="new-key-banner">
    <strong>New API key created:</strong>
    <div class="key-reveal" id="new-key-value"></div>
    <p class="warning">Copy this key now. It won't be shown again.</p>
    <button class="btn btn-ghost" onclick="document.getElementById('new-key-banner').style.display='none'">Dismiss</button>
  </div>
  <div class="create-form">
    <input type="text" id="key-name" placeholder="Key name (e.g. my-agent)" maxlength="64">
    <button class="btn btn-primary" onclick="createKey()">Create key</button>
  </div>
  <table class="key-table">
    <thead><tr><th>Name</th><th>Key</th><th>Created</th><th>Last used</th><th></th></tr></thead>
    <tbody id="keys-body"></tbody>
  </table>
  <p class="empty" id="no-keys" style="display:none">No API keys yet. Create one above.</p>
</div>
<script>
async function loadKeys() {
  const res = await fetch("/api/keys");
  const keys = await res.json();
  const tbody = document.getElementById("keys-body");
  const empty = document.getElementById("no-keys");
  if (keys.length === 0) { tbody.innerHTML = ""; empty.style.display = "block"; return; }
  empty.style.display = "none";
  tbody.innerHTML = keys.map(k => \`<tr>
    <td>\${esc(k.name)}</td>
    <td><span class="key-prefix">\${esc(k.prefix)}...</span></td>
    <td>\${new Date(k.created).toLocaleDateString()}</td>
    <td>\${k.last_used ? new Date(k.last_used).toLocaleDateString() : "Never"}</td>
    <td><button class="btn btn-danger" onclick="revokeKey(\${k.id})">Revoke</button></td>
  </tr>\`).join("");
}
async function createKey() {
  const name = document.getElementById("key-name").value.trim();
  if (!name) return;
  const res = await fetch("/api/keys", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({name}) });
  if (!res.ok) return;
  const data = await res.json();
  document.getElementById("new-key-value").textContent = data.key;
  document.getElementById("new-key-banner").style.display = "block";
  document.getElementById("key-name").value = "";
  loadKeys();
}
async function revokeKey(id) {
  if (!confirm("Revoke this API key?")) return;
  await fetch("/api/keys/" + id, { method: "DELETE" });
  loadKeys();
}
function esc(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }
loadKeys();
</script>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html" } });
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
