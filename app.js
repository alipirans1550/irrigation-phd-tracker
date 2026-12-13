const DATA_URL = "jobs.json";
const SOURCES_URL = "sources.json";
const SOURCE_DRAFT_KEY = "irrigation-phd-finder-source-draft-v1";
const state = { jobs: [], sources: [], registry: [], draftSources: [], search: "", topic: "", funding: "", sort: "newest" };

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

function isOpen(job) {
  const deadline = safeDate(job.deadline_date);
  return !deadline || deadline >= new Date(new Date().toDateString());
}

function matchingJobs() {
  const query = state.search.toLowerCase().trim();
  let jobs = state.jobs.filter((job) => {
    if (!isOpen(job)) return false;
    const text = [job.title, job.organization, job.country, job.summary, ...(job.topics || [])].join(" ").toLowerCase();
    const matchesText = !query || text.includes(query);
    const matchesTopic = !state.topic || (job.topics || []).includes(state.topic);
    const funded = /funded|studentship|scholarship/i.test(job.funding || "");
    const matchesFunding = !state.funding || (state.funding === "funded" ? funded : !funded);
    return matchesText && matchesTopic && matchesFunding;
  });
  if (state.sort === "deadline") {
    jobs = jobs.sort((a, b) => (safeDate(a.deadline_date)?.getTime() ?? Infinity) - (safeDate(b.deadline_date)?.getTime() ?? Infinity));
  } else if (state.sort === "title") {
    jobs = jobs.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  } else {
    jobs = jobs.sort((a, b) => (safeDate(b.posted_at)?.getTime() ?? 0) - (safeDate(a.posted_at)?.getTime() ?? 0));
  }
  return jobs;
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
  dateValue.textContent = job.deadline_date ? formatDate(job.deadline_date) : (job.deadline_text || "Not stated");
  date.append(dateValue);
  top.append(copy, date);

  const summary = document.createElement("p");
  summary.className = "job-summary";
  summary.textContent = job.summary || "Open the source listing for the full project description and eligibility requirements.";

  const tags = document.createElement("div");
  tags.className = "job-tags";
  (job.topics || []).forEach((topic) => tags.append(makeTag(topic)));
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
  link.textContent = "View original listing ↗";
  bottom.append(source, link);
  card.append(top, summary, tags, bottom);
  return card;
}

function render() {
  const jobs = matchingJobs();
  const list = $("job-list");
  list.replaceChildren(...jobs.map(renderJob));
  $("result-count").textContent = String(state.jobs.filter(isOpen).length);
  $("open-count").textContent = String(state.jobs.filter(isOpen).length);
  $("source-count").textContent = String(state.sources.filter((source) => source.enabled).length);
  $("empty-state").hidden = jobs.length > 0;
  $("empty-title").textContent = state.jobs.length && !jobs.length ? "No positions match these filters" : "No matching positions yet";
  $("empty-message").textContent = state.jobs.length && !jobs.length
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
  if (errors.length) {
    note.hidden = false;
    const names = errors.slice(0, 3).map((source) => source.name).filter(Boolean).join(", ");
    const remainder = errors.length > 3 ? `, and ${errors.length - 3} more` : "";
    note.textContent = `Could not read ${errors.length} source${errors.length === 1 ? "" : "s"} on the latest scan${names ? ` (${names}${remainder})` : ""}. Previously collected listings are kept where possible.`;
  } else {
    note.hidden = true;
  }
}

async function loadData() {
  try {
    const response = await fetch(`${DATA_URL}?v=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Listing data is not available yet");
    const data = await response.json();
    state.jobs = Array.isArray(data.jobs) ? data.jobs : [];
    state.sources = Array.isArray(data.sources) ? data.sources : [];
    renderUpdateStatus(data);
  } catch (error) {
    state.jobs = [];
    state.sources = [];
    $("last-updated").textContent = "Waiting for the first successful scan";
    $("status-note").hidden = false;
    $("status-note").textContent = "The site is online, but its listing data has not been published yet. Check the repository’s Actions tab after setup.";
  }
  render();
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
  $("source-toggle").textContent = panel.hidden ? "افزودن منبع" : "بستن";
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

$("search-input").addEventListener("input", (event) => { state.search = event.target.value; render(); });
$("topic-filter").addEventListener("change", (event) => { state.topic = event.target.value; render(); });
$("funding-filter").addEventListener("change", (event) => { state.funding = event.target.value; render(); });
$("sort-select").addEventListener("change", (event) => { state.sort = event.target.value; render(); });
loadSourceRegistry();
loadData();
