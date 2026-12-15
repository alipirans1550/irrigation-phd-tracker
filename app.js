const DATA_URL = "jobs.json";
const SOURCES_URL = "sources.json";
const SOURCE_DRAFT_KEY = "irrigation-phd-finder-source-draft-v1";
const SCAN_CONFIG = window.TRACKER_SCAN_CONFIG || {};
const state = { jobs: [], sources: [], registry: [], draftSources: [], search: "", topic: "", funding: "", sort: "relevance", scope: "all", updatedAt: "" };

const $ = (id) => document.getElementById(id);

function safeDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDate(value, options = { year: "numeric", month: "short", day: "numeric" }) {
  const date = safeDate(value);
  return date ? new Intl.DateTimeFormat(undefined, options).format(date) : "Not stated";
}

const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran" });

function isOpen(job) {
  // A date-only deadline includes its full calendar day.
  const day = calendar.format(new Date());
  return !job.deadline_date || job.deadline_date.slice(0, 10) >= day;
}

function searchable(text) {
  return String(text).toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\d]+/gu, " ").trim();
}

function matchingJobs() {
  const query = searchable(state.search).split(/\s+/);
  const jobs = state.jobs.filter((job) => {
    if (!isOpen(job)) return false;
    const priority = job.score >= 3;
    if (state.scope === "priority" && !priority || state.scope === "related" && priority) return false;
    const text = searchable([job.title, job.organization, job.country, job.summary, job.source, job.access,
      "PhD doctoral", ...(job.topics || []), ...(job.matched || [])].join(" "));
    if (!query.every((word) => text.includes(word))) return false;
    if (state.topic && !(job.topics || []).includes(state.topic)) return false;
    const unknown = !job.funding || job.funding === "Not stated";
    if (state.funding === "unknown") return unknown;
    if (state.funding === "funded") return !unknown && !/self-funded|no funding/i.test(job.funding);
    return true;
  });
  const byDeadline = (a,b) => (a.deadline_date || "9999").localeCompare(b.deadline_date || "9999");
  if (state.sort === "deadline") return jobs.sort(byDeadline);
  if (state.sort === "title") return jobs.sort((a,b) => a.title.localeCompare(b.title));
  if (state.sort === "added") return jobs.sort((a,b) =>
    (b.added_at || "").localeCompare(a.added_at || "") || (b.score || 0) - (a.score || 0) || byDeadline(a,b));
  if (state.sort === "newest") return jobs.sort((a,b) => (b.posted_at || "").localeCompare(a.posted_at || ""));
  return jobs.sort((a,b) => (b.score || 0) - (a.score || 0) || byDeadline(a,b));
}

function makeTag(text, extra = "") {
  const tag = document.createElement("span");
  tag.className = `tag ${extra}`.trim();
  tag.textContent = text;
  return tag;
}

function renderJob(job) {
  const card = document.createElement("article");
  card.className = "job-card";

  const top = document.createElement("div");
  top.className = "job-topline";
  const copy = document.createElement("div");
  const organization = document.createElement("p");
  organization.className = "job-org";
  organization.textContent = [job.organization, job.country].filter(Boolean).join(" · ") || "Institution details on source page";
  const title = document.createElement("h3");
  title.className = "job-title";
  const titleLink = document.createElement("a");
  titleLink.href = job.url;
  titleLink.target = "_blank";
  titleLink.rel = "noopener noreferrer";
  titleLink.textContent = job.title || "Untitled PhD position";
  title.append(titleLink);
  copy.append(organization, title);
  const date = document.createElement("div");
  date.className = "job-date";
  date.append("Deadline");
  const dateValue = document.createElement("strong");
  dateValue.textContent = job.deadline_date ? formatDate(job.deadline_date.slice(0, 10), {year: "numeric", month: "short", day: "numeric", timeZone: "UTC"}) : (job.deadline_text || "Not stated");
  date.append(dateValue);
  top.append(copy, date);

  const summary = document.createElement("p");
  summary.className = "job-summary";
  summary.textContent = job.matched?.length ? "Matched on " + job.matched.join(" · ") : job.summary || "";
  summary.hidden = !summary.textContent;

  const tags = document.createElement("div");
  tags.className = "job-tags";
  if (job.score) tags.append(makeTag(job.score >= 3 ? "Close match" : "Related field", job.score >= 3 ? "priority" : ""));
  (job.topics || []).forEach((topic) => tags.append(makeTag(topic)));
  if (job.access) tags.append(makeTag(job.access));
  if (job.retained) tags.append(makeTag("Earlier scan · verify availability", "funding"));
  tags.append(makeTag(job.funding || "Funding not stated", "funding"));

  const bottom = document.createElement("div");
  bottom.className = "job-bottomline";
  const source = document.createElement("span");
  source.className = "job-source";
  source.textContent = `Source: ${job.source || "Original listing"}${job.posted_at ? ` · Posted ${formatDate(job.posted_at)}` : ""}`;
  const link = document.createElement("a");
  link.className = "view-link";
  link.href = job.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "View listing ↗";
  if (job.original_url && /^https:\/\//.test(job.original_url) && job.original_url !== job.url) {
    const original = document.createElement("a");
    original.textContent = "Original posting ↗";
    original.href = job.original_url;
    original.target = "_blank";
    original.rel = "noopener noreferrer";
    original.className = "view-link";
    source.append(" · ", original);
  }
  bottom.append(source, link);
  const supervisors = document.createElement("div");
  supervisors.className = "supervisor-links";
  const entries = Array.isArray(job.professors) ? job.professors : [];
  for (const person of entries) {
    if (!person || !person.name) continue;
    const name = document.createElement("span");
    name.textContent = person.name;
    supervisors.append(name);
    for (const [label, url] of Object.entries(person.links || {})) {
      if (!/^(https:\/\/|mailto:)/i.test(url)) continue;
      const a = document.createElement("a");
      a.href = url; a.textContent = label; a.target = "_blank"; a.rel = "noopener noreferrer";
      supervisors.append(a);
    }
  }
  if (!entries.length) {
    const a = document.createElement("a");
    a.href = "https://scholar.google.com/scholar?q=" + encodeURIComponent([job.organization, job.title].filter(Boolean).join(" "));
    a.textContent = "Find related researchers ↗"; a.target = "_blank"; a.rel = "noopener noreferrer";
    supervisors.append(a);
    const site = document.createElement("a");
    site.href = "https://www.google.com/search?q=" + encodeURIComponent([job.organization, "faculty irrigation water research"].filter(Boolean).join(" "));
    site.textContent = "Find faculty profiles ↗"; site.target = "_blank"; site.rel = "noopener noreferrer";
    supervisors.append(site);
  }
  card.append(top, summary, tags, supervisors, bottom);
  return card;
}

