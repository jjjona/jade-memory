import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
  initSettingsTable,
  getOrCreateHmacSecret,
  initUsersTable,
  userCount,
  createUser,
  verifyUser,
  signCookie,
  verifyCookie,
  makeSessionPayload,
  getSessionCookie,
  sessionCookieHeader,
  clearCookieHeader,
  checkSession,
  loginPage,
  setupPage,
  initApiKeysTable,
  createApiKey,
  listApiKeys,
  deleteApiKey,
  validateApiKeyFromDb,
  adminPage,
} from "../src/web-auth";

const SECRET = "test-secret-key-for-hmac";

describe("web-auth", () => {
  let db: Database;

  beforeEach(() => {
    db = new Database(":memory:");
    initUsersTable(db);
  });

  afterEach(() => {
    db.close();
  });

  describe("settings table / HMAC secret", () => {
    test("initSettingsTable creates table without error", () => {
      initSettingsTable(db);
      // Should not throw on double init
      initSettingsTable(db);
    });

    test("getOrCreateHmacSecret generates a 64-char hex secret", () => {
      const secret = getOrCreateHmacSecret(db);
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
    });

    test("getOrCreateHmacSecret returns the same secret on subsequent calls", () => {
      const first = getOrCreateHmacSecret(db);
      const second = getOrCreateHmacSecret(db);
      expect(first).toBe(second);
    });

    test("different databases get different secrets", () => {
      const db2 = new Database(":memory:");
      try {
        const secret1 = getOrCreateHmacSecret(db);
        const secret2 = getOrCreateHmacSecret(db2);
        expect(secret1).not.toBe(secret2);
      } finally {
        db2.close();
      }
    });
  });

  describe("user CRUD", () => {
    test("userCount returns 0 initially", () => {
      expect(userCount(db)).toBe(0);
    });

    test("createUser returns id and increments count", async () => {
      const id = await createUser(db, "admin", "password123");
      expect(id).toBeGreaterThan(0);
      expect(userCount(db)).toBe(1);
    });

    test("verifyUser succeeds with correct password", async () => {
      await createUser(db, "admin", "password123");
      expect(await verifyUser(db, "admin", "password123")).toBe(true);
    });

    test("verifyUser fails with wrong password", async () => {
      await createUser(db, "admin", "password123");
      expect(await verifyUser(db, "admin", "wrongpass")).toBe(false);
    });

    test("verifyUser fails for nonexistent user", async () => {
      expect(await verifyUser(db, "nobody", "password123")).toBe(false);
    });

    test("password is stored hashed, not cleartext", async () => {
      await createUser(db, "admin", "password123");
      const row = db.query("SELECT password_hash FROM users WHERE username = ?").get("admin") as any;
      expect(row.password_hash).not.toBe("password123");
      expect(row.password_hash).toContain("argon2id");
    });
  });

  describe("cookie signing", () => {
    test("signCookie produces a payload.signature string", async () => {
      const cookie = await signCookie("user|9999999999999", SECRET);
      expect(cookie).toContain(".");
      const parts = cookie.split(".");
      expect(parts.length).toBe(2);
      expect(parts[0]).toBe("user|9999999999999");
    });

    test("verifyCookie returns username for valid cookie", async () => {
      const payload = makeSessionPayload("admin", 7);
      const cookie = await signCookie(payload, SECRET);
      const username = await verifyCookie(cookie, SECRET);
      expect(username).toBe("admin");
    });

    test("verifyCookie returns null for tampered cookie", async () => {
      const payload = makeSessionPayload("admin", 7);
      const cookie = await signCookie(payload, SECRET);
      const tampered = cookie.slice(0, -4) + "0000";
      expect(await verifyCookie(tampered, SECRET)).toBe(null);
    });

    test("verifyCookie returns null for expired cookie", async () => {
      const expiry = Date.now() - 1000;
      const payload = `admin|${expiry}`;
      const cookie = await signCookie(payload, SECRET);
      expect(await verifyCookie(cookie, SECRET)).toBe(null);
    });

    test("verifyCookie returns null for wrong secret", async () => {
      const payload = makeSessionPayload("admin", 7);
      const cookie = await signCookie(payload, SECRET);
      expect(await verifyCookie(cookie, "wrong-secret")).toBe(null);
    });

    test("verifyCookie returns null for malformed input", async () => {
      expect(await verifyCookie("garbage", SECRET)).toBe(null);
      expect(await verifyCookie("", SECRET)).toBe(null);
    });
  });

  describe("cookie parsing", () => {
    test("getSessionCookie extracts session from Cookie header", () => {
      const req = new Request("http://localhost/", {
        headers: { Cookie: "session=abc123; other=val" },
      });
      expect(getSessionCookie(req)).toBe("abc123");
    });

    test("getSessionCookie returns null when no Cookie header", () => {
      const req = new Request("http://localhost/");
      expect(getSessionCookie(req)).toBe(null);
    });

    test("getSessionCookie returns null when no session cookie", () => {
      const req = new Request("http://localhost/", {
        headers: { Cookie: "other=val" },
      });
      expect(getSessionCookie(req)).toBe(null);
    });

    test("sessionCookieHeader sets HttpOnly and SameSite", () => {
      const header = sessionCookieHeader("token123", 7);
      expect(header).toContain("session=token123");
      expect(header).toContain("HttpOnly");
      expect(header).toContain("SameSite=Strict");
      expect(header).toContain("Max-Age=");
    });

    test("clearCookieHeader sets Max-Age=0", () => {
      const header = clearCookieHeader();
      expect(header).toContain("Max-Age=0");
    });
  });

  describe("checkSession", () => {
    test("returns username for valid session cookie", async () => {
      const payload = makeSessionPayload("admin", 7);
      const cookie = await signCookie(payload, SECRET);
      const req = new Request("http://localhost/", {
        headers: { Cookie: `session=${cookie}` },
      });
      expect(await checkSession(req, SECRET)).toBe("admin");
    });

    test("returns null for missing cookie", async () => {
      const req = new Request("http://localhost/");
      expect(await checkSession(req, SECRET)).toBe(null);
    });
  });

  describe("HTML pages", () => {
    test("loginPage returns HTML with service name", () => {
      const res = loginPage("jade-knowledge");
      expect(res.headers.get("Content-Type")).toBe("text/html");
    });

    test("loginPage includes error when provided", async () => {
      const res = loginPage("jade-knowledge", "Bad credentials");
      const html = await res.text();
      expect(html).toContain("Bad credentials");
    });

    test("setupPage returns HTML with setup form", async () => {
      const res = setupPage("jade-knowledge");
      const html = await res.text();
      expect(html).toContain("/api/setup");
      expect(html).toContain("Create");
    });

    test("loginPage escapes HTML in service name", async () => {
      const res = loginPage("<script>alert(1)</script>");
      const html = await res.text();
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(html).toContain("&lt;script&gt;");
    });
  });

  describe("API key management", () => {
    beforeEach(() => {
      initApiKeysTable(db);
    });

    test("initApiKeysTable creates table without error", () => {
      initApiKeysTable(db);
      // Should not throw on double init
      initApiKeysTable(db);
    });

    test("listApiKeys returns empty array initially", () => {
      const keys = listApiKeys(db);
      expect(keys).toEqual([]);
    });

    test("createApiKey returns key with sk- prefix", () => {
      const result = createApiKey(db, "test-key");
      expect(result.key).toMatch(/^sk-/);
      expect(result.name).toBe("test-key");
      expect(result.id).toBeGreaterThan(0);
    });

    test("createApiKey stores hash, not cleartext", () => {
      const result = createApiKey(db, "test-key");
      const row = db.query("SELECT key_hash FROM api_keys WHERE id = ?").get(result.id) as any;
      expect(row.key_hash).not.toBe(result.key);
      expect(row.key_hash).not.toContain("sk-");
    });

    test("createApiKey stores correct prefix", () => {
      const result = createApiKey(db, "test-key");
      expect(result.key.startsWith(result.prefix)).toBe(true);
      const keys = listApiKeys(db);
      expect(keys[0].prefix).toBe(result.prefix);
    });

    test("listApiKeys returns all created keys", () => {
      createApiKey(db, "key-one");
      createApiKey(db, "key-two");
      const keys = listApiKeys(db);
      expect(keys.length).toBe(2);
      expect(keys[0].name).toBe("key-one");
      expect(keys[1].name).toBe("key-two");
    });

    test("listApiKeys does not expose key_hash", () => {
      createApiKey(db, "test-key");
      const keys = listApiKeys(db);
      expect((keys[0] as any).key_hash).toBeUndefined();
    });

    test("deleteApiKey removes key", () => {
      const result = createApiKey(db, "to-delete");
      expect(deleteApiKey(db, result.id)).toBe(true);
      expect(listApiKeys(db)).toEqual([]);
    });

    test("deleteApiKey returns false for nonexistent key", () => {
      expect(deleteApiKey(db, 9999)).toBe(false);
    });

    test("validateApiKeyFromDb returns true for valid key", () => {
      const result = createApiKey(db, "valid-key");
      expect(validateApiKeyFromDb(db, result.key)).toBe(true);
    });

    test("validateApiKeyFromDb returns false for invalid key", () => {
      expect(validateApiKeyFromDb(db, "sk-nonexistent")).toBe(false);
    });

    test("validateApiKeyFromDb updates last_used", () => {
      const result = createApiKey(db, "tracked-key");
      const before = listApiKeys(db);
      expect(before[0].last_used).toBeNull();
      validateApiKeyFromDb(db, result.key);
      const after = listApiKeys(db);
      expect(after[0].last_used).not.toBeNull();
    });
  });

  describe("admin page", () => {
    test("adminPage returns HTML with service name", async () => {
      const res = adminPage("jade-knowledge");
      expect(res.headers.get("Content-Type")).toBe("text/html");
      const html = await res.text();
      expect(html).toContain("jade-knowledge");
      expect(html).toContain("/api/keys");
    });

    test("adminPage escapes HTML in service name", async () => {
      const res = adminPage("<script>xss</script>");
      const html = await res.text();
      expect(html).not.toContain("<script>xss</script>");
    });
  });
});
