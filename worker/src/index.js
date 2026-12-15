const API_VERSION = "2022-11-28";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function responseJson(payload, status, origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return new Response(status === 204 ? null : JSON.stringify(payload), { status, headers });
}

function githubHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": "irrigation-phd-finder",
  };
}

const scanWorker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const allowedOrigin = env.ALLOWED_ORIGIN || "https://irrig8.ir";

    if (origin !== allowedOrigin) return responseJson({ message: "This request is not allowed." }, 403, null);
    if (request.method === "OPTIONS") return responseJson({}, 204, origin);
    if (url.pathname !== "/scan") return responseJson({ message: "Not found." }, 404, origin);
    if (request.method !== "POST") return responseJson({ message: "Use POST to start a scan." }, 405, origin);
    if (!request.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
      return responseJson({ message: "A JSON request is required." }, 415, origin);
    }

    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const limiter = await env.SCAN_RATE_LIMITER.limit({ key: clientIp });
    if (!limiter.success) {
      return responseJson({ message: "Please wait a minute before starting another scan." }, 429, origin);
    }

    if (!env.GITHUB_TOKEN || !env.TURNSTILE_SECRET) {
      return responseJson({ message: "The one-click scan is not fully configured yet." }, 503, origin);
    }

    let body;
    try {
      const rawBody = await request.text();
      if (rawBody.length > 4096) return responseJson({ message: "Request is too large." }, 413, origin);
      body = JSON.parse(rawBody);
    } catch {
      return responseJson({ message: "The security check could not be read." }, 400, origin);
    }

    const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
    if (!turnstileToken) return responseJson({ message: "Complete the security check and try again." }, 400, origin);

    let verification;
    try {
      const form = new FormData();
      form.set("secret", env.TURNSTILE_SECRET);
      form.set("response", turnstileToken);
      form.set("remoteip", clientIp);
      const verifyResponse = await fetch(TURNSTILE_VERIFY_URL, { method: "POST", body: form });
      verification = await verifyResponse.json();
    } catch {
      return responseJson({ message: "The security check is temporarily unavailable. Try again shortly." }, 502, origin);
    }

    if (!verification.success || verification.hostname !== env.TURNSTILE_HOSTNAME || verification.action !== env.TURNSTILE_ACTION) {
      return responseJson({ message: "The security check did not pass. Please try again." }, 403, origin);
    }

    const repoPath = `repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}`;
    const workflowPath = encodeURIComponent(env.GITHUB_WORKFLOW);
    const apiRoot = `https://api.github.com/${repoPath}`;
    const headers = githubHeaders(env.GITHUB_TOKEN);

    try {
      const runsResponse = await fetch(`${apiRoot}/actions/workflows/${workflowPath}/runs?per_page=10`, { headers });
      if (!runsResponse.ok) {
        console.error("GitHub workflow status check failed:", runsResponse.status);
        return responseJson({ message: "The scan service could not check whether another scan is running." }, 502, origin);
      }
      const runsData = await runsResponse.json();
      const activeRun = (runsData.workflow_runs || []).find((run) => run.status === "queued" || run.status === "in_progress");
      if (activeRun) {
        return responseJson({ ok: true, alreadyRunning: true, message: "A scan is already running." }, 202, origin);
      }

      const dispatchResponse = await fetch(`${apiRoot}/actions/workflows/${workflowPath}/dispatches`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ref: env.GITHUB_REF || "main" }),
      });
      if (dispatchResponse.status !== 204 && dispatchResponse.status !== 200) {
        console.error("GitHub workflow dispatch failed:", dispatchResponse.status);
        return responseJson({ message: "GitHub could not start the scan. Check the scan setup and try again." }, 502, origin);
      }
      return responseJson({ ok: true, message: "Scan started." }, 202, origin);
    } catch {
      return responseJson({ message: "GitHub could not be reached. Try again shortly." }, 502, origin);
    }
  },
};

// Account and private listing endpoints. All browser responses are never cached.
const SESSION_COOKIE = "__Host-irrig8_session";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const encoder = new TextEncoder();
let schemaReady = false;

function reply(data, status, origin, cookie) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
  }
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
}

