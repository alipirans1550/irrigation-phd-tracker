import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import worker from "../worker/src/index.js";

class TestD1 {
  constructor() { this.sqlite = new DatabaseSync(":memory:"); }
  prepare(sql) {
    const sqlite = this.sqlite;
    function bound(args) {
      return {
        bind: (...values) => bound(values),
        first: async () => sqlite.prepare(sql).get(...args) || null,
        run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
      };
    }
    return bound([]);
  }
  async batch(statements) { return Promise.all(statements.map(stmt => stmt.run())); }
}

const origin = "https://irrig8.ir";
const endpoint = "https://scan.irrig8.ir";
const db = new TestD1();
const env = { DB: db, ALLOWED_ORIGIN: origin, TURNSTILE_SECRET: "test-only" };
const originalFetch = globalThis.fetch;
let sealed = null;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith(origin + "/sealed.json")) return Response.json(sealed);
  if (String(url).includes("turnstile")) return Response.json({
    success: options.body.get("response") === "valid", hostname: "irrig8.ir", action: "account_auth",
  });
  return originalFetch(url, options);
};
async function call(path, { method = "GET", data, cookie, from = origin } = {}) {
  const headers = {};
  if (from) headers.Origin = from;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  return worker.fetch(new Request(endpoint + path, {
    method, headers, ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  }), env);
}
test("encrypted publication and account sessions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "irrig8-test-"));
  try {
    const publicKey = await (await call("/public-key", { from: null })).json();
    assert.equal(publicKey.kty, "RSA");
    assert.equal(publicKey.d, undefined);
    const keyPath = join(dir, "public.json");
    writeFileSync(keyPath, JSON.stringify(publicKey));
    const payload = { schema: 2, updated_at: "2026-12-15T00:00:00Z", jobs: [{ title: "one" }, { title: "two" }, { title: "three" }], sources: [] };
    const script = fileURLToPath(new URL("./seal_jobs.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [script, keyPath], { input: JSON.stringify(payload), encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    sealed = JSON.parse(result.stdout);
    assert.equal(result.stdout.includes('"three"'), false);
    assert.equal((await (await call("/api/jobs")).json()).jobs.length, 2);
    assert.equal((await call("/api/jobs", { from: "https://evil.example" })).status, 403);
    const sent = [];
    env.CONTACT_EMAIL = { send: async message => { sent.push(message); } };
    const credentials = { email: "user@example.org", password: "x", turnstileToken: "valid" };
    assert.equal((await call("/api/register", { method: "POST", data: { ...credentials, turnstileToken: "bad" } })).status, 403);
    const registration = await call("/api/register", { method: "POST", data: credentials });
    assert.equal(registration.status, 200);
    const setCookie = registration.headers.get("Set-Cookie");
    assert.match(setCookie, /Secure; HttpOnly; SameSite=Strict/);
    const cookie = setCookie.split(";")[0];
    assert.equal((await (await call("/api/jobs", { cookie })).json()).jobs.length, 3);
    assert.equal((await call("/api/register", { method: "POST", data: credentials })).status, 409);
    assert.equal((await call("/api/login", { method: "POST", data: { ...credentials, password: "incorrect password" } })).status, 401);
    assert.equal((await call("/api/login", { method: "POST", data: credentials })).status, 200);
    assert.equal((await call("/api/forgot-password", { method: "POST", data: { email: credentials.email, turnstileToken: "valid" } })).status, 200);
    const token = sent[0].text.match(/#reset=([A-Za-z0-9_-]{43})/)[1];
    assert.equal((await call("/api/reset-password", { method: "POST", data: { token, password: "y", turnstileToken: "valid" } })).status, 200);
    assert.equal((await call("/api/reset-password", { method: "POST", data: { token, password: "z", turnstileToken: "valid" } })).status, 400);
    assert.equal((await call("/api/login", { method: "POST", data: { ...credentials, password: "y" } })).status, 200);
    assert.equal((await call("/api/logout", { method: "POST", data: {}, cookie })).status, 200);
    assert.equal((await (await call("/api/jobs", { cookie })).json()).jobs.length, 2);
  } finally {
    db.sqlite.close();
    globalThis.fetch = originalFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
