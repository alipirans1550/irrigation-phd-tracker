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
  card.append(top, summary, tags, bottom);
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
    : "The tracker checks public job pages and feeds every hour. Use the source manager below to add more places to monitor.";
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
  renderSourceManager();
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

function normalizedUrl(value) {
  const parsed = new URL(value.trim());
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Use a public http:// or https:// page.");
  if (parsed.username || parsed.password) throw new Error("Remove any username or password from the link.");
  parsed.hash = "";
  return parsed.href;
}

function sourceKey(source) {
  try { return normalizedUrl(source.url || source.feed_url || "").replace(/\/$/, "").toLowerCase(); }
  catch { return ""; }
}

function saveDraft() {
  try { localStorage.setItem(SOURCE_DRAFT_KEY, JSON.stringify(state.draftSources)); }
  catch { setSourceFeedback("This browser could not save the local draft. Copy the source list before leaving this page.", true); }
}

function setSourceFeedback(message, isError = false) {
  const feedback = $("source-feedback");
  feedback.textContent = message;
  feedback.classList.toggle("error", isError);
}

function makeSourceChip(source, pending = false) {
  const chip = document.createElement("span");
  chip.className = `source-chip${pending ? " pending" : ""}`;
  const link = document.createElement("a");
  const url = source.url || source.feed_url || "";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = url;
  link.textContent = source.name || new URL(url).hostname;
  chip.append(link);
  const status = !pending && state.sources.find(s => s.name === source.name);
  if (status) {
    const info = document.createElement("small");
    info.textContent = status.error ? "Unavailable" : status.closed ? "Closed" :
      !status.entries_checked ? "No entries" : String(status.items_found || 0) + " / " + status.entries_checked;
    info.title = status.error || status.warning || "Matches / entries checked";
    chip.append(info);
  }
  if (pending) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${source.name || "source"} from draft`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      state.draftSources = state.draftSources.filter((item) => item.id !== source.id);
      saveDraft();
      renderSourceManager();
    });
    chip.append(remove);
  }
  return chip;
}

function combinedSources() {
  const all = [];
  const seen = new Set();
  for (const source of [...state.registry, ...state.draftSources]) {
    const key = sourceKey(source);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const { id, ...savedSource } = source;
    all.push(savedSource);
  }
  return all;
}

function renderSourceManager() {
  const current = $("configured-sources");
  const drafts = $("draft-sources");
  current.replaceChildren();
  drafts.replaceChildren();
  const savedKeys = new Set(state.registry.map(sourceKey));
  for (const source of state.registry.filter((item) => item.enabled !== false)) current.append(makeSourceChip(source));
  const pending = state.draftSources.filter((item) => !savedKeys.has(sourceKey(item)));
  for (const source of pending) drafts.append(makeSourceChip(source, true));
  $("source-publish").hidden = state.draftSources.length === 0;
  if (state.draftSources.length) $("source-json-output").value = JSON.stringify(combinedSources(), null, 2);
}

async function loadSourceRegistry() {
  try {
    const response = await fetch(`${SOURCES_URL}?v=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Source list is not available");
    const sources = await response.json();
    state.registry = Array.isArray(sources) ? sources : [];
  } catch {
    state.registry = [];
    setSourceFeedback("Could not load the saved source list. You can still add a draft, then open the GitHub file to finish.", true);
  }
  try {
    const draft = JSON.parse(localStorage.getItem(SOURCE_DRAFT_KEY) || "[]");
    state.draftSources = Array.isArray(draft) ? draft.filter((item) => item && item.url && item.name) : [];
  } catch { state.draftSources = []; }
  renderSourceManager();
}

$("source-toggle").addEventListener("click", () => {
  const panel = $("source-panel");
  panel.hidden = !panel.hidden;
  $("source-toggle").setAttribute("aria-expanded", String(!panel.hidden));
  $("source-toggle").textContent = panel.hidden ? "Add a source" : "Close";
});

$("source-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("source-name").value.trim();
  let url;
  try { url = normalizedUrl($("source-url").value); }
  catch (error) { setSourceFeedback(error.message || "Enter a valid public web address.", true); return; }
  if (!name) { setSourceFeedback("Enter a name for this source.", true); return; }
  const key = sourceKey({ url });
  if (combinedSources().some((source) => sourceKey(source) === key)) {
    setSourceFeedback("This page is already in the source list.", true);
    return;
  }
  state.draftSources.push({ id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, name, url, enabled: true, mode: "auto" });
  saveDraft();
  $("source-name").value = "";
  $("source-url").value = "";
  setSourceFeedback("Added to your browser draft. Copy the full list and commit it in GitHub to include it in hourly scans.");
  renderSourceManager();
});

$("copy-source-json").addEventListener("click", async () => {
  const value = $("source-json-output").value;
  try {
    await navigator.clipboard.writeText(value);
    setSourceFeedback("Copied. Open sources.json in GitHub, replace its contents, and commit the change.");
  } catch {
    $("source-json-output").focus();
    $("source-json-output").select();
    setSourceFeedback("The list is selected. Copy it, then replace the contents of sources.json in GitHub.");
  }
});

$("clear-source-draft").addEventListener("click", () => {
  state.draftSources = [];
  saveDraft();
  renderSourceManager();
  setSourceFeedback("Draft cleared.");
});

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
loadSourceRegistry();
loadData();