function ensureSchema(db) {
  if (!schemaReady) {
    return db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS accounts (email TEXT PRIMARY KEY, salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL)"),
      db.prepare("CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at)"),
      db.prepare("CREATE TABLE IF NOT EXISTS rate_limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS encryption_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public_jwk TEXT NOT NULL, private_jwk TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS sealed_cache (id INTEGER PRIMARY KEY CHECK (id = 1), digest TEXT NOT NULL, payload TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS publication_health (id INTEGER PRIMARY KEY CHECK (id = 1), status TEXT NOT NULL)"),
    ]).then(() => { schemaReady = true; });
  }
  return Promise.resolve();
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function decode64(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid encoding");
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}
function randomToken(size = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(size)));
}
async function digest(value) {
  return base64url(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return base64url(await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", salt: decode64(salt), iterations: 100000,
  }, key, 256));
}
function equalHash(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function sessionCookie(token, maxAge = SESSION_SECONDS) {
  return SESSION_COOKIE + "=" + token + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" + maxAge;
}
function cookieToken(request) {
  const match = (request.headers.get("Cookie") || "").split(";").map(s => s.trim())
    .find(s => s.startsWith(SESSION_COOKIE + "="));
  const token = match?.slice(SESSION_COOKIE.length + 1) || "";
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : "";
}
async function currentSession(request, db) {
  const token = cookieToken(request);
  if (!token) return null;
  return db.prepare("SELECT email FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await digest(token), Math.floor(Date.now() / 1000)).first();
}
async function newSession(db, email) {
  const token = randomToken();
  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?)")
      .bind(await digest(token), email, now + SESSION_SECONDS),
  ]);
  return sessionCookie(token);
}
async function allowAuthAttempt(request, db, env) {
  const now = Math.floor(Date.now() / 1000);
  const window = Math.floor(now / 900);
  // Use the existing server-side secret as a keyed hash so raw IPs are never stored.
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.TURNSTILE_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const bucket = base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(ip + ":" + window)));
  const row = await db.prepare("INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count")
    .bind(bucket, (window + 2) * 900).first();
  await db.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(now).run();
  return row && row.count <= 20;
}
async function verifyAccountChallenge(token, request, env) {
  if (!token || !env.TURNSTILE_SECRET) return false;
  const form = new FormData();
  form.set("secret", env.TURNSTILE_SECRET);
  form.set("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.set("remoteip", ip);
  const res = await fetch(TURNSTILE_VERIFY_URL, { method: "POST", body: form });
  if (!res.ok) return false;
  const result = await res.json();
  return result.success && result.hostname === "irrig8.ir" && result.action === "account_auth";
}
async function readJson(request, limit) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > limit) throw new Error("Too large");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error("Too large"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function encryptionKeys(db) {
  let row = await db.prepare("SELECT public_jwk, private_jwk FROM encryption_keys WHERE id = 1").first();
  if (row) return row;
  const pair = await crypto.subtle.generateKey({
    name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
  }, true, ["encrypt", "decrypt"]);
  const publicJwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.publicKey));
  const privateJwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  await db.prepare("INSERT OR IGNORE INTO encryption_keys (id, public_jwk, private_jwk) VALUES (1, ?, ?)")
    .bind(publicJwk, privateJwk).run();
  return db.prepare("SELECT public_jwk, private_jwk FROM encryption_keys WHERE id = 1").first();
}

function mergePublication(data, previous) {
  if (!previous?.jobs) return data;
  const old = new Map(previous.jobs.map(job => [job.url?.replace(/\/$/, ""), job]));
  const present = new Set();
  for (const job of data.jobs) {
    const key = job.url?.replace(/\/$/, "");
    present.add(key);
    if (old.get(key)?.added_at) job.added_at = old.get(key).added_at;
  }
  const failed = new Set(data.sources.filter(s => s.error || (s.warning && !s.detail_errors)).map(s => s.name));
  const cutoff = new Date(Date.now() - 7 * 86400000).toISOString();
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran" }).format(new Date());
  for (const [key, job] of old) {
    if (!key || present.has(key) || !failed.has(job.source) || !job.last_seen ||
        job.last_seen <= cutoff || (job.deadline_date && job.deadline_date.slice(0, 10) < today) ||
        job.country === "United States") continue;
    data.jobs.push({ ...job, retained: true });
  }
  return data;
}

