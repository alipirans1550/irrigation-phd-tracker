const API_VERSION = "2022-11-28";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const SITE_COLOR_IDS = new Set(["mist", "linen", "sky", "meadow", "lilac", "blush", "sand", "mint", "lagoon", "pearl", "butter", "apricot", "glacier", "pistachio", "petal", "aqua", "stone", "citrus", "bluebell", "clay"]);
const SITE_PATTERN_IDS = new Set(["grid", "dots", "diagonal", "crosshatch", "rings", "waves", "vertical", "horizontal", "woven", "confetti", "contours", "diamonds", "checker", "sunburst", "hex", "arches", "speckle", "triangles", "cross", "leaf"]);

function responseJson(payload, status, origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Credentials"] = "true";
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

async function dispatchScan(env) {
  if (!env.GITHUB_TOKEN) throw new Error("GitHub token is not configured.");
  const repoPath = `repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}`;
  const workflowPath = encodeURIComponent(env.GITHUB_WORKFLOW);
  const apiRoot = `https://api.github.com/${repoPath}`;
  const headers = githubHeaders(env.GITHUB_TOKEN);
  const runsResponse = await fetch(`${apiRoot}/actions/workflows/${workflowPath}/runs?per_page=10`, { headers });
  if (!runsResponse.ok) throw new Error(`Workflow run lookup returned ${runsResponse.status}.`);
  const runsData = await runsResponse.json();
  const activeRun = (runsData.workflow_runs || []).find((run) => run.status === "queued" || run.status === "in_progress");
  if (activeRun) return { ok: true, alreadyRunning: true, message: "A scan is already running." };

  const dispatchResponse = await fetch(`${apiRoot}/actions/workflows/${workflowPath}/dispatches`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: env.GITHUB_REF || "main" }),
  });
  if (dispatchResponse.status !== 204 && dispatchResponse.status !== 200) {
    throw new Error(`Workflow dispatch returned ${dispatchResponse.status}.`);
  }
  return { ok: true, message: "Scan started." };
}

async function runScheduledScan(env) {
  const result = await dispatchScan(env);
  console.info(result.alreadyRunning ? "Hourly scan skipped; one is already active." : "Hourly scan dispatched to GitHub Actions.");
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

    try {
      const result = await dispatchScan(env);
      return responseJson(result, 202, origin);
    } catch (error) {
      console.error("Manual scan dispatch failed:", error?.message || "Unknown error.");
      return responseJson({ message: "The scan service could not start the workflow. Try again shortly." }, 502, origin);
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
      db.prepare("CREATE TABLE IF NOT EXISTS password_resets (email TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL)"),
      db.prepare("CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at)"),
      db.prepare("CREATE TABLE IF NOT EXISTS rate_limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS encryption_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public_jwk TEXT NOT NULL, private_jwk TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS sealed_cache (id INTEGER PRIMARY KEY CHECK (id = 1), digest TEXT NOT NULL, payload TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS access_grants (email TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS scanner_settings (id INTEGER PRIMARY KEY CHECK (id = 1), config TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS administrator (id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, password_hash TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS account_flags (email TEXT PRIMARY KEY, disabled INTEGER NOT NULL DEFAULT 0)"),
      db.prepare("CREATE TABLE IF NOT EXISTS researcher_cache (cache_key TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS researcher_directory (researcher_id TEXT PRIMARY KEY, profile_url TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL, source_kind TEXT NOT NULL DEFAULT 'seed', updated_at INTEGER NOT NULL)"),
      db.prepare("CREATE INDEX IF NOT EXISTS researcher_directory_profile ON researcher_directory(profile_url)"), db.prepare("CREATE TABLE IF NOT EXISTS researcher_profile_enrichment (researcher_id TEXT PRIMARY KEY, profile_url TEXT NOT NULL, name TEXT NOT NULL, affiliation TEXT NOT NULL, photo_url TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS researcher_directory_meta (id INTEGER PRIMARY KEY CHECK (id = 1), seed_version TEXT NOT NULL DEFAULT '', checked_at INTEGER NOT NULL DEFAULT 0, last_scan_at INTEGER NOT NULL DEFAULT 0, last_scan_count INTEGER NOT NULL DEFAULT 0)"),
      db.prepare("CREATE TABLE IF NOT EXISTS publication_health (id INTEGER PRIMARY KEY CHECK (id = 1), status TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS publication_sync (id INTEGER PRIMARY KEY CHECK (id = 1), checked_at INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS analytics_hourly (hour_start INTEGER NOT NULL, metric TEXT NOT NULL, dimension TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (hour_start, metric, dimension))"),
      db.prepare("CREATE INDEX IF NOT EXISTS analytics_hourly_time ON analytics_hourly(hour_start)"),
      db.prepare("CREATE TABLE IF NOT EXISTS analytics_online (session_hash TEXT PRIMARY KEY, last_seen INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS analytics_config (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 1, retention_days INTEGER NOT NULL DEFAULT 90)"),
      db.prepare("INSERT OR IGNORE INTO analytics_config (id, enabled, retention_days) VALUES (1, 1, 90)"),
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
  return db.prepare("SELECT email FROM sessions WHERE token_hash = ? AND expires_at > ? AND NOT EXISTS (SELECT 1 FROM account_flags f WHERE f.email = sessions.email AND f.disabled = 1)")
    .bind(await digest(token), Math.floor(Date.now() / 1000)).first();
}
async function newSession(db, email, seconds = SESSION_SECONDS) {
  const token = randomToken();
  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?)")
      .bind(await digest(token), email, now + seconds),
  ]);
  return sessionCookie(token, seconds);
}
async function allowAuthAttempt(request, db, env, purpose = "account", limit = 20) {
  const now = Math.floor(Date.now() / 1000);
  const window = Math.floor(now / 900);
  // Use the existing server-side secret as a keyed hash so raw IPs are never stored.
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.TURNSTILE_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const bucket = base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(purpose + ":" + ip + ":" + window)));
  const row = await db.prepare("INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count")
    .bind(bucket, (window + 2) * 900).first();
  await db.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(now).run();
  return row && row.count <= limit;
}
async function verifyAccountChallenge(token, request, env, action = "account_auth") {
  if (!token || !env.TURNSTILE_SECRET) return false;
  const form = new FormData();
  form.set("secret", env.TURNSTILE_SECRET);
  form.set("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.set("remoteip", ip);
  const res = await fetch(TURNSTILE_VERIFY_URL, { method: "POST", body: form });
  if (!res.ok) return false;
  const result = await res.json();
  return result.success && result.hostname === "irrig8.ir" && result.action === action;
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
        job.last_seen <= cutoff || (job.deadline_date && job.deadline_date.slice(0, 10) < today)) continue;
    data.jobs.push({ ...job, retained: true });
  }
  return data;
}

let lastPublicationSync = 0;
async function syncPublication(db) {
  let cached = await db.prepare("SELECT digest, payload FROM sealed_cache WHERE id = 1").first();
  const now = Date.now();
  const durableSync = await db.prepare("SELECT checked_at FROM publication_sync WHERE id = 1").first();
  if (cached && ((durableSync?.checked_at && now - durableSync.checked_at < 60000) || now - lastPublicationSync < 60000))
    return JSON.parse(cached.payload);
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
      lastPublicationSync = now;
      await db.prepare("INSERT INTO publication_sync (id, checked_at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET checked_at = excluded.checked_at")
        .bind(now).run();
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
    await db.prepare("INSERT INTO publication_sync (id, checked_at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET checked_at = excluded.checked_at")
      .bind(now).run();
    await db.prepare("DELETE FROM publication_health WHERE id = 1").run();
    lastPublicationSync = now;
    return data;
  } catch (error) {
    await db.prepare("INSERT INTO publication_health (id, status) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status")
      .bind(stage + ":" + (error?.name || "Error")).run();
    if (cached) return JSON.parse(cached.payload);
    throw error;
  }
}

function attachSavedResearchers(jobs, profiles) {
  if (!Array.isArray(profiles) || !profiles.length) return jobs;
  return jobs.map(job => {
    const additions = profiles.filter(person => person?.jobUrl === job.url && person.name).map(person => {
      const links = {};
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email || "")) links.Email = "mailto:" + person.email;
      for (const [field, label] of [["website", "Website"], ["university", "University"], ["linkedin", "LinkedIn"], ["scholar", "Scholar"]])
        if (/^https:\/\//i.test(person[field] || "")) links[label] = person[field];
      return { name: person.name, affiliation: job.organization || "", confidence: "listed", links };
    });
    return additions.length ? { ...job, professors: [...(Array.isArray(job.professors) ? job.professors : []), ...additions] } : job;
  });
}

