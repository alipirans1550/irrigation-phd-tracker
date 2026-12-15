const DATA_URL = "jobs.json";
const SOURCES_URL = "sources.json";
const SOURCE_DRAFT_KEY = "irrigation-phd-finder-source-draft-v1";
const SCAN_CONFIG = window.TRACKER_SCAN_CONFIG || {};
const state = { jobs: [], sources: [], registry: [], draftSources: [], search: "", country: "", topic: "", funding: "", sort: "relevance", scope: "all", minMatch: 20, maxMatch: 100, updatedAt: "", view: "horizontal" };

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

function countryName(value) {
  const name = String(value || "").trim();
  return ({ UK: "United Kingdom", "U.K.": "United Kingdom", USA: "United States",
    "United States of America": "United States" })[name] || name;
}

function updateCountryOptions() {
  const select = $("country-filter");
  const countries = [...new Set(state.jobs.map(job => countryName(job.country) || "Not specified"))]
    .sort((a, b) => a.localeCompare(b));
  if (state.country && !countries.includes(state.country)) state.country = "";
  const all = document.createElement("option");
  all.value = ""; all.textContent = "All countries";
  select.replaceChildren(all);
  for (const country of countries) {
    const option = document.createElement("option");
    option.value = country; option.textContent = country; select.append(option);
  }
  select.value = state.country;
}

