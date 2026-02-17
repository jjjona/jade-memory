import { Database } from "bun:sqlite";
import { THEME_CSS } from "./theme";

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

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