let lastPublicationSync = 0;
async function syncPublication(db) {
  let cached = await db.prepare("SELECT digest, payload FROM sealed_cache WHERE id = 1").first();
  if (cached && Date.now() - lastPublicationSync < 60000) return JSON.parse(cached.payload);
  let stage = "fetch";
  try {
    const response = await fetch("https://irrig8.ir/sealed.json?v=" + Date.now(), { redirect: "manual" });
    stage = "fetch-" + response.status;
    if (!response.ok) throw new Error("Publication unavailable");
    stage = "parse-envelope";
    const sealed = await readJson(response, 3000000);
    if (sealed.version !== 1 || typeof sealed.key !== "string" || typeof sealed.iv !== "string" ||
        typeof sealed.ciphertext !== "string") throw new Error("Invalid sealed publication");
    stage = "digest";
    const hash = await digest(JSON.stringify(sealed));
    if (cached?.digest === hash) {
      lastPublicationSync = Date.now();
      return JSON.parse(cached.payload);
    }
    stage = "load-key";
    const keys = await encryptionKeys(db);
    const privateKey = await crypto.subtle.importKey("jwk", JSON.parse(keys.private_jwk),
      { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    stage = "unwrap-key";
    const rawKey = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, privateKey, decode64(sealed.key));
    const aes = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
    stage = "decrypt-payload";
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode64(sealed.iv) }, aes, decode64(sealed.ciphertext));
    stage = "validate-payload";
    const data = JSON.parse(new TextDecoder().decode(plain));
    if (data.schema !== 2 || !Array.isArray(data.jobs) || !Array.isArray(data.sources) ||
        typeof data.updated_at !== "string" || data.jobs.length > 5000) throw new Error("Invalid publication");
    if (cached) mergePublication(data, JSON.parse(cached.payload));
    stage = "save-cache";
    await db.prepare("INSERT INTO sealed_cache (id, digest, payload) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET digest = excluded.digest, payload = excluded.payload")
      .bind(hash, JSON.stringify(data)).run();
    await db.prepare("DELETE FROM publication_health WHERE id = 1").run();
    lastPublicationSync = Date.now();
    return data;
  } catch (error) {
    await db.prepare("INSERT INTO publication_health (id, status) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status")
      .bind(stage + ":" + (error?.name || "Error")).run();
    if (cached) return JSON.parse(cached.payload);
    throw error;
  }
}

async function handleAccess(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const allowed = env.ALLOWED_ORIGIN || "https://irrig8.ir";
  if (url.pathname === "/public-key" && request.method === "GET") {
    if (!env.DB) return reply({ message: "Database unavailable" }, 503);
    await ensureSchema(env.DB);
    const keys = await encryptionKeys(env.DB);
    return reply(JSON.parse(keys.public_jwk), 200);
  }
  if (origin !== allowed) return reply({ message: "Origin not allowed" }, 403);
  if (request.method === "OPTIONS") return reply({}, 204, origin);
  if (!env.DB) return reply({ message: "Account service unavailable" }, 503, origin);
  await ensureSchema(env.DB);
  const path = url.pathname;
  if (request.method === "GET" && path === "/api/session") {
    const session = await currentSession(request, env.DB);
    return reply({ authenticated: !!session }, 200, origin);
  }
  if (request.method === "GET" && path === "/api/jobs") {
    const session = await currentSession(request, env.DB);
    const data = await syncPublication(env.DB);
    if (!session) data.jobs = data.jobs.slice(0, 2);
    return reply({ ...data, authenticated: !!session }, 200, origin);
  }
  if (request.method !== "POST" || !["/api/register", "/api/login", "/api/logout"].includes(path))
    return reply({ message: "Not found" }, 404, origin);
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))
    return reply({ message: "JSON required" }, 415, origin);
  if (path === "/api/logout") {
    const token = cookieToken(request);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(token)).run();
    return reply({ ok: true }, 200, origin, sessionCookie("", 0));
  }
  if (!env.TURNSTILE_SECRET) return reply({ message: "Security check unavailable" }, 503, origin);
  if (!await allowAuthAttempt(request, env.DB, env)) return reply({ message: "Too many attempts. Try again later." }, 429, origin);
  let body;
  try { body = await readJson(request, 4096); } catch { return reply({ message: "Invalid request" }, 400, origin); }
  if (!await verifyAccountChallenge(body.turnstileToken, request, env))
    return reply({ message: "Security check failed. Please try again." }, 403, origin);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 128)
    return reply({ message: "Enter a valid email and a password of 12 to 128 characters." }, 400, origin);
  if (path === "/api/register") {
    const salt = randomToken(16);
    const hash = await passwordHash(password, salt);
    const result = await env.DB.prepare("INSERT OR IGNORE INTO accounts (email, salt, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .bind(email, salt, hash, Math.floor(Date.now() / 1000)).run();
    if (!result.meta.changes) return reply({ message: "Unable to register. Try signing in." }, 409, origin);
  } else {
    const account = await env.DB.prepare("SELECT salt, password_hash FROM accounts WHERE email = ?").bind(email).first();
    const hash = await passwordHash(password, account?.salt || "AAAAAAAAAAAAAAAAAAAAAA");
    if (!account || !equalHash(hash, account.password_hash))
      return reply({ message: "Incorrect email or password." }, 401, origin);
  }
  return reply({ ok: true }, 200, origin, await newSession(env.DB, email));
}

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/") || path === "/public-key") {
      try { return await handleAccess(request, env); }
      catch (error) {
        console.error("Access service failed", error?.name || "Error");
        const origin = request.headers.get("Origin") === (env.ALLOWED_ORIGIN || "https://irrig8.ir")
          ? request.headers.get("Origin") : null;
        return reply({ message: "Service temporarily unavailable." }, 503, origin);
      }
    }
    return scanWorker.fetch(request, env, ctx);
  },
};
