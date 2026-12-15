import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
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
const keys = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]
);
const jwk = { ...await crypto.subtle.exportKey("jwk", keys.publicKey), kid: "test", use: "sig" };
globalThis.fetch = async (url, options) => {
  if (String(url).endsWith("/.well-known/jwks")) return Response.json({ keys: [jwk] });
  if (String(url).includes("turnstile")) return Response.json({
    success: options.body.get("response") === "valid", hostname: "irrig8.ir", action: "account_auth",
  });
  return originalFetch(url, options);
};
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
async function jwt(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = encode({ alg: "RS256", kid: "test" });
  const body = encode({
    iss: "https://token.actions.githubusercontent.com", aud: endpoint + "/internal",
    repository: "alipirans1550/irrigation-phd-tracker",
    workflow_ref: "alipirans1550/irrigation-phd-tracker/.github/workflows/deploy.yml@refs/heads/main",
    ref: "refs/heads/main", event_name: "push", nbf: now - 5, exp: now + 300, ...overrides,
  });
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, Buffer.from(head + "." + body));
  return head + "." + body + "." + Buffer.from(signature).toString("base64url");
}
async function call(path, { method = "GET", data, cookie, auth, from = origin } = {}) {
  const headers = {};
  if (from) headers.Origin = from;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (auth) headers.Authorization = "Bearer " + auth;
  return worker.fetch(new Request(endpoint + path, {
    method, headers, ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  }), env);
}
test("private publication and account sessions", async () => {
  const payload = { schema: 2, updated_at: "2026-12-15T00:00:00Z", jobs: [{ title: "one" }, { title: "two" }, { title: "three" }], sources: [] };
  assert.equal((await call("/internal/jobs", { method: "POST", data: payload, auth: await jwt({ ref: "refs/heads/other" }), from: null })).status, 401);
  assert.equal((await call("/internal/jobs", { method: "POST", data: payload, auth: await jwt(), from: null })).status, 200);
  assert.equal((await (await call("/api/jobs")).json()).jobs.length, 2);
  assert.equal((await call("/api/jobs", { from: "https://evil.example" })).status, 403);
  const credentials = { email: "user@example.org", password: "a long test password", turnstileToken: "valid" };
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
  assert.equal((await call("/api/logout", { method: "POST", data: {}, cookie })).status, 200);
  assert.equal((await (await call("/api/jobs", { cookie })).json()).jobs.length, 2);
  db.sqlite.close();
  globalThis.fetch = originalFetch;
});