const FREE_SECONDS = 30 * 24 * 60 * 60;
async function accessExpiry(db, session) {
  if (!session) return 0;
  if (session.email === ADMIN_ID) return Number.MAX_SAFE_INTEGER;
  const row = await db.prepare("SELECT COALESCE(g.expires_at, a.created_at + ?) AS expires_at FROM accounts a LEFT JOIN access_grants g ON g.email = a.email WHERE a.email = ?")
    .bind(FREE_SECONDS, session.email).first();
  return row?.expires_at || 0;
}
function researchWords(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .match(/[\p{L}\d]+/gu) || [];
}
const DIRECTORY_TOPICS = new Set(["Irrigation", "Water resources", "Drainage", "Drought and heat", "Crop water relations"]);
function directoryPerson(person, id, requireOfficialProfile = true) {
  const name = String(person?.name || "").trim().slice(0, 150);
  const affiliation = String(person?.affiliation || "").trim().slice(0, 240);
  const country = String(person?.country || "").trim().slice(0, 100);
  const role = String(person?.role || "").trim().slice(0, 160);
  const interests = String(person?.interests || person?.summary || "").trim().slice(0, 700);
  const profileUrl = publicListingUrl(person?.profileUrl || person?.profile_url || person?.links?.University || "");
  const sourceUrl = publicListingUrl(person?.sourceUrl || person?.source_url || person?.links?.["Official source"] || "");
  const sourceOffer = publicListingUrl(person?.links?.["Source offer"] || person?.links?.["Official project"] || person?.links?.["Official call"] || "");
  const topics = [...new Set((Array.isArray(person?.topics) ? person.topics : []).filter(topic => DIRECTORY_TOPICS.has(topic)))];
  if (!name || !affiliation || (!country && requireOfficialProfile) || !interests || (!profileUrl && (requireOfficialProfile || !sourceOffer)) || !topics.length) return null;
  const links = { ...(profileUrl ? { University: profileUrl } : {}), ...(sourceOffer ? { "Source offer": sourceOffer } : {}) };
  if (sourceUrl) links["Official source"] = sourceUrl;
  for (const label of ["ORCID", "LinkedIn", "Scholar", "Publication", "Related publication"]) {
    const url = publicListingUrl(person?.links?.[label] || "");
    if (url) links[label] = url;
  }
  const score = Number(person?.matchPercent);
  return {
    id: String(id || person.id || "").slice(0, 180), name, affiliation, country: country || "Not specified", role, interests,
    summary: interests, topics, links,
    email: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(person?.email || "") ? person.email : "",
    avatar: ["male", "female"].includes(person?.avatar) ? person.avatar : "",
    profileIsDirectory: Boolean(person?.profileIsDirectory),
    photoUrl: publicListingUrl(person?.photoUrl || "") || "",
    confidence: person?.confidence === "listed" ? "listed" : "related",
    matchPercent: Number.isFinite(score) ? Math.min(100, Math.max(20, Math.round(score))) : Math.min(90, 60 + topics.length * 6),
    opportunities: Array.isArray(person?.opportunities) ? person.opportunities.slice(0, 30) : [],
  };
}
async function syncResearcherSeed(db) {
  const now = Math.floor(Date.now() / 1000);
  const meta = await db.prepare("SELECT seed_version, checked_at FROM researcher_directory_meta WHERE id = 1").first();
  if (meta?.seed_version && now - Number(meta.checked_at || 0) < 900) return;
  try {
    const response = await fetch("https://irrig8.ir/researchers.json?v=" + now, {
      signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Researcher directory unavailable");
    const raw = await readJson(response, 1500000);
    const version = String(raw.version || "").slice(0, 80);
    if (!version || !Array.isArray(raw.researchers) || raw.researchers.length > 1000) throw new Error("Invalid researcher directory");
    if (version === meta?.seed_version) {
      await db.prepare("UPDATE researcher_directory_meta SET checked_at = ? WHERE id = 1").bind(now).run();
      return;
    }
    const rows = raw.researchers.map(person => {
      const normalized = directoryPerson(person, person?.id);
      return normalized ? { id: "seed:" + normalized.id, profile: normalized, profileUrl: normalized.links.University } : null;
    }).filter(Boolean);
    if (!rows.length) throw new Error("Researcher directory contains no valid records");
    await db.prepare("DELETE FROM researcher_directory WHERE source_kind = 'seed'").run();
    for (let i = 0; i < rows.length; i += 80) {
      await db.batch(rows.slice(i, i + 80).map(row => db.prepare(
        "INSERT OR REPLACE INTO researcher_directory (researcher_id, profile_url, payload, source_kind, updated_at) VALUES (?, ?, ?, 'seed', ?)"
      ).bind(row.id, row.profileUrl, JSON.stringify(row.profile), now)));
    }
    await db.prepare("INSERT INTO researcher_directory_meta (id, seed_version, checked_at, last_scan_at, last_scan_count) VALUES (1, ?, ?, 0, 0) ON CONFLICT(id) DO UPDATE SET seed_version = excluded.seed_version, checked_at = excluded.checked_at")
      .bind(version, now).run();
  } catch (error) {
    console.warn("Researcher seed sync failed:", error?.message || "Unknown error");
  }
}
function mergeDirectoryRows(rows) {
  const merged = new Map();
  for (const row of rows) {
    let item;
    try { item = JSON.parse(row.payload); } catch { continue; }
    const key = researchWords(item.name).join(" ");
    if (!key) continue;
    const existing = merged.get(key);
    if (!existing) { merged.set(key, item); continue; }
    const preferred = row.source_kind === "scan" ? item : existing;
    merged.set(key, {
      ...existing, ...item,
      role: item.role || existing.role,
      interests: item.interests || existing.interests,
      summary: item.summary || existing.summary,
      email: item.email || existing.email,
      photoUrl: item.photoUrl || existing.photoUrl,
      avatar: item.avatar || existing.avatar,
      topics: [...new Set([...(existing.topics || []), ...(item.topics || [])])],
      links: { ...(existing.links || {}), ...(item.links || {}) },
      opportunities: [...new Map([...(existing.opportunities || []), ...(item.opportunities || [])].map(opportunity => [opportunity.url, opportunity])).values()],
      confidence: existing.confidence === "listed" || item.confidence === "listed" ? "listed" : "related",
      affiliation: preferred.affiliation || existing.affiliation,
      country: preferred.country || existing.country,
      matchPercent: Math.max(existing.matchPercent || 0, item.matchPercent || 0),
    });
  }
  return [...merged.values()].sort((a, b) => b.matchPercent - a.matchPercent || a.name.localeCompare(b.name));
}
async function loadProfessorDirectory(db) {
  await syncResearcherSeed(db);
  const [records, meta] = await Promise.all([
    db.prepare("SELECT payload, source_kind FROM researcher_directory WHERE source_kind IN ('seed', 'scan') ORDER BY updated_at DESC LIMIT 5000").all(),
    db.prepare("SELECT last_scan_at, last_scan_count FROM researcher_directory_meta WHERE id = 1").first(),
  ]);
  const enrichmentRows = await db.prepare("SELECT name, affiliation, photo_url, email FROM researcher_profile_enrichment ORDER BY updated_at DESC LIMIT 5000").all(); const enriched = new Map((enrichmentRows.results || []).map(row => [researchWords(row.name).join(" ") + "|" + researchWords(row.affiliation).join(" "), row])); const researchers = mergeDirectoryRows(records.results || []).map(person => { const profile = enriched.get(researchWords(person.name).join(" ") + "|" + researchWords(person.affiliation).join(" ")); return profile ? { ...person, photoUrl: profile.photo_url || person.photoUrl, email: profile.email || person.email } : person; });
  const sourceCount = new Set(researchers.map(person => person.links?.["Official source"] || person.links?.University).filter(Boolean).map(value => {
    try { return new URL(value).hostname; } catch { return value; }
  })).size;
  return { researchers, count: researchers.length, sourceCount,
    lastScanAt: Number(meta?.last_scan_at || 0), lastScanCount: Number(meta?.last_scan_count || 0) };
}
async function saveResearcherProfileEnrichment(db, person, profileUrl, profile) { if (!person?.name || !person?.affiliation) return; const photoUrl = publicListingUrl(profile?.image || "") || ""; const email = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(profile?.email || "") ? profile.email : ""; if (!photoUrl && !email) return; const researcherId = researchWords(person.name).join(" ") + "|" + researchWords(person.affiliation).join(" "); const existing = await db.prepare("SELECT photo_url, email FROM researcher_profile_enrichment WHERE researcher_id = ?").bind(researcherId).first(); await db.prepare("INSERT OR REPLACE INTO researcher_profile_enrichment (researcher_id, profile_url, name, affiliation, photo_url, email, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(researcherId, profileUrl, person.name, person.affiliation, photoUrl || existing?.photo_url || "", email || existing?.email || "", Math.floor(Date.now() / 1000)).run(); } async function saveScannedResearchers(db, people) {
  const now = Math.floor(Date.now() / 1000);
  const rows = [];
  for (const person of people) {
    const normalized = directoryPerson(person, "", false);
    if (!normalized) continue;
    const profileUrl = ["University", "Institution", "Website"].map(label => normalized.links[label]).find(Boolean) || "";
    const key = researchWords(normalized.name).join("-") + "-" + researchWords(normalized.affiliation).slice(0, 3).join("-");
    rows.push({ id: "scan:" + key.slice(0, 150), profileUrl, payload: JSON.stringify(normalized) });
  }
  if (!rows.length) await db.prepare("DELETE FROM researcher_directory WHERE source_kind = 'scan'").run();
  for (let i = 0; i < rows.length; i += 80) {
    const statements = rows.slice(i, i + 80).map(row => db.prepare(
      "INSERT OR REPLACE INTO researcher_directory (researcher_id, profile_url, payload, source_kind, updated_at) VALUES (?, ?, ?, 'scan', ?)"
    ).bind(row.id, row.profileUrl, row.payload, now));
    if (i === 0) statements.unshift(db.prepare("DELETE FROM researcher_directory WHERE source_kind = 'scan'"));
    await db.batch(statements);
  }
  await db.prepare("INSERT INTO researcher_directory_meta (id, seed_version, checked_at, last_scan_at, last_scan_count) VALUES (1, '', ?, ?, ?) ON CONFLICT(id) DO UPDATE SET last_scan_at = excluded.last_scan_at, last_scan_count = excluded.last_scan_count")
    .bind(now, now, rows.length).run();
}
const institutionStop = new Set(["university","université","universitat","universiteit","college","institute","technology","the","of","and","for","at","school","department","national","state"]);
const topicStop = new Set(["phd","doctoral","doctorate","position","positions","studentship","student","research","project","funded","funding","in","of","and","the","for","on","a","an","with","at","to","using","science","university"]);
function researchMatches(items, job) {
  const institution = [...new Set(researchWords(job.organization).filter(w => w.length >= 4 && !institutionStop.has(w)))];
  const topics = [...new Set(researchWords(job.title).filter(w => w.length >= 4 && !topicStop.has(w) && !institution.includes(w)))];
  if (!institution.length || !topics.length) return [];
  const found = new Map();
  for (const work of items || []) {
    const title = (work.title || []).join(" ");
    const words = new Set(researchWords(title));
    const topicHits = topics.filter(w => words.has(w)).length;
    if (!topicHits) continue;
    for (const author of work.author || []) {
      const affiliations = (author.affiliation || []).map(a => a.name || "").filter(Boolean);
      const affiliation = affiliations.find(a => {
        const aw = new Set(researchWords(a));
        const hits = institution.filter(w => aw.has(w)).length;
        return hits >= Math.min(2, institution.length);
      });
      const name = [author.given, author.family].filter(Boolean).join(" ").trim();
      if (!affiliation || !name || name.length > 150) continue;
      const links = {};
      const orcid = String(author.ORCID || "").match(/^https?:\/\/orcid\.org\/(\d{4}-\d{4}-\d{4}-[\dX]{4})$/i);
      if (orcid) links.ORCID = "https://orcid.org/" + orcid[1];
      if (/^10\.\d{4,9}\/[^\s]+$/.test(work.DOI || "")) links.Publication = "https://doi.org/" + work.DOI;
      if (!Object.keys(links).length) continue;
      const key = (orcid?.[1] || name).toLowerCase();
      const score = topicHits + (orcid ? 0.5 : 0);
      if (!found.has(key) || found.get(key).score < score)
        found.set(key, { name, affiliation: affiliation.slice(0, 200), links, score });
    }
  }
  return [...found.values()].sort((a,b) => b.score - a.score)
    .map(({ score, ...person }) => person);
}
function publicProfileLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if ((host === "linkedin.com" || host.endsWith(".linkedin.com")) && /^\/in\/[^/]+\/?$/.test(url.pathname))
      return ["LinkedIn", url.href];
    if (/^(?:scholar\.google\.(?:com|co\.uk))$/.test(host) && url.pathname === "/citations" && url.searchParams.has("user"))
      return ["Scholar", url.href];
  } catch {}
  return null;
}
async function resolveSupervisorProfiles(job) {
  const people = job.professors || [];
  const institution = [...new Set(researchWords(job.organization).filter(w => w.length >= 4 && !institutionStop.has(w)))];
  let complete = true;
  const resolved = await Promise.all(people.map(async person => {
    const result = { ...person, links: { ...person.links } };
    if (!result.links.ORCID) {
      const emailDomain = String(result.links.Email || "").match(/^mailto:[^@]+@([a-z0-9-]+)\./i)?.[1]?.toLowerCase();
      const nameKey = researchWords(person.name).join(" ");
      const endpoint = new URL("https://api.crossref.org/works");
      endpoint.searchParams.set("query.author", person.name);
      endpoint.searchParams.set("rows", "20");
      endpoint.searchParams.set("select", "author");
      try {
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000), headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error("Crossref unavailable");
        const data = await response.json();
        const ids = new Set();
        for (const work of data.message?.items || []) for (const author of work.author || []) {
          if (researchWords([author.given, author.family].filter(Boolean).join(" ")).join(" ") !== nameKey) continue;
          const affiliations = (author.affiliation || []).map(a => new Set(researchWords(a.name)));
          const supported = affiliations.some(words => (emailDomain && words.has(emailDomain)) ||
            (institution.length && institution.filter(w => words.has(w)).length >= Math.min(2, institution.length)));
          const id = String(author.ORCID || "").match(/^https?:\/\/orcid\.org\/(\d{4}-\d{4}-\d{4}-[\dX]{4})$/i)?.[1];
          if (supported && id) ids.add(id);
        }
        if (ids.size === 1) result.links.ORCID = "https://orcid.org/" + [...ids][0];
      } catch { complete = false; }
    }
    const id = String(result.links.ORCID || "").match(/^https:\/\/orcid\.org\/(\d{4}-\d{4}-\d{4}-[\dX]{4})$/i)?.[1];
    if (id) {
      try {
        const response = await fetch("https://pub.orcid.org/v3.0/" + id + "/person", {
          signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" }
        });
        if (!response.ok) throw new Error("ORCID unavailable");
        const record = await response.json();
        for (const entry of record["researcher-urls"]?.["researcher-url"] || []) {
          const link = publicProfileLink(entry.url?.value);
          if (link && !result.links[link[0]]) result.links[link[0]] = link[1];
        }
      } catch { complete = false; }
    }
    return result;
  }));
  return { resolved, complete };
}
// Read only URLs already present in the published listing. Redirects are rejected.
function publicListingUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !host.includes(".") || host.includes(":") || /^\d+(?:\.\d+){3}$/.test(host) ||
        /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host)) return null;
    if (url.hash) return null;
    return url.href;
  } catch { return null; }
}
function listingText(html) {
  return html.replace(/<(script|style|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(?:p|li|h[1-6]|div|section|tr)>|<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ").replace(/&amp;/gi, "&").replace(/&nbsp;/gi, " ")
    .replace(/&(?:rsquo|#8217);/gi, "’").replace(/&(?:apos|#39);/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : " ")
    .split("\n").map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}
function listedNames(line, url) {
  const names = [];
  for (let part of line.split(/\s*,\s*|\s+(?:and|&|y|et)\s+/i)) {
    part = part.replace(/^(?:Professor|Prof\.?|Doctor|Dr\.?)\s+/i, "").trim().replace(/[.:]+$/, "");
    if (!/^(?:[A-ZÀ-Ž][\p{L}’'’-]*\s+){1,4}[A-ZÀ-Ž][\p{L}’'’-]*$/u.test(part)) continue;
    names.push({ name: part, confidence: "listed", links: { "Source offer": url } });
  }
  return names;
}
async function discoverListedSupervisors(job) {
  const urls = [...new Set([job.original_url, job.url].map(publicListingUrl).filter(Boolean))];
  for (const url of urls) {
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { Accept: "text/html" } });
      if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) continue;
      const reader = response.body?.getReader();
      if (!reader) continue;
      const chunks = []; let size = 0, tooLarge = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 1500000) { tooLarge = true; await reader.cancel(); break; }
        chunks.push(value);
      }
      if (tooLarge) continue;
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      const lines = listingText(new TextDecoder().decode(bytes));
      for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(/^(?:PhD |Project |Academic |Research )?Supervisors?\s*:?[ ]*(.*)$/i);
        if (!match) continue;
        const line = match[1] || lines[i + 1] || "";
        const names = listedNames(line, url);
        if (names.length) return names;
      }
    } catch { /* Some listing sites do not permit automated access. */ }
  }
  return [];
}
async function findResearchers(request, env, origin) {
  const session = await currentSession(request, env.DB);
  const data = await syncPublication(env.DB);
  const full = await accessExpiry(env.DB, session) > Math.floor(Date.now() / 1000);
  const visible = full ? data.jobs : data.jobs.slice(0, 2);
  const jobUrl = new URL(request.url).searchParams.get("url");
  const job = visible.find(j => j.url === jobUrl);
  if (!job) return reply({ message: "Position unavailable." }, 404, origin);
  if (!env.TURNSTILE_SECRET || !await allowAuthAttempt(request, env.DB, env, "researchers", 60))
    return reply({ message: "Researcher search is temporarily limited. Try again later." }, 429, origin);
  const hasListedSupervisors = Array.isArray(job.professors) && job.professors.length > 0;
  const key = await digest(JSON.stringify([job.url, job.title, job.organization, hasListedSupervisors ? "profiles-v3" : "discover-v3"]));
  const now = Math.floor(Date.now() / 1000);
  const cache = await env.DB.prepare("SELECT payload FROM researcher_cache WHERE cache_key = ? AND expires_at > ?").bind(key, now).first();
  if (cache) return reply({ researchers: JSON.parse(cache.payload) }, 200, origin);
  const people = hasListedSupervisors ? job.professors : await discoverListedSupervisors(job);
  if (people.length) {
    const { resolved, complete } = await resolveSupervisorProfiles({ ...job, professors: people });
    if (complete) await env.DB.prepare("INSERT OR REPLACE INTO researcher_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)")
      .bind(key, JSON.stringify(resolved), now + 604800).run();
    return reply({ researchers: resolved }, 200, origin);
  }
  return reply({ researchers: [] }, 200, origin);
}

