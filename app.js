const DATA_URL = "jobs.json";
const state = { jobs: [], sources: [], search: "", topic: "", funding: "", sort: "newest" };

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
    : "The tracker will show relevant openings after a configured source publishes them. Check back after the next hourly scan.";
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
    note.textContent = `Could not read ${errors.length} source${errors.length === 1 ? "" : "s"} on the latest scan. Previously collected listings are kept where possible.`;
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

$("search-input").addEventListener("input", (event) => { state.search = event.target.value; render(); });
$("topic-filter").addEventListener("change", (event) => { state.topic = event.target.value; render(); });
$("funding-filter").addEventListener("change", (event) => { state.funding = event.target.value; render(); });
$("sort-select").addEventListener("change", (event) => { state.sort = event.target.value; render(); });
loadData();