function matchPercent(job) {
  return job.match_percent ?? Math.min(100, Math.max(20, 20 + (job.score || 0) * 15 + Math.min(20, (job.topics || []).length * 5)));
}
function matchingJobs() {
  const query = searchable(state.search).split(/\s+/);
  const jobs = state.jobs.filter((job) => {
    if (!isOpen(job) || matchPercent(job) < state.minMatch || matchPercent(job) > state.maxMatch) return false;
    const priority = job.score >= 3;
    if (state.scope === "priority" && !priority || state.scope === "related" && priority) return false;
    if (state.country && (countryName(job.country) || "Not specified") !== state.country) return false;
    const people = (Array.isArray(job.professors) ? job.professors : [])
      .flatMap(person => [person.name, person.affiliation]);
    const text = searchable([job.title, job.organization, job.country, countryName(job.country),
      job.summary, job.source, job.access, job.funding, job.deadline_date, job.posted_at, job.added_at,
      "PhD doctoral", ...(job.topics || []), ...(job.matched || []), ...people].join(" "));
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
  top.append(copy);

  const summary = document.createElement("p");
  summary.className = "job-summary";
  summary.textContent = job.matched?.length ? "Matched on " + job.matched.join(" · ") : job.summary || "";
  summary.hidden = !summary.textContent;

  const tags = document.createElement("div");
  tags.className = "job-tags";
  tags.append(makeTag(matchPercent(job) + "% match"));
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
  if (job.added_at) source.append(" · Added to Irrig8 " + formatDate(job.added_at));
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
  const results = document.createElement("div");
  results.className = "researcher-results";
  results.setAttribute("aria-live", "polite");
  function addPerson(person) {
    const row = document.createElement("div");
    row.className = "researcher-person";
    const name = document.createElement("strong");
    name.textContent = person.name;
    row.append(name);
    const confidence = document.createElement("span");
    confidence.className = "researcher-confidence";
    confidence.textContent = person.confidence === "related" || (!person.confidence && (person.links?.Publication || person.links?.["Related publication"]))
      ? " · Related researcher, supervision unconfirmed" : person.confidence === "contact"
      ? " · Advertised contact, supervision unconfirmed" : " · Listed in source";
    row.append(confidence);
    if (person.affiliation) row.append(document.createTextNode(" · " + person.affiliation));
    const links = { ...person.links };
    // Search links are explicitly labelled when no verified profile is available.
    const query = [person.name, person.affiliation || job.organization].filter(Boolean).join(" ");
    if (!links.LinkedIn) links["Search LinkedIn"] = "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(query);
    if (!links.Scholar) links["Search Scholar"] = "https://scholar.google.com/scholar?q=" + encodeURIComponent(query);
    for (const [label, url] of Object.entries(links)) {
      if (!/^(https:\/\/|mailto:)/i.test(url)) continue;
      const a = document.createElement("a");
      a.href = url; a.textContent = label; a.target = "_blank"; a.rel = "noopener noreferrer";
      row.append(document.createTextNode(" · "), a);
    }
    results.append(row);
  }
  const entries = Array.isArray(job.professors) ? job.professors : [];
  for (const person of entries) if (person?.name) addPerson(person);
  if (!entries.length) {
    const note = document.createElement("p");
    note.textContent = "Supervisor not identified yet. ";
    const search = document.createElement("a");
    search.href = "https://www.google.com/search?q=" + encodeURIComponent('"' + job.title + '" ' + (job.organization || "") + " supervisor");
    search.target = "_blank"; search.rel = "noopener noreferrer"; search.textContent = "Search for project supervisors";
    note.append(search); results.append(note);
  }
  {
    const profileButton = document.createElement("button");
    profileButton.type = "button";
    profileButton.className = "secondary-button";
    profileButton.textContent = entries.length ? "Find profile links" : "Find supervisors and profiles";
    profileButton.addEventListener("click", async () => {
      if (!setButtonBusy(profileButton, true, "Finding profiles…")) return;
      try {
        const response = await fetch("https://scan.irrig8.ir/api/researchers?url=" + encodeURIComponent(job.url),
          { credentials: "include", cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Profile search unavailable.");
        if (data.researchers.length) {
          results.replaceChildren();
          data.researchers.forEach(addPerson);
        }
        if (!data.researchers.some(person => person.links?.ORCID)) {
          const note = document.createElement("p");
          note.textContent = data.researchers.length
            ? "No matching ORCID profile was verified. Check the source for contact details."
            : "No supervisor could be verified from the available listing pages.";
          results.append(note);
        }
        profileButton.hidden = true;
      } catch (error) {
        const note = document.createElement("p");
        note.textContent = error.message || "Profile search unavailable. Please try again.";
        results.append(note);
      } finally { setButtonBusy(profileButton, false); }
    });
    supervisors.append(profileButton);
  }
  // No researcher suggestions are shown unless the source names supervisors.
  supervisors.append(results);
  const main = document.createElement("div");
  main.className = "job-main";
  const details = document.createElement("details");
  details.className = "job-details";
  details.open = state.view !== "compact";
  const disclosure = document.createElement("summary");
  disclosure.textContent = "Position details and profiles";
  details.append(disclosure, summary, tags, supervisors);
  main.append(top, details);
  const side = document.createElement("div");
  side.className = "job-side";
  side.append(date, bottom);
  card.append(main, side);
  return card;
}

function render() {
  const jobs = matchingJobs();
  const list = $("job-list");
  list.replaceChildren(...jobs.map(renderJob));
  $("result-count").textContent = String(jobs.length);
  $("open-count").textContent = String(jobs.filter((job) => job.deadline_date).length);
  $("source-count").title = "Sources from which at least one listing was parsed; some reachable pages have no listings.";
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
  note.textContent = "Source coverage · " + parts.join(" · ") + ". See source details in scanner settings.";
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
    window.irrig8SourceCounts = data.sourceCounts || null;
    state.jobs = Array.isArray(data.jobs) ? data.jobs : [];
    state.sources = Array.isArray(data.sources) ? data.sources : [];
    window.irrig8SourceStatuses = Object.fromEntries(state.sources.map(s => [s.name, s]));
    window.dispatchEvent(new CustomEvent("irrig8-source-counts", { detail: window.irrig8SourceCounts }));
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
  updateCountryOptions();
  render();
}

let turnstileScriptPromise = null;

let manualScanBusy = false;
let manualScanBaseline = "";

function setManualScanStatus(message, isError = false) {
  const status = $("manual-scan-status");
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function finishManualScan(message, isError = false) {
  manualScanBusy = false;
  setButtonBusy($("manual-scan"), false);
  $("manual-scan").classList.remove("is-busy");
  scanChallenge.reset();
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

// Run a fresh, single-use challenge when an action is submitted.
function createSecurityChallenge(container, action) {
  let widget = null;
  function reset() {
    if (widget !== null && window.turnstile) {
      try { window.turnstile.remove(widget); } catch {}
    }
    widget = null;
    $(container).replaceChildren();
  }
  return {
    warm: loadTurnstile,
    reset,
    async token() {
      await loadTurnstile();
      reset();
      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) { reset(); reject(new Error(error)); }
          else resolve(value);
        };
        const timer = setTimeout(() => finish("Security check timed out. Please try again."), 45000);
        try {
          widget = window.turnstile.render($(container), {
            sitekey: SCAN_CONFIG.siteKey, action, execution: "execute", appearance: "interaction-only",
            retry: "never",
            callback: value => finish(null, value),
            "error-callback": code => {
            const detail = String(code || "");
            const hint = detail === "110200" ? " This site is not authorized for the security widget."
              : detail === "110100" || detail === "110110" ? " The security widget configuration is invalid."
              : detail === "200500" ? " The security frame could not load. Check browser privacy settings."
              : "";
            finish("Security check failed." + hint + (detail ? " (Code " + detail + ")" : " Please try again."));
            return true;
          },
            "expired-callback": () => finish("Security check expired. Please try again."),
            "unsupported-callback": () => finish("This browser cannot complete the security check."),
          });
          window.turnstile.execute(widget);
        } catch { finish("Security check could not start. Please try again."); }
      });
    },
  };
}

function setButtonBusy(button, busy, label) {
  if (busy) {
    if (button.disabled) return false;
    button.dataset.idleLabel = button.textContent;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    const spinner = document.createElement("span");
    spinner.className = "button-spinner";
    spinner.setAttribute("aria-hidden", "true");
    button.replaceChildren(spinner, document.createTextNode(label));
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (button.dataset.idleLabel) button.textContent = button.dataset.idleLabel;
    delete button.dataset.idleLabel;
  }
  return true;
}

const scanChallenge = createSecurityChallenge("turnstile-container", "manual_scan");

async function startManualScan(event) {
  event.preventDefault();
  if (!SCAN_CONFIG.endpoint || !SCAN_CONFIG.siteKey || manualScanBusy) return;
  manualScanBusy = true;
  manualScanBaseline = state.updatedAt;
  setButtonBusy($("manual-scan"), true, "Starting scan…");
  setManualScanStatus("Checking security and starting the scan…");
  try {
    const token = await scanChallenge.token();
    await dispatchManualScan(token);
  } catch (error) {
    finishManualScan(error.message || "Could not start the scan. Please try again shortly.", true);
  }
}

if (SCAN_CONFIG.endpoint && SCAN_CONFIG.siteKey) {
  $("manual-scan").addEventListener("click", startManualScan);
  setManualScanStatus("Start a secure scan and refresh the listings here when it finishes.");
}

const viewButtons = document.querySelectorAll(".view-options button");
function setCardView(view, persist = true) {
  if (!["horizontal", "grid", "compact"].includes(view)) view = "horizontal";
  const changed = state.view !== view;
  state.view = view;
  $("job-list").dataset.view = view;
  viewButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
  if (changed) document.querySelectorAll(".job-details").forEach(details => { details.open = view !== "compact"; });
  if (persist) {
    try { localStorage.setItem("irrig8-card-view", view); } catch {}
  }
}
try { setCardView(localStorage.getItem("irrig8-card-view") || "horizontal", false); }
catch { setCardView("horizontal", false); }
viewButtons.forEach(button => button.addEventListener("click", () => setCardView(button.dataset.view)));

const scopeButtons = document.querySelectorAll(".scope button");
scopeButtons.forEach((button) => button.addEventListener("click", () => {
  state.scope = button.value;
  scopeButtons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  render();
}));

let searchTimer;
$("search-input").addEventListener("input", event => {
  state.search = event.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 120);
});
$("country-filter").addEventListener("change", event => { state.country = event.target.value; render(); });
$("topic-filter").addEventListener("change", (event) => { state.topic = event.target.value; render(); });
$("funding-filter").addEventListener("change", (event) => { state.funding = event.target.value; render(); });
$("sort-select").addEventListener("change", (event) => { state.sort = event.target.value; render(); });
function updateMatchRange(changed) {
  let min = Number($("match-min").value), max = Number($("match-max").value);
  if (min > max) {
    if (changed === "min") $("match-max").value = max = min;
    else $("match-min").value = min = max;
  }
  state.minMatch = min; state.maxMatch = max;
  $("match-value").textContent = min + "–" + max + "%"; render();
}
$("match-min").addEventListener("input", () => updateMatchRange("min"));
$("match-max").addEventListener("input", () => updateMatchRange("max"));
loadData();

function showLoginHelp(id, message) {
  const node = $(id);
  node.classList.add("error");
  const link = document.createElement("a");
  link.href = "#contact";
  link.textContent = "Message the administrator";
  node.replaceChildren(document.createTextNode(message + " Forgot your sign-in details? "), link,
    document.createTextNode(" using the form below. Never include your password."));
}