async function findProfessors(request, env, origin) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))
    return reply({ message: "JSON required." }, 415, origin);
  let body;
  try { body = await readJson(request, 4096); }
  catch { return reply({ message: "Invalid search request." }, 400, origin); }
  if (!env.TURNSTILE_SECRET || !await allowAuthAttempt(request, env.DB, env, "professor_search", 20))
    return reply({ message: "Research search is temporarily limited. Try again later." }, 429, origin);
  if (!await verifyAccountChallenge(body.turnstileToken, request, env, "professor_search"))
    return reply({ message: "The security check failed. Please try again." }, 403, origin);

  const session = await currentSession(request, env.DB);
  const full = await accessExpiry(env.DB, session) > Math.floor(Date.now() / 1000);
  const data = await syncPublication(env.DB);
  const settings = await env.DB.prepare("SELECT config FROM scanner_settings WHERE id = 1").first();
  const savedProfiles = settings ? JSON.parse(settings.config).professors || [] : [];
  const jobs = attachSavedResearchers(full ? data.jobs : data.jobs.slice(0, 2), savedProfiles);
  const found = new Map();
  const acceptedLinks = new Set(["University", "Institution", "Website", "ORCID", "LinkedIn", "Scholar", "Publication", "Related publication", "Source offer", "Official project", "Official call"]);
  for (const job of jobs) {
    for (const person of Array.isArray(job.professors) ? job.professors : []) {
      const name = String(person?.name || "").trim().slice(0, 150);
      if (!name) continue;
      const affiliation = String(person.affiliation || job.organization || "").trim().slice(0, 240);
      const key = [researchWords(name).join(" "), researchWords(affiliation).join(" ")].join("|");
      if (!key || key === "|") continue;
      let record = found.get(key);
      if (!record) {
        record = { name, affiliation, role: String(person.title || person.role || "").trim().slice(0, 100),
          confidence: person.confidence || "listed", links: {}, topics: [], opportunities: [], matchPercent: 20,
          photoUrl: publicListingUrl(person.photo_url || person.image_url || "") || "" };
        found.set(key, record);
      }
      if (record.confidence !== "listed" && person.confidence === "listed") record.confidence = "listed";
      if (!record.role && (person.title || person.role)) record.role = String(person.title || person.role).slice(0, 100);
      for (const [label, value] of Object.entries(person.links || {})) {
        if (!acceptedLinks.has(label) || typeof value !== "string" || !/^https:\/\//i.test(value)) continue;
        if (!record.links[label]) record.links[label] = value.slice(0, 1000);
      }
      for (const topic of [...(job.topics || []), ...(job.matched || [])]) {
        const value = String(topic || "").trim().slice(0, 80);
        if (value && !record.topics.includes(value)) record.topics.push(value);
      }
      const score = Number(job.score || 0);
      const match = Number(job.match_percent) || Math.min(100, Math.max(20, 20 + score * 15 + Math.min(20, (job.topics || []).length * 5)));
      record.matchPercent = Math.max(record.matchPercent, match);
      record.interests = [...new Set([...(record.interests ? [record.interests] : []), ...(job.topics || []), ...(job.matched || [])])].join(", ").slice(0, 700);
      if (!record.opportunities.some(item => item.url === job.url)) record.opportunities.push({
        title: String(job.title || "PhD project").slice(0, 300),
        organization: String(job.organization || "").slice(0, 200),
        country: String(job.country || "").slice(0, 100),
        url: String(job.url || ""),
        source: String(job.source || "University listing").slice(0, 120),
        confidence: person.confidence || "listed",
      });
    }
  }
  const researchers = [...found.values()].map(person => ({
    ...person,
    summary: person.interests || person.topics.join(", "),
    topics: person.topics,
    opportunities: person.opportunities.sort((a,b) => a.title.localeCompare(b.title)),
  })).sort((a,b) => b.matchPercent - a.matchPercent || a.name.localeCompare(b.name));
  const sourcesSearched = (data.sources || []).filter(source => source.enabled !== false).length;
  await saveScannedResearchers(env.DB, researchers);
  const directory = await loadProfessorDirectory(env.DB);
  return reply({ ...directory, researchers: directory.researchers, scanCount: researchers.length,
    searchedPositions: jobs.length, sourcesSearched, listingUpdatedAt: data.updated_at || "" }, 200, origin);
}