function render() {
  const jobs = matchingJobs();
  const list = $("job-list");
  list.replaceChildren(...jobs.map(renderJob));
  $("result-count").textContent = String(jobs.length);
  $("open-count").textContent = String(jobs.filter((job) => job.deadline_date).length);
  $("source-count").textContent = [state.sources.filter(s => s.enabled && !s.error && s.entries_checked > 0).length, state.sources.filter(s => s.enabled).length].join(" / ");
  $("empty-state").hidden = jobs.length > 0;
  const hasOpen = state.jobs.some(isOpen);
  $("empty-title").textContent = hasOpen && !jobs.length ? "No positions match these filters" : "No matching positions yet";
  $("empty-message").textContent = hasOpen && !jobs.length
    ? "Try a different search or clear one of the filters."
    : "The tracker checks public job pages and feeds every hour. Check back after the next scan.";
}

function renderUpdateStatus(data) {
  const label = $("last-updated");
  label.textContent = data.updated_at
    ? `Last scan: ${formatDate(data.updated_at, { hour: "numeric", minute: "2-digit", day: "numeric", month: "short", timeZoneName: "short" })}`
    : "The first automatic scan will run after setup";
  const errors = (data.sources || []).filter((source) => source.enabled && source.error);
  const note = $("status-note");
  const empty = state.sources.filter(s => s.enabled && !s.error && !s.entries_checked && !s.closed);
  const partial = state.sources.filter(s => s.enabled && s.entries_checked && s.warning);
  const parts = [];
  if (errors.length) parts.push(errors.length + " unavailable");
  if (empty.length) parts.push(empty.length + " with no readable entries");
  if (partial.length) parts.push(partial.length + " partially read");
  note.hidden = !parts.length;
  note.textContent = "Source coverage · " + parts.join(" · ") + ". See individual sources below.";
}

