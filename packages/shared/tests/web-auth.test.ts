import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import {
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
});