async function professorProfilePreview(request, env, origin) {
  const requested = new URL(request.url).searchParams.get("url") || "";
  const profileUrl = publicListingUrl(requested);
  if (!profileUrl) return reply({ message: "Official profile is not available." }, 404, origin);
  await syncResearcherSeed(env.DB);
  const personName = new URL(request.url).searchParams.get("name") || "";
  const matches = await env.DB.prepare("SELECT payload FROM researcher_directory WHERE profile_url = ? LIMIT 100").bind(profileUrl).all();
  const allowedProfile = (matches.results || []).map(row => JSON.parse(row.payload)).find(row => row.name === personName);
  if (!allowedProfile) return reply({ message: "Official profile is not available." }, 404, origin);
  if (!await allowAuthAttempt(request, env.DB, env, "professor_image", 220))
    return reply({ message: "Profile lookups are temporarily limited." }, 429, origin);
  const cacheKey = "profile-page-v5:" + await digest(profileUrl + "|" + personName);
  const now = Math.floor(Date.now() / 1000);
  const cached = await env.DB.prepare("SELECT payload FROM researcher_cache WHERE cache_key = ? AND expires_at > ?").bind(cacheKey, now).first();
  if (cached) { const profile = JSON.parse(cached.payload); await saveResearcherProfileEnrichment(env.DB, allowedProfile, profileUrl, profile); return reply(profile, 200, origin); }
  try {
    let profilePageUrl = profileUrl, response = null;
    for (let redirects = 0; redirects <= 3; redirects++) {
      response = await fetch(profilePageUrl, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { Accept: "text/html" } });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get("Location");
      if (!location || redirects === 3) return reply({ profileUrl }, 200, origin);
      const nextUrl = publicListingUrl(new URL(location, profilePageUrl).href);
      if (!nextUrl) return reply({ profileUrl }, 200, origin);
      profilePageUrl = nextUrl;
    }
    if (!response) return reply({ profileUrl }, 200, origin);
    if (!response.ok || !response.headers.get("Content-Type")?.toLowerCase().includes("text/html"))
      return reply({ profileUrl }, 200, origin);
    const reader = response.body?.getReader();
    if (!reader) return reply({ profileUrl }, 200, origin);
    let html = "", size = 0;
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1000000) { await reader.cancel(); return reply({ profileUrl }, 200, origin); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    html = new TextDecoder().decode(bytes);
    const meta = {};
    for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
      const key = tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
      const value = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
      if (key && value && !meta[key]) meta[key] = value;
    }
    const clean = value => listingText(String(value || "").replace(/&quot;/gi, '"').replace(/&#x27;/gi, "'")).join(" ").slice(0, 500);
    const pageTitle = clean(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, " "));
    const description = clean(meta.description || meta["og:description"] || "");
    const words = researchWords(personName).filter(word => word.length > 1);
    const first = words[0], last = words[words.length - 1];
    const matchesName = str => {
      const value = researchWords(String(str || "")).join("");
      return first && last && value.includes(first) && value.includes(last);
    };
    const attribute = (tag, key) => tag.match(new RegExp(String.raw`\b${key}\s*=\s*["']([^"']+)["']`, "i"))?.[1] || "";
    let image = "";
    for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
      const src = attribute(tag, "data-src") || attribute(tag, "src");
      if (!src || !matchesName(attribute(tag, "alt") + " " + attribute(tag, "title") + " " + src)) continue;
      if (/logo|placeholder|default-avatar|sprite/i.test(src)) continue;
      try { image = publicListingUrl(new URL(src.replace(/&amp;/g, "&"), profilePageUrl).href) || ""; } catch {}
      if (image) break;
    }
    if (!image) { const pageNamesPerson = matchesName(pageTitle + " " + meta["og:title"] + " " + meta.title); for (const match of html.matchAll(/<img\b[^>]*>/gi)) { const tag = match[0], index = match.index || 0; const raw = attribute(tag, "data-src") || attribute(tag, "data-original") || attribute(tag, "data-lazy-src") || attribute(tag, "src") || attribute(tag, "data-srcset") || attribute(tag, "srcset"); const imagePath = raw.replace(/&amp;/g, "&").split(",")[0].trim().split(/\s+/)[0]; if (!imagePath || /^data:/i.test(imagePath)) continue; const labels = ["alt", "title", "aria-label", "class", "id", "data-name", "data-title"].map(key => attribute(tag, key)).join(" "); const nearby = listingText(html.slice(Math.max(0, index - 320), Math.min(html.length, index + tag.length + 320))).join(" "); const named = matchesName(labels + " " + imagePath) || matchesName(nearby); const portrait = /portrait|profile|headshot|faculty|staff|person|researcher|avatar|team-member/i.test(labels + " " + imagePath); if (!named && !(pageNamesPerson && portrait)) continue; if (/logo|placeholder|default-avatar|banner|social|favicon|sprite|icon|background/i.test(labels + " " + imagePath)) continue; try { image = publicListingUrl(new URL(imagePath, profilePageUrl).href) || ""; } catch {} if (image) break; } } const rawImage = meta["og:image"] || meta["twitter:image"] || meta.image || "";
    const titleAndDescription = [meta["og:title"], meta.title, meta["og:description"], meta.description].join(" ");
    const looksLikePortrait = /logo|placeholder|default|banner|social|favicon|sprite|icon/i;
    if (!image && rawImage && matchesName(titleAndDescription || pageTitle) && !looksLikePortrait.test(rawImage)) {
      try { image = publicListingUrl(new URL(rawImage, profilePageUrl).href) || ""; } catch {}
    }
    if (!image && rawImage && matchesName(pageTitle) && !looksLikePortrait.test(rawImage)) {
      try { image = publicListingUrl(new URL(rawImage, profilePageUrl).href) || ""; } catch {}
    }
    if (!image) {
      for (const script of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
          const root = JSON.parse(script[1].replace(/&quot;/g, '"').trim());
          const items = Array.isArray(root) ? root : [root, ...(Array.isArray(root?.["@graph"]) ? root["@graph"] : [])];
          const person = items.find(item => item && /person/i.test(String(item["@type"] || "")) && matchesName(item.name));
          const value = typeof person?.image === "string" ? person.image : person?.image?.url || person?.image?.[0]?.url || "";
          if (value && !looksLikePortrait.test(value)) { image = publicListingUrl(new URL(value, profilePageUrl).href) || ""; if (image) break; }
        } catch {}
      }
    }
    if (!image && matchesName(pageTitle)) {
      const profileImage = (html.match(/<img\b[^>]*(?:class|id)\s*=\s*["'][^"']*(?:portrait|profile|faculty|staff|person|headshot)[^"']*["'][^>]*>/gi) || [])
        .map(tag => attribute(tag, "data-src") || attribute(tag, "src")).find(src => src && !looksLikePortrait.test(src));
      if (profileImage) { try { image = publicListingUrl(new URL(profileImage.replace(/&amp;/g, "&"), profilePageUrl).href) || ""; } catch {} }
    }
    let email = allowedProfile.email || "";
    const emailCandidates = [];
    for (const match of html.matchAll(/mailto:([^"'?<>\s]+)/gi)) {
      let addr = match[1].replace(/&amp;.*$/i, "").trim();
      try { addr = decodeURIComponent(addr); } catch {}
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(addr)) continue;
      const local = researchWords(addr.split("@")[0]).join("");
      const surname = words.at(-1) || "", firstName = words[0] || "";
      const score = (surname && local.includes(surname) ? 3 : 0) +
        (firstName && local.includes(firstName) ? 2 : 0) +
        (firstName && local.startsWith(firstName.slice(0, 1)) ? 1 : 0);
      emailCandidates.push({ addr, score });
    }
    for (const match of html.replace(/(?:\[\s*at\s*\]|\(\s*at\s*\)|\s+at\s+)/gi, "@").replace(/(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\s+dot\s+)/gi, ".").replace(/&commat;|&#64;/gi, "@").replace(/&period;|&#46;/gi, ".").matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) { const addr = match[0]; const local = researchWords(addr.split("@")[0]).join(""); const surname = words.at(-1) || "", firstName = words[0] || ""; const score = (surname && local.includes(surname) ? 3 : 0) + (firstName && local.includes(firstName) ? 2 : 0) + (firstName && local.startsWith(firstName.slice(0, 1)) ? 1 : 0); emailCandidates.push({ addr, score }); } const bestEmail = [...emailCandidates].sort((a, b) => b.score - a.score)[0];
    if (!email && bestEmail?.score > 0) email = bestEmail.addr;
    if (!email && matchesName(pageTitle) && emailCandidates.length === 1) email = emailCandidates[0].addr;
    const profileLinks = {};
    for (const anchor of html.matchAll(/<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi)) {
      const raw = (anchor[1] || anchor[2] || anchor[3] || "").replace(/&amp;/gi, "&");
      try {
        const link = publicProfileLink(new URL(raw, profilePageUrl).href);
        if (link && !profileLinks[link[0]]) profileLinks[link[0]] = link[1];
      } catch {}
    }
    const role = (pageTitle + " " + description).match(/\b(?:full|associate|assistant|adjunct|emeritus|distinguished)?\s*(?:professor|lecturer|reader|researcher|scientist|chair)\b/i)?.[0] || "";
    const result = { profileUrl, personName, email, image, pageTitle, description, role, links: profileLinks }; await saveResearcherProfileEnrichment(env.DB, allowedProfile, profileUrl, result);
    await env.DB.prepare("INSERT OR REPLACE INTO researcher_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)")
      .bind(cacheKey, JSON.stringify(result), now + 604800).run();
    return reply(result, 200, origin);
  } catch {
    return reply({ profileUrl }, 200, origin);
  }
}

async function professorPhotoProxy(request, env, origin) {
  const params = new URL(request.url).searchParams;
  const profileUrl = publicListingUrl(params.get("profile") || "");
  const personName = String(params.get("name") || "").trim().slice(0, 150);
  if (!profileUrl || !personName) return reply({ message: "Official profile photo is not available." }, 404, origin);

  const cachedResponse = await caches.default.match(request);
  if (cachedResponse) return cachedResponse;
  await syncResearcherSeed(env.DB);
  const matches = await env.DB.prepare("SELECT payload FROM researcher_directory WHERE profile_url = ? AND source_kind IN ('seed', 'scan') LIMIT 100")
    .bind(profileUrl).all();
  const person = (matches.results || []).map(row => {
    try { return JSON.parse(row.payload); } catch { return null; }
  }).find(row => row?.name === personName);
  if (!person) return reply({ message: "Official profile photo is not available." }, 404, origin);

  let imageUrl = ""; const storedImageUrl = publicListingUrl(person.photoUrl || "");
  if (!imageUrl) {
    const key = "profile-page-v5:" + await digest(profileUrl + "|" + personName);
    const cachedProfile = await env.DB.prepare("SELECT payload FROM researcher_cache WHERE cache_key = ? AND expires_at > ?")
      .bind(key, Math.floor(Date.now() / 1000)).first();
    if (cachedProfile) {
      try {
        const profile = JSON.parse(cachedProfile.payload);
        if (profile.personName === personName) imageUrl = publicListingUrl(profile.image || "");
      } catch {}
    }
  }
  imageUrl = imageUrl || storedImageUrl; if (!imageUrl) return reply({ message: "Official profile photo is not available." }, 404, origin);
  if (!await allowAuthAttempt(request, env.DB, env, "professor_photo_proxy", 180))
    return reply({ message: "Profile photos are temporarily limited." }, 429, origin);

  try {
    let response = null;
    for (let redirects = 0; redirects <= 3; redirects++) {
      response = await fetch(imageUrl, { redirect: "manual", signal: AbortSignal.timeout(8000),
        headers: { Accept: "image/avif,image/webp,image/png,image/jpeg", Referer: profileUrl } });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get("Location");
      if (!location || redirects === 3) return reply({ message: "Official profile photo is not available." }, 404, origin);
      const nextUrl = publicListingUrl(new URL(location, imageUrl).href);
      if (!nextUrl) return reply({ message: "Official profile photo is not available." }, 404, origin);
      imageUrl = nextUrl;
    }
    const contentType = response?.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() || "";
    if (!response?.ok || !/^image\/(?:jpeg|png|webp|avif|gif)$/.test(contentType))
      return reply({ message: "Official profile photo is not available." }, 404, origin);
    const advertisedLength = Number(response.headers.get("Content-Length") || 0);
    if (advertisedLength > 3_000_000) return reply({ message: "Official profile photo is too large." }, 413, origin);
    const reader = response.body?.getReader();
    if (!reader) return reply({ message: "Official profile photo is temporarily unavailable." }, 502, origin);
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 3_000_000) {
        await reader.cancel();
        return reply({ message: "Official profile photo is too large." }, 413, origin);
      }
      chunks.push(value);
    }
    if (!size) return reply({ message: "Official profile photo is temporarily unavailable." }, 502, origin);
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const headers = new Headers({
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400, s-maxage=86400",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
      "Vary": "Origin",
      "Access-Control-Allow-Origin": origin,
    });
    const result = new Response(bytes, { status: 200, headers });
    await caches.default.put(request, result.clone());
    return result;
  } catch {
    return reply({ message: "Official profile photo is temporarily unavailable." }, 502, origin);
  }
}

const ANALYTICS_EVENTS = new Map([
  ["page_view", new Set(["positions", "professors"])],
  ["visit", new Set(["positions", "professors"])],
  ["link_click", new Set(["position", "professor", "navigation", "contact", "external", "internal", "other"])],
  ["search", new Set(["positions", "professors"])],
  ["filter_change", new Set(["positions:country", "positions:topic", "positions:funding", "positions:sort", "positions:scope", "positions:match", "professors:country", "professors:topic", "professors:sort", "professors:scope", "professors:match", "professors:search"])],
  ["app_choice", new Set(["phd", "professors", "profile"])],
  ["position_open", new Set(["positions"])],
  ["professor_profile_open", new Set(["professors"])],
  ["scan_start", new Set(["positions"])],
  ["account_action", new Set(["account_panel", "sign_out"])],
]);

async function recordAnalyticsEvent(request, env, origin) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))
    return reply({ message: "JSON required." }, 415, origin);
  let body;
  try { body = await readJson(request, 2048); } catch { return reply({ message: "Invalid event." }, 400, origin); }
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!/^[A-Za-z0-9_-]{22,64}$/.test(sessionId)) return reply({ message: "Invalid event." }, 400, origin);
  const config = await env.DB.prepare("SELECT enabled FROM analytics_config WHERE id = 1").first();
  if (config?.enabled === 0) return reply({ ok: true, disabled: true }, 200, origin);
  const event = body.event === "heartbeat" ? "heartbeat" : String(body.event || "");
  const dimension = typeof body.dimension === "string" ? body.dimension : "";
  if (event !== "heartbeat" && !ANALYTICS_EVENTS.get(event)?.has(dimension)) return reply({ message: "Unsupported event." }, 400, origin);
  const now = Math.floor(Date.now() / 1000);
  const hash = await digest("irrig8-analytics-session:" + sessionId);
  await env.DB.prepare("INSERT INTO analytics_online (session_hash, last_seen) VALUES (?, ?) ON CONFLICT(session_hash) DO UPDATE SET last_seen = excluded.last_seen")
    .bind(hash, now).run();
  if (event !== "heartbeat") {
    const hour = Math.floor(now / 3600) * 3600;
    await env.DB.prepare("INSERT INTO analytics_hourly (hour_start, metric, dimension, count) VALUES (?, ?, ?, 1) ON CONFLICT(hour_start, metric, dimension) DO UPDATE SET count = count + 1")
      .bind(hour, event, dimension).run();
  }
  if (event === "heartbeat") await env.DB.prepare("DELETE FROM analytics_online WHERE last_seen < ?").bind(now - 180).run();
  return reply({ ok: true }, 202, origin);
}