async function loadData() {
  try {
    let data;
    let privateServiceAvailable = false;
    try {
      const response = await fetch("https://scan.irrig8.ir/api/jobs", { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error("Private listing service unavailable");
      data = await response.json();
      privateServiceAvailable = true;
    } catch {
      const response = await fetch(`${DATA_URL}?v=${Date.now()}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Listing data is not available yet");
      data = await response.json();
      data.jobs = Array.isArray(data.jobs) ? data.jobs.slice(0, 2) : [];
    }
    state.jobs = Array.isArray(data.jobs) ? data.jobs : [];
    state.sources = Array.isArray(data.sources) ? data.sources : [];
    state.updatedAt = data.updated_at || "";
    renderUpdateStatus(data);
    if (data.authenticated && !data.fullAccess) {
      $("status-note").hidden = false;
      $("status-note").textContent = "Your full access has expired. Contact the administrator to renew.";
    }
    if (!privateServiceAvailable) {
      $("status-note").hidden = false;
      $("status-note").textContent = "Full listing service is temporarily unavailable. Showing the public preview.";
    }
  } catch (error) {
    state.jobs = [];
    state.sources = [];
    state.updatedAt = "";
    $("last-updated").textContent = "Waiting for the first successful scan";
    $("status-note").hidden = false;
    $("status-note").textContent = "The site is online, but its listing data has not been published yet. Check the repository’s Actions tab after setup.";
  }
  render();
}

let turnstileScriptPromise = null;
let turnstileWidgetId = null;
let manualScanBusy = false;
let manualScanBaseline = "";

function setManualScanStatus(message, isError = false) {
  const status = $("manual-scan-status");
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function finishManualScan(message, isError = false) {
  manualScanBusy = false;
  $("manual-scan").removeAttribute("aria-disabled");
  $("manual-scan").classList.remove("is-busy");
  if (turnstileWidgetId !== null && window.turnstile) {
    window.turnstile.remove(turnstileWidgetId);
    turnstileWidgetId = null;
  }
  setManualScanStatus(message, isError);
}

async function waitForListingRefresh(baseline) {
  const started = Date.now();
  const maxWait = 8 * 60 * 1000;
  while (Date.now() - started < maxWait) {
    await new Promise((resolve) => setTimeout(resolve, 12000));
    try {
      const response = await fetch(`${DATA_URL}?v=${Date.now()}`, { cache: "no-store" });
      if (!response.ok) continue;
      const data = await response.json();
      if (data.updated_at && data.updated_at !== baseline) {
        await loadData();
        finishManualScan("Listings refreshed successfully.");
        return;
      }
    } catch { /* Keep waiting while the workflow runs. */ }
  }
  finishManualScan("The scan is taking longer than expected. Check the listings again in a few minutes.", true);
}

async function dispatchManualScan(turnstileToken) {
  try {
    const response = await fetch(SCAN_CONFIG.endpoint, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ turnstileToken }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Could not start the scan. Please try again shortly.");
    setManualScanStatus(result.alreadyRunning
      ? "A scan is already running. Waiting for its listings to publish…"
      : "Scan started. Waiting for the new listings to publish…");
    await waitForListingRefresh(manualScanBaseline);
  } catch (error) {
    finishManualScan(error.message || "Could not start the scan. Please try again shortly.", true);
  }
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    window.irrig8TurnstileLoaded = () => {
      delete window.irrig8TurnstileLoaded;
      resolve();
    };
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=irrig8TurnstileLoaded";
    script.onerror = () => {
      delete window.irrig8TurnstileLoaded;
      script.remove();
      turnstileScriptPromise = null;
      reject(new Error("The security check could not load. Please try again."));
    };
    document.head.append(script);
  });
  return turnstileScriptPromise;
}

async function startManualScan(event) {
  if (!SCAN_CONFIG.endpoint || !SCAN_CONFIG.siteKey) return;
  event.preventDefault();
  if (manualScanBusy) return;
  manualScanBusy = true;
  manualScanBaseline = state.updatedAt;
  $("manual-scan").setAttribute("aria-disabled", "true");
  $("manual-scan").classList.add("is-busy");
  setManualScanStatus("Starting a secure scan…");
  try {
    await loadTurnstile();
    if (turnstileWidgetId === null) {
      turnstileWidgetId = window.turnstile.render($("turnstile-container"), {
        sitekey: SCAN_CONFIG.siteKey,
        execution: "execute",
        appearance: "interaction-only",
        retry: "never",
        action: "manual_scan",
        callback: (token) => {
          window.turnstile.remove(turnstileWidgetId);
          turnstileWidgetId = null;
          dispatchManualScan(token);
        },
        "error-callback": () => finishManualScan("The security check failed. Please try again.", true),
        "expired-callback": () => finishManualScan("The security check expired. Please try again.", true),
      });
    }
    window.turnstile.execute(turnstileWidgetId);
  } catch (error) {
    finishManualScan(error.message || "Could not start the scan. Please try again shortly.", true);
  }
}

if (SCAN_CONFIG.endpoint && SCAN_CONFIG.siteKey) {
  $("manual-scan").addEventListener("click", startManualScan);
  setManualScanStatus("Click once to scan. The listings will refresh here when the scan finishes.");
}

const scopeButtons = document.querySelectorAll(".scope button");
scopeButtons.forEach((button) => button.addEventListener("click", () => {
  state.scope = button.value;
  scopeButtons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  render();
}));

$("search-input").addEventListener("input", (event) => { state.search = event.target.value; render(); });
$("topic-filter").addEventListener("change", (event) => { state.topic = event.target.value; render(); });
$("funding-filter").addEventListener("change", (event) => { state.funding = event.target.value; render(); });
$("sort-select").addEventListener("change", (event) => { state.sort = event.target.value; render(); });
loadData();
