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

export default {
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