async function readSiteAnalytics(db, periodValue) {
  const periods = { "24h": 86400, "7d": 604800, "30d": 2592000, "90d": 7776000 };
  const period = periods[periodValue] ? periodValue : "7d";
  const seconds = periods[period];
  const now = Math.floor(Date.now() / 1000);
  const config = await db.prepare("SELECT enabled, retention_days FROM analytics_config WHERE id = 1").first();
  const retentionDays = [7, 30, 90, 180, 365].includes(Number(config?.retention_days)) ? Number(config.retention_days) : 90;
  await db.prepare("DELETE FROM analytics_hourly WHERE hour_start < ?").bind(now - retentionDays * 86400).run();
  await db.prepare("DELETE FROM analytics_online WHERE last_seen < ?").bind(now - 90).run();
  const from = Math.floor((now - seconds) / 3600) * 3600;
  const groupSeconds = seconds <= 86400 ? 3600 : 86400;
  const totalsResult = await db.prepare("SELECT metric, SUM(count) AS total FROM analytics_hourly WHERE hour_start >= ? GROUP BY metric")
    .bind(from).all();
  const totals = Object.fromEntries((totalsResult.results || []).map(row => [row.metric, Number(row.total || 0)]));
  const seriesResult = await db.prepare("SELECT CAST(hour_start / ? AS INTEGER) * ? AS bucket, metric, SUM(count) AS total FROM analytics_hourly WHERE hour_start >= ? GROUP BY bucket, metric ORDER BY bucket")
    .bind(groupSeconds, groupSeconds, from).all();
  const seriesMap = new Map();
  for (const row of seriesResult.results || []) {
    const bucket = Number(row.bucket);
    if (!seriesMap.has(bucket)) seriesMap.set(bucket, { time: bucket, views: 0, visits: 0, clicks: 0 });
    const item = seriesMap.get(bucket);
    if (row.metric === "page_view") item.views += Number(row.total || 0);
    if (row.metric === "visit") item.visits += Number(row.total || 0);
    if (row.metric === "link_click") item.clicks += Number(row.total || 0);
  }
  const breakdownResult = await db.prepare("SELECT metric, dimension, SUM(count) AS total FROM analytics_hourly WHERE hour_start >= ? GROUP BY metric, dimension ORDER BY total DESC LIMIT 40")
    .bind(from).all();
  const online = await db.prepare("SELECT COUNT(*) AS total FROM analytics_online WHERE last_seen >= ?").bind(now - 90).first();
  const rows = breakdownResult.results || [];
  return {
    period, from, now, enabled: config?.enabled !== 0, retentionDays,
    onlineNow: Number(online?.total || 0),
    totals: {
      pageViews: totals.page_view || 0,
      visits: totals.visit || 0,
      linkClicks: totals.link_click || 0,
      searches: totals.search || 0,
      filterChanges: totals.filter_change || 0,
      positionOpens: totals.position_open || 0,
      professorProfileOpens: totals.professor_profile_open || 0,
      scanStarts: totals.scan_start || 0,
      appChoices: totals.app_choice || 0,
    },
    series: [...seriesMap.values()],
    breakdown: rows.filter(row => !["link_click", "heartbeat"].includes(row.metric))
      .map(row => ({ metric: row.metric, dimension: row.dimension, count: Number(row.total || 0) })),
    linkClicks: rows.filter(row => row.metric === "link_click")
      .map(row => ({ dimension: row.dimension, count: Number(row.total || 0) })),
  };
}

