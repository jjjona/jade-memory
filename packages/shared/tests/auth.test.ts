import { describe, test, expect } from "bun:test";
import { validateAuth, unauthorizedResponse } from "../src/auth";

describe("validateAuth", () => {
  const key = "test-secret-key-123";

  test("returns true for valid bearer token", () => {
    const req = new Request("http://localhost", {
      headers: { Authorization: `Bearer ${key}` },
    });
    expect(validateAuth(req, key)).toBe(true);
  });

  test("returns false for missing header", () => {
    const req = new Request("http://localhost");
    expect(validateAuth(req, key)).toBe(false);
  });

  test("returns false for wrong token", () => {
    const req = new Request("http://localhost", {
      headers: { Authorization: "Bearer wrong-key" },
    });
    expect(validateAuth(req, key)).toBe(false);
  });

  test("returns false for non-bearer auth", () => {
    const req = new Request("http://localhost", {
      headers: { Authorization: `Basic ${key}` },
    });
    expect(validateAuth(req, key)).toBe(false);
  });

  test("handles case-insensitive Bearer prefix", () => {
    const req = new Request("http://localhost", {
      headers: { Authorization: `bearer ${key}` },
    });
    expect(validateAuth(req, key)).toBe(true);
  });
});

describe("unauthorizedResponse", () => {
  test("returns 401 status", () => {
    const res = unauthorizedResponse();
    expect(res.status).toBe(401);
  });
});