async function pruneAnalytics(db) {
  const now = Math.floor(Date.now() / 1000);
  const config = await db.prepare("SELECT retention_days FROM analytics_config WHERE id = 1").first();
  const retentionDays = [7, 30, 90, 180, 365].includes(Number(config?.retention_days)) ? Number(config.retention_days) : 90;
  await db.batch([
    db.prepare("DELETE FROM analytics_online WHERE last_seen < ?").bind(now - 180),
    db.prepare("DELETE FROM analytics_hourly WHERE hour_start < ?").bind(now - retentionDays * 86400),
  ]);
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
  if (request.method === "POST" && path === "/api/analytics/event") return recordAnalyticsEvent(request, env, origin);
  if (request.method === "GET" && path === "/api/researchers") return findResearchers(request, env, origin);
  if (request.method === "GET" && path === "/api/professor-profile") return professorProfilePreview(request, env, origin);
  if (request.method === "GET" && path === "/api/professor-photo") return professorPhotoProxy(request, env, origin);
  if (request.method === "GET" && path === "/api/professors") return reply(await loadProfessorDirectory(env.DB), 200, origin);
  if (request.method === "POST" && path === "/api/professors/search") return findProfessors(request, env, origin);
  if (request.method === "GET" && path === "/api/session") {
    const session = await currentSession(request, env.DB);
    const expires = await accessExpiry(env.DB, session);
    return reply({ authenticated: !!session, admin: session?.email === ADMIN_ID,
      fullAccess: expires > Math.floor(Date.now() / 1000), expiresAt: session?.email === ADMIN_ID ? null : expires }, 200, origin);
  }
  if (request.method === "GET" && path === "/api/jobs") {
    const session = await currentSession(request, env.DB);
    const data = await syncPublication(env.DB);
    const expires = await accessExpiry(env.DB, session);
    const fullAccess = expires > Math.floor(Date.now() / 1000);
    let sourceCounts;
    if (session?.email === ADMIN_ID) {
      const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran" }).format(new Date());
      sourceCounts = Object.create(null);
      for (const job of data.jobs) {
        if (job.deadline_date && job.deadline_date.slice(0, 10) < day) continue;
        const name = job.source || "Original listing";
        sourceCounts[name] = (sourceCounts[name] || 0) + 1;
      }
    }
    if (!fullAccess) data.jobs = data.jobs.slice(0, 2);
    const settings = await env.DB.prepare("SELECT config FROM scanner_settings WHERE id = 1").first();
    const savedConfig = settings ? JSON.parse(settings.config) : null;
    const profiles = savedConfig?.professors || [];
    const siteAppearance = savedConfig?.siteAppearance || null;
    for (const job of data.jobs) {
      const people = profiles.filter(p => p.jobUrl === job.url).map(p => {
        const links = {};
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email || "")) links.Email = "mailto:" + p.email;
        for (const [key, label] of [["website", "Website"], ["university", "University"], ["linkedin", "LinkedIn"], ["scholar", "Scholar"]])
          if (/^https:\/\//i.test(p[key] || "")) links[label] = p[key];
        return { name: p.name, links };
      });
      if (people.length) job.professors = people;
    }
    return reply({ ...data, ...(sourceCounts ? { sourceCounts } : {}), siteAppearance, authenticated: !!session, fullAccess, expiresAt: session?.email === ADMIN_ID ? null : expires }, 200, origin);
  }
  if (path.startsWith("/api/admin/") || path === "/api/contact")
    return handleAdminOrContact(request, env, origin);
  if (request.method !== "POST" || !["/api/register", "/api/login", "/api/logout", "/api/forgot-password", "/api/reset-password"].includes(path))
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
  if (path === "/api/forgot-password") {
    if (!validEmail(email)) return reply({ message: "Enter a valid email." }, 400, origin);
    if (!env.CONTACT_EMAIL) return reply({ message: "Password email delivery is unavailable. Use the contact form below." }, 503, origin);
    const now = Math.floor(Date.now() / 1000);
    const account = await env.DB.prepare("SELECT email FROM accounts WHERE email = ?").bind(email).first();
    const flag = await env.DB.prepare("SELECT disabled FROM account_flags WHERE email = ?").bind(email).first();
    const existing = await env.DB.prepare("SELECT expires_at FROM password_resets WHERE email = ?").bind(email).first();
    if (account && !flag?.disabled && (!existing || existing.expires_at < now + 900)) {
      const token = randomToken(), hash = await digest(token);
      await env.DB.prepare("INSERT INTO password_resets (email, token_hash, expires_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at")
        .bind(email, hash, now + 1200).run();
      try {
        await env.CONTACT_EMAIL.send({ to: email, from: "contact@irrig8.ir", subject: "Reset your Irrig8 password",
          text: "Use this link within 20 minutes to reset your password:\nhttps://irrig8.ir/#reset=" + token + "\nIf you did not request this, ignore this email." });
      } catch {
        await env.DB.prepare("DELETE FROM password_resets WHERE token_hash = ?").bind(hash).run();
        return reply({ message: "Password email could not be delivered. Use the contact form below." }, 502, origin);
      }
    }
    return reply({ ok: true }, 200, origin);
  }
  if (path === "/api/reset-password") {
    if (typeof body.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.token) || !validUserPassword(password))
      return reply({ message: "Invalid reset link or password." }, 400, origin);
    const hash = await digest(body.token), now = Math.floor(Date.now() / 1000), salt = randomToken(16);
    const result = await env.DB.batch([
      env.DB.prepare("UPDATE accounts SET salt = ?, password_hash = ? WHERE email = (SELECT email FROM password_resets WHERE token_hash = ? AND expires_at > ?)")
        .bind(salt, await passwordHash(password, salt), hash, now),
      env.DB.prepare("DELETE FROM sessions WHERE email = (SELECT email FROM password_resets WHERE token_hash = ? AND expires_at > ?)").bind(hash, now),
      env.DB.prepare("DELETE FROM password_resets WHERE token_hash = ?").bind(hash),
    ]);
    if (!result[0].meta.changes) return reply({ message: "This reset link has expired or was already used." }, 400, origin);
    return reply({ ok: true }, 200, origin, sessionCookie("", 0));
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !validUserPassword(password))
    return reply({ message: "Enter a valid email and a password of 1 to 128 characters." }, 400, origin);
  if (path === "/api/register") {
    const salt = randomToken(16);
    const hash = await passwordHash(password, salt);
    const result = await env.DB.prepare("INSERT OR IGNORE INTO accounts (email, salt, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .bind(email, salt, hash, Math.floor(Date.now() / 1000)).run();
    if (!result.meta.changes) return reply({ message: "Unable to register. Try signing in." }, 409, origin);
  } else {
    const account = await env.DB.prepare("SELECT salt, password_hash FROM accounts WHERE email = ?").bind(email).first();
    const hash = await passwordHash(password, account?.salt || "AAAAAAAAAAAAAAAAAAAAAA");
    const flag = await env.DB.prepare("SELECT disabled FROM account_flags WHERE email = ?").bind(email).first();
    if (!account || flag?.disabled || !equalHash(hash, account.password_hash))
      return reply({ message: "Incorrect email or password." }, 401, origin);
  }
  return reply({ ok: true }, 200, origin, await newSession(env.DB, email));
}

// Administrative access is separate from public accounts. The initial password is
// supplied as a Worker secret and is only used until the first successful login.
const ADMIN_ID = "__admin__";
const ADMIN_SESSION_SECONDS = 8 * 60 * 60;
function validEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function validUserPassword(password) {
  return typeof password === "string" && password.length >= 1 && password.length <= 128;
}
function validNewPassword(password) {
  return typeof password === "string" && password.length >= 12 && password.length <= 128;
}
async function adminPasswordMatches(password, row) {
  return !!row && equalHash(await passwordHash(password, row.salt), row.password_hash);
}
async function handleAdminOrContact(request, env, origin) {
  const db = env.DB;
  const path = new URL(request.url).pathname;
  const session = await currentSession(request, db);
  const isAdmin = session?.email === ADMIN_ID;
  if (path === "/api/admin/analytics" && request.method === "GET") {
    if (!isAdmin) return reply({ message: "Administrator sign-in required." }, 401, origin);
    const period = new URL(request.url).searchParams.get("period") || "7d";
    return reply(await readSiteAnalytics(db, period), 200, origin);
  }
  if (path === "/api/admin/config" && request.method === "GET") {
    if (!isAdmin) return reply({ message: "Administrator sign-in required." }, 401, origin);
    const row = await db.prepare("SELECT config FROM scanner_settings WHERE id = 1").first();
    return reply({ config: row ? JSON.parse(row.config) : null }, 200, origin);
  }
  if (path === "/api/admin/users" && request.method === "GET") {
    if (!isAdmin) return reply({ message: "Administrator sign-in required." }, 401, origin);
    const result = await db.prepare("SELECT a.email, a.created_at, COALESCE(f.disabled, 0) AS disabled, COALESCE(g.expires_at, a.created_at + 2592000) AS expires_at FROM accounts a LEFT JOIN account_flags f ON f.email = a.email LEFT JOIN access_grants g ON g.email = a.email ORDER BY a.created_at DESC").all();
    return reply({ users: result.results || [] }, 200, origin);
  }
  if (request.method !== "POST" || !request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))
    return reply({ message: "JSON POST required." }, 405, origin);
  let body;
  try { body = await readJson(request, ["/api/admin/config", "/api/admin/appearance"].includes(path) ? 65536 : 8192); } catch { return reply({ message: "Invalid request." }, 400, origin); }
  if (path === "/api/contact") {
    if (!env.CONTACT_EMAIL || !env.CONTACT_TO) return reply({ message: "Message delivery is not configured yet." }, 503, origin);
    if (!await allowAuthAttempt(request, db, env, "contact", 5)) return reply({ message: "Too many attempts. Try again later." }, 429, origin);
    if (!await verifyAccountChallenge(body.turnstileToken, request, env, "contact"))
      return reply({ message: "Security check failed. Please try again." }, 403, origin);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!validEmail(email) || message.length > 4000) return reply({ message: "Enter a valid email and a message of at most 4000 characters." }, 400, origin);
    try {
      await env.CONTACT_EMAIL.send({
        to: env.CONTACT_TO, from: "contact@irrig8.ir", replyTo: email,
        subject: "Irrig8 website message",
        text: "Visitor email: " + email + "\n\n" + (message || "(No message text provided.)"),
      });
    } catch { return reply({ message: "Message could not be delivered. Please try again later." }, 502, origin); }
    return reply({ ok: true }, 200, origin);
  }
  if (path === "/api/admin/login") {
    if (!env.TURNSTILE_SECRET || !await allowAuthAttempt(request, db, env, "admin", 10))
      return reply({ message: "Sign-in temporarily unavailable." }, 429, origin);
    if (!await verifyAccountChallenge(body.turnstileToken, request, env))
      return reply({ message: "Security check failed." }, 403, origin);
    const password = typeof body.password === "string" ? body.password : "";
    if (body.username !== "Admin" || !password || password.length > 128)
      return reply({ message: "Incorrect administrator credentials." }, 401, origin);
    let row = await db.prepare("SELECT salt, password_hash FROM administrator WHERE id = 1").first();
    if (!row && env.ADMIN_INITIAL_PASSWORD) {
      if (!equalHash(await digest(password), await digest(env.ADMIN_INITIAL_PASSWORD)))
        return reply({ message: "Incorrect administrator credentials." }, 401, origin);
      const salt = randomToken(16);
      await db.prepare("INSERT OR IGNORE INTO administrator (id, salt, password_hash) VALUES (1, ?, ?)")
        .bind(salt, await passwordHash(password, salt)).run();
      row = await db.prepare("SELECT salt, password_hash FROM administrator WHERE id = 1").first();
    }
    if (!await adminPasswordMatches(password, row)) return reply({ message: "Incorrect administrator credentials or setup incomplete." }, 401, origin);
    return reply({ ok: true, admin: true }, 200, origin, await newSession(db, ADMIN_ID, ADMIN_SESSION_SECONDS));
  }
  if (!isAdmin) return reply({ message: "Administrator sign-in required." }, 401, origin);
  if (path === "/api/admin/analytics/settings") {
    const retentionDays = Number(body.retentionDays);
    if (typeof body.enabled !== "boolean" || ![7, 30, 90, 180, 365].includes(retentionDays))
      return reply({ message: "Choose a valid analytics setting." }, 400, origin);
    await db.prepare("INSERT INTO analytics_config (id, enabled, retention_days) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, retention_days = excluded.retention_days")
      .bind(body.enabled ? 1 : 0, retentionDays).run();
    await db.prepare("DELETE FROM analytics_hourly WHERE hour_start < ?").bind(Math.floor(Date.now() / 1000) - retentionDays * 86400).run();
    return reply({ ok: true, enabled: body.enabled, retentionDays }, 200, origin);
  }
  if (path === "/api/admin/appearance") {
    const appearance = body.siteAppearance;
    if (!appearance || !(appearance.color === "default" || SITE_COLOR_IDS.has(appearance.color)) ||
        !(appearance.pattern === "default" || SITE_PATTERN_IDS.has(appearance.pattern)))
      return reply({ message: "Choose a valid background color and pattern." }, 400, origin);
    const row = await db.prepare("SELECT config FROM scanner_settings WHERE id = 1").first();
    let config = row ? JSON.parse(row.config) : body.initialConfig;
    if (!config || !Array.isArray(config.sources) || config.sources.length > 150 ||
        !Array.isArray(config.keywords) || config.keywords.length > 100)
      config = { sources: [], keywords: [], sourcePackVersion: 4 };
    config.siteAppearance = appearance;
    await db.prepare("INSERT INTO scanner_settings (id, config) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config")
      .bind(JSON.stringify(config)).run();
    return reply({ ok: true, siteAppearance: appearance }, 200, origin);
  }
  if (path === "/api/admin/config") {
    const config = body.config;
    if (!config || !Array.isArray(config.sources) || config.sources.length > 150 ||
        !Array.isArray(config.keywords) || config.keywords.length > 100)
      return reply({ message: "Invalid scanner configuration." }, 400, origin);
    const urls = new Set();
    for (const source of config.sources) {
      let url;
      try { url = new URL(source.url); } catch { return reply({ message: "Invalid source URL." }, 400, origin); }
      if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") ||
          /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2[0-9]|3[01])\.)/i.test(url.hostname) ||
          url.hostname.includes(":") || typeof source.name !== "string" || !source.name.trim() || source.name.length > 100 ||
          urls.has(url.href)) return reply({ message: "Use unique public HTTPS sources with names." }, 400, origin);
      urls.add(url.href);
    }
    if (config.keywords.some(k => typeof k !== "string" || !k.trim() || k.length > 80))
      return reply({ message: "Invalid keyword." }, 400, origin);
    if (config.professors && (!Array.isArray(config.professors) || config.professors.length > 500 ||
        config.professors.some(p => !p || typeof p.name !== "string" || p.name.length > 120 ||
          typeof p.jobUrl !== "string" || !/^https:\/\//i.test(p.jobUrl) ||
          ["email", "website", "university", "linkedin", "scholar"].some(k => p[k] && (typeof p[k] !== "string" || p[k].length > 500)))))
      return reply({ message: "Invalid researcher details." }, 400, origin);
    await db.prepare("INSERT INTO scanner_settings (id, config) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config")
      .bind(JSON.stringify(config)).run();
    if (!env.GITHUB_TOKEN) return reply({ ok: true, queued: false }, 200, origin);
    try {
      const repo = "repos/" + encodeURIComponent(env.GITHUB_OWNER) + "/" + encodeURIComponent(env.GITHUB_REPO);
      const workflow = encodeURIComponent(env.GITHUB_WORKFLOW);
      const dispatch = await fetch("https://api.github.com/" + repo + "/actions/workflows/" + workflow + "/dispatches", {
        method: "POST", headers: { ...githubHeaders(env.GITHUB_TOKEN), "Content-Type": "application/json" },
        body: JSON.stringify({ ref: env.GITHUB_REF || "main", inputs: {
          scanner_config: JSON.stringify({ sources: config.sources, keywords: config.keywords, sourcePackVersion: config.sourcePackVersion || 1 })
        } }),
      });
      return reply({ ok: true, queued: dispatch.ok }, 200, origin);
    } catch { return reply({ ok: true, queued: false }, 200, origin); }
  }
  if (path === "/api/admin/password") {
    if (!validNewPassword(body.password) || typeof body.currentPassword !== "string" || body.currentPassword.length > 128)
      return reply({ message: "Enter the current password and a new password of 12 to 128 characters." }, 400, origin);
    const row = await db.prepare("SELECT salt, password_hash FROM administrator WHERE id = 1").first();
    if (!await adminPasswordMatches(body.currentPassword, row)) return reply({ message: "Current password is incorrect." }, 401, origin);
    const salt = randomToken(16);
    await db.batch([
      db.prepare("UPDATE administrator SET salt = ?, password_hash = ? WHERE id = 1").bind(salt, await passwordHash(body.password, salt)),
      db.prepare("DELETE FROM sessions WHERE email = ?").bind(ADMIN_ID),
    ]);
    return reply({ ok: true, admin: true }, 200, origin, await newSession(db, ADMIN_ID, ADMIN_SESSION_SECONDS));
  }
  if (["/api/admin/user-password", "/api/admin/user-status", "/api/admin/user-delete", "/api/admin/user-extend"].includes(path)) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!validEmail(email)) return reply({ message: "Invalid email." }, 400, origin);
    const user = await db.prepare("SELECT email FROM accounts WHERE email = ?").bind(email).first();
    if (!user) return reply({ message: "User not found." }, 404, origin);
    if (path === "/api/admin/user-delete") {
      await db.batch([
        db.prepare("DELETE FROM sessions WHERE email = ?").bind(email),
        db.prepare("DELETE FROM account_flags WHERE email = ?").bind(email),
        db.prepare("DELETE FROM access_grants WHERE email = ?").bind(email),
        db.prepare("DELETE FROM accounts WHERE email = ?").bind(email),
      ]);
    } else if (path === "/api/admin/user-extend") {
      if (!Number.isInteger(body.days) || body.days < 1 || body.days > 365)
        return reply({ message: "Choose 1 to 365 days." }, 400, origin);
      const current = await db.prepare("SELECT COALESCE(g.expires_at, a.created_at + 2592000) AS expires_at FROM accounts a LEFT JOIN access_grants g ON g.email = a.email WHERE a.email = ?").bind(email).first();
      const expires = Math.max(current?.expires_at || 0, Math.floor(Date.now() / 1000)) + body.days * 86400;
      await db.prepare("INSERT INTO access_grants (email, expires_at) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET expires_at = excluded.expires_at").bind(email, expires).run();
    } else if (path === "/api/admin/user-password") {
      if (!validUserPassword(body.password)) return reply({ message: "New password must be 1 to 128 characters." }, 400, origin);
      const salt = randomToken(16);
      await db.batch([
        db.prepare("UPDATE accounts SET salt = ?, password_hash = ? WHERE email = ?").bind(salt, await passwordHash(body.password, salt), email),
        db.prepare("DELETE FROM sessions WHERE email = ?").bind(email),
      ]);
    } else {
      if (typeof body.disabled !== "boolean") return reply({ message: "Invalid status." }, 400, origin);
      await db.batch([
        db.prepare("INSERT INTO account_flags (email, disabled) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET disabled = excluded.disabled").bind(email, body.disabled ? 1 : 0),
        db.prepare("DELETE FROM sessions WHERE email = ?").bind(email),
      ]);
    }
    return reply({ ok: true }, 200, origin);
  }
  return reply({ message: "Not found." }, 404, origin);
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runScheduledScan(env).catch((error) => {
      console.error("Hourly scan dispatch failed:", error?.message || "Unknown error.");
      throw error;
    }));
    if (env.DB) ctx.waitUntil(ensureSchema(env.DB).then(() => pruneAnalytics(env.DB)).catch(error => {
      console.warn("Analytics cleanup failed:", error?.message || "Unknown error.");
    }));
  },
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === "/scan") {
      const origin = request.headers.get("Origin");
      const allowed = env.ALLOWED_ORIGIN || "https://irrig8.ir";
      if (origin !== allowed) return responseJson({ message: "Origin not allowed." }, 403);
      if (request.method === "OPTIONS") return responseJson({}, 204, origin);
      if (!env.DB) return responseJson({ message: "Unavailable." }, 503, origin);
      await ensureSchema(env.DB);
      if ((await currentSession(request, env.DB))?.email !== ADMIN_ID)
        return responseJson({ message: "Administrator sign-in required." }, 401, origin);
      return scanWorker.fetch(request, env, ctx);
    }
    if (path === "/scanner-config" && request.method === "GET") {
      try {
        if (!env.DB) return reply({ message: "Unavailable" }, 503);
        await ensureSchema(env.DB);
        const row = await env.DB.prepare("SELECT config FROM scanner_settings WHERE id = 1").first();
        return row ? new Response(JSON.stringify({ sources: JSON.parse(row.config).sources, keywords: JSON.parse(row.config).keywords }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } })
          : reply({ message: "Default configuration" }, 404);
      } catch { return reply({ message: "Unavailable" }, 503); }
    }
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
