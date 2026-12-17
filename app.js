const DATA_URL = "jobs.json";
const SOURCES_URL = "sources.json";
const SOURCE_DRAFT_KEY = "irrigation-phd-finder-source-draft-v1";
const SCAN_CONFIG = window.TRACKER_SCAN_CONFIG || {};
const state = { jobs: [], sources: [], registry: [], draftSources: [], search: "", country: "", topic: "", funding: "", sort: "relevance", scope: "all", minMatch: 20, maxMatch: 100, updatedAt: "", view: "horizontal" };

const $ = (id) => document.getElementById(id);

let analyticsSessionId = "";
try {
  analyticsSessionId = sessionStorage.getItem("irrig8-usage-session") || "";
  if (!/^[A-Za-z0-9_-]{22,64}$/.test(analyticsSessionId)) {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    analyticsSessionId = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
    sessionStorage.setItem("irrig8-usage-session", analyticsSessionId);
  }
} catch {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  analyticsSessionId = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}
function recordUsage(event, dimension) {
  if (!analyticsSessionId || !navigator.sendBeacon && !window.fetch) return;
  const body = JSON.stringify({ sessionId: analyticsSessionId, event, dimension });
  fetch("https://scan.irrig8.ir/api/analytics/event", {
    method: "POST", mode: "cors", credentials: "omit", cache: "no-store", keepalive: true,
    headers: { "Content-Type": "application/json" }, body,
  }).catch(() => {});
}
function appAnalyticsName() { return document.body.dataset.app === "professors" ? "professors" : "positions"; }

const SITE_COLORS = [
  { id: "mist", label: "Misty sage", value: "#f1f5f0" },
  { id: "linen", label: "Warm linen", value: "#faf5eb" },
  { id: "sky", label: "Morning sky", value: "#eff6fb" },
  { id: "meadow", label: "Meadow", value: "#edf5e9" },
  { id: "lilac", label: "Soft lilac", value: "#f4f1fa" },
  { id: "blush", label: "Rose blush", value: "#fbf1f1" },
  { id: "sand", label: "Pale sand", value: "#f7f1e7" },
  { id: "mint", label: "Fresh mint", value: "#eaf5ef" },
  { id: "lagoon", label: "Lagoon mist", value: "#eaf5f6" },
  { id: "pearl", label: "Warm pearl", value: "#f4f3ef" },
  { id: "butter", label: "Buttercream", value: "#fbf8e9" },
  { id: "apricot", label: "Apricot haze", value: "#fbf2e9" },
  { id: "glacier", label: "Glacier", value: "#eef4f7" },
  { id: "pistachio", label: "Pistachio", value: "#f1f5e6" },
  { id: "petal", label: "Petal", value: "#f8f0f5" },
  { id: "aqua", label: "Aqua glass", value: "#eaf4f3" },
  { id: "stone", label: "Quiet stone", value: "#f1f2f0" },
  { id: "citrus", label: "Citrus cream", value: "#f7f7e9" },
  { id: "bluebell", label: "Bluebell", value: "#f0f2f9" },
  { id: "clay", label: "Pale clay", value: "#f7f0ec" },
];
const SITE_PATTERNS = [
  { id: "grid", label: "Fine grid", image: "linear-gradient(rgba(24,60,45,.045) 1px, transparent 1px), linear-gradient(90deg, rgba(24,60,45,.045) 1px, transparent 1px)", size: "28px 28px, 28px 28px" },
  { id: "dots", label: "Soft dots", image: "radial-gradient(rgba(24,60,45,.09) 1.2px, transparent 1.4px)", size: "22px 22px" },
  { id: "diagonal", label: "Diagonal", image: "repeating-linear-gradient(135deg, rgba(24,60,45,.035) 0 1px, transparent 1px 12px)", size: "auto" },
  { id: "crosshatch", label: "Crosshatch", image: "repeating-linear-gradient(45deg, rgba(24,60,45,.025) 0 1px, transparent 1px 13px), repeating-linear-gradient(-45deg, rgba(24,60,45,.025) 0 1px, transparent 1px 13px)", size: "auto, auto" },
  { id: "rings", label: "Soft rings", image: "repeating-radial-gradient(circle at 50% 50%, rgba(24,60,45,.04) 0 1px, transparent 1px 18px)", size: "64px 64px" },
  { id: "waves", label: "Water waves", image: "radial-gradient(ellipse at 50% 100%, transparent 58%, rgba(24,60,45,.055) 59% 60%, transparent 61%)", size: "44px 24px" },
  { id: "vertical", label: "Vertical lines", image: "repeating-linear-gradient(90deg, rgba(24,60,45,.035) 0 1px, transparent 1px 16px)", size: "auto" },
  { id: "horizontal", label: "Horizontal lines", image: "repeating-linear-gradient(0deg, rgba(24,60,45,.035) 0 1px, transparent 1px 16px)", size: "auto" },
  { id: "woven", label: "Woven", image: "linear-gradient(90deg, rgba(24,60,45,.035) 1px, transparent 1px), linear-gradient(rgba(24,60,45,.035) 1px, transparent 1px)", size: "8px 8px, 8px 8px" },
  { id: "confetti", label: "Tiny confetti", image: "radial-gradient(circle, rgba(36,92,69,.055) 1px, transparent 1.5px), radial-gradient(circle, rgba(36,92,69,.04) 1px, transparent 1.5px)", size: "29px 29px, 41px 41px" },
  { id: "contours", label: "Contours", image: "repeating-radial-gradient(ellipse at 20% 30%, transparent 0 13px, rgba(24,60,45,.04) 14px 15px, transparent 16px 27px)", size: "110px 82px" },
  { id: "diamonds", label: "Diamonds", image: "linear-gradient(45deg, rgba(24,60,45,.035) 25%, transparent 25%, transparent 75%, rgba(24,60,45,.035) 75%), linear-gradient(-45deg, rgba(24,60,45,.035) 25%, transparent 25%, transparent 75%, rgba(24,60,45,.035) 75%)", size: "24px 24px, 24px 24px" },
  { id: "checker", label: "Soft checker", image: "linear-gradient(45deg, rgba(24,60,45,.025) 25%, transparent 25%, transparent 75%, rgba(24,60,45,.025) 75%), linear-gradient(45deg, rgba(24,60,45,.025) 25%, transparent 25%, transparent 75%, rgba(24,60,45,.025) 75%)", size: "28px 28px, 28px 28px", position: "0 0, 14px 14px" },
  { id: "sunburst", label: "Sunburst", image: "conic-gradient(from 10deg at 50% 50%, rgba(24,60,45,.035) 0 2deg, transparent 2deg 30deg)", size: "72px 72px" },
  { id: "hex", label: "Hexagon", image: "linear-gradient(30deg, rgba(24,60,45,.035) 12%, transparent 12.5%, transparent 87%, rgba(24,60,45,.035) 87.5%, rgba(24,60,45,.035)), linear-gradient(150deg, rgba(24,60,45,.035) 12%, transparent 12.5%, transparent 87%, rgba(24,60,45,.035) 87.5%, rgba(24,60,45,.035))", size: "34px 58px, 34px 58px" },
  { id: "arches", label: "Arches", image: "radial-gradient(ellipse at 50% 100%, transparent 54%, rgba(24,60,45,.045) 55% 56%, transparent 57% 100%)", size: "42px 25px" },
  { id: "speckle", label: "Open dots", image: "radial-gradient(circle, transparent 0 3px, rgba(24,60,45,.045) 3.5px 4px, transparent 4.5px)", size: "27px 27px" },
  { id: "triangles", label: "Triangles", image: "linear-gradient(135deg, rgba(24,60,45,.035) 25%, transparent 25%), linear-gradient(225deg, rgba(24,60,45,.035) 25%, transparent 25%)", size: "30px 30px, 30px 30px" },
  { id: "cross", label: "Cross dots", image: "radial-gradient(circle, rgba(24,60,45,.07) 1px, transparent 1.5px), radial-gradient(circle, rgba(24,60,45,.07) 1px, transparent 1.5px)", size: "24px 24px, 24px 24px", position: "0 0, 12px 12px" },
  { id: "leaf", label: "Leaf motifs", image: "radial-gradient(ellipse at 50% 50%, rgba(24,60,45,.04) 0 2px, transparent 3px), radial-gradient(ellipse at 0 0, transparent 57%, rgba(24,60,45,.035) 58% 59%, transparent 60%)", size: "34px 34px, 34px 34px" },
];
const APPEARANCE_IDS = {
  colors: new Set(SITE_COLORS.map(item => item.id)),
  patterns: new Set(SITE_PATTERNS.map(item => item.id)),
};
function normalizeSiteAppearance(value) {
  return {
    color: value?.color === "default" || APPEARANCE_IDS.colors.has(value?.color) ? value.color : "default",
    pattern: value?.pattern === "default" || APPEARANCE_IDS.patterns.has(value?.pattern) ? value.pattern : "default",
  };
}
function applySiteAppearance(value) {
  const appearance = normalizeSiteAppearance(value);
  const color = SITE_COLORS.find(item => item.id === appearance.color);
  const pattern = SITE_PATTERNS.find(item => item.id === appearance.pattern);
  if (color) document.body.style.backgroundColor = color.value;
  else document.body.style.removeProperty("background-color");
  if (pattern) {
    document.body.style.backgroundImage = pattern.image;
    document.body.style.backgroundSize = pattern.size;
    document.body.style.backgroundRepeat = "repeat";
    document.body.style.backgroundPosition = pattern.position || "0 0";
  } else {
    document.body.style.removeProperty("background-image");
    document.body.style.removeProperty("background-size");
    document.body.style.removeProperty("background-repeat");
    document.body.style.removeProperty("background-position");
  }
  window.irrig8SiteAppearance = appearance;
  return appearance;
}
window.irrig8Appearance = { colors: SITE_COLORS, patterns: SITE_PATTERNS, normalize: normalizeSiteAppearance, apply: applySiteAppearance };

const COUNTRY_CODE_BY_NAME = new Map(Object.entries({"aruba":"AW","afghanistan":"AF","islamic republic of afghanistan":"AF","angola":"AO","republic of angola":"AO","anguilla":"AI","aland islands":"AX","albania":"AL","republic of albania":"AL","andorra":"AD","principality of andorra":"AD","united arab emirates":"AE","argentina":"AR","argentine republic":"AR","armenia":"AM","republic of armenia":"AM","american samoa":"AS","antarctica":"AQ","french southern territories":"TF","antigua and barbuda":"AG","australia":"AU","austria":"AT","republic of austria":"AT","azerbaijan":"AZ","republic of azerbaijan":"AZ","burundi":"BI","republic of burundi":"BI","belgium":"BE","kingdom of belgium":"BE","benin":"BJ","republic of benin":"BJ","bonaire sint eustatius and saba":"BQ","burkina faso":"BF","bangladesh":"BD","people s republic of bangladesh":"BD","bulgaria":"BG","republic of bulgaria":"BG","bahrain":"BH","kingdom of bahrain":"BH","bahamas":"BS","commonwealth of the bahamas":"BS","bosnia and herzegovina":"BA","republic of bosnia and herzegovina":"BA","saint barthelemy":"BL","belarus":"BY","republic of belarus":"BY","belize":"BZ","bermuda":"BM","bolivia plurinational state of":"BO","bolivia":"BO","plurinational state of bolivia":"BO","brazil":"BR","federative republic of brazil":"BR","barbados":"BB","brunei darussalam":"BN","bhutan":"BT","kingdom of bhutan":"BT","bouvet island":"BV","botswana":"BW","republic of botswana":"BW","central african republic":"CF","canada":"CA","cocos keeling islands":"CC","switzerland":"CH","swiss confederation":"CH","chile":"CL","republic of chile":"CL","china":"CN","people s republic of china":"CN","cote d ivoire":"CI","republic of cote d ivoire":"CI","cameroon":"CM","republic of cameroon":"CM","congo the democratic republic of the":"CD","congo":"CG","republic of the congo":"CG","cook islands":"CK","colombia":"CO","republic of colombia":"CO","comoros":"KM","union of the comoros":"KM","cabo verde":"CV","republic of cabo verde":"CV","costa rica":"CR","republic of costa rica":"CR","cuba":"CU","republic of cuba":"CU","curacao":"CW","christmas island":"CX","cayman islands":"KY","cyprus":"CY","republic of cyprus":"CY","czechia":"CZ","czech republic":"CZ","germany":"DE","federal republic of germany":"DE","djibouti":"DJ","republic of djibouti":"DJ","dominica":"DM","commonwealth of dominica":"DM","denmark":"DK","kingdom of denmark":"DK","dominican republic":"DO","algeria":"DZ","people s democratic republic of algeria":"DZ","ecuador":"EC","republic of ecuador":"EC","egypt":"EG","arab republic of egypt":"EG","eritrea":"ER","the state of eritrea":"ER","western sahara":"EH","spain":"ES","kingdom of spain":"ES","estonia":"EE","republic of estonia":"EE","ethiopia":"ET","federal democratic republic of ethiopia":"ET","finland":"FI","republic of finland":"FI","fiji":"FJ","republic of fiji":"FJ","falkland islands malvinas":"FK","france":"FR","french republic":"FR","faroe islands":"FO","micronesia federated states of":"FM","federated states of micronesia":"FM","gabon":"GA","gabonese republic":"GA","united kingdom":"GB","united kingdom of great britain and northern ireland":"GB","georgia":"GE","guernsey":"GG","ghana":"GH","republic of ghana":"GH","gibraltar":"GI","guinea":"GN","republic of guinea":"GN","guadeloupe":"GP","gambia":"GM","republic of the gambia":"GM","guinea bissau":"GW","republic of guinea bissau":"GW","equatorial guinea":"GQ","republic of equatorial guinea":"GQ","greece":"GR","hellenic republic":"GR","grenada":"GD","greenland":"GL","guatemala":"GT","republic of guatemala":"GT","french guiana":"GF","guam":"GU","guyana":"GY","republic of guyana":"GY","hong kong":"HK","hong kong special administrative region of china":"HK","heard island and mcdonald islands":"HM","honduras":"HN","republic of honduras":"HN","croatia":"HR","republic of croatia":"HR","haiti":"HT","republic of haiti":"HT","hungary":"HU","indonesia":"ID","republic of indonesia":"ID","isle of man":"IM","india":"IN","republic of india":"IN","british indian ocean territory":"IO","ireland":"IE","iran islamic republic of":"IR","iran":"IR","islamic republic of iran":"IR","iraq":"IQ","republic of iraq":"IQ","iceland":"IS","republic of iceland":"IS","israel":"IL","state of israel":"IL","italy":"IT","italian republic":"IT","jamaica":"JM","jersey":"JE","jordan":"JO","hashemite kingdom of jordan":"JO","japan":"JP","kazakhstan":"KZ","republic of kazakhstan":"KZ","kenya":"KE","republic of kenya":"KE","kyrgyzstan":"KG","kyrgyz republic":"KG","cambodia":"KH","kingdom of cambodia":"KH","kiribati":"KI","republic of kiribati":"KI","saint kitts and nevis":"KN","korea republic of":"KR","south korea":"KR","kuwait":"KW","state of kuwait":"KW","lao people s democratic republic":"LA","laos":"LA","lebanon":"LB","lebanese republic":"LB","liberia":"LR","republic of liberia":"LR","libya":"LY","saint lucia":"LC","liechtenstein":"LI","principality of liechtenstein":"LI","sri lanka":"LK","democratic socialist republic of sri lanka":"LK","lesotho":"LS","kingdom of lesotho":"LS","lithuania":"LT","republic of lithuania":"LT","luxembourg":"LU","grand duchy of luxembourg":"LU","latvia":"LV","republic of latvia":"LV","macao":"MO","macao special administrative region of china":"MO","saint martin french part":"MF","morocco":"MA","kingdom of morocco":"MA","monaco":"MC","principality of monaco":"MC","moldova republic of":"MD","moldova":"MD","republic of moldova":"MD","madagascar":"MG","republic of madagascar":"MG","maldives":"MV","republic of maldives":"MV","mexico":"MX","united mexican states":"MX","marshall islands":"MH","republic of the marshall islands":"MH","north macedonia":"MK","republic of north macedonia":"MK","mali":"ML","republic of mali":"ML","malta":"MT","republic of malta":"MT","myanmar":"MM","republic of myanmar":"MM","montenegro":"ME","mongolia":"MN","northern mariana islands":"MP","commonwealth of the northern mariana islands":"MP","mozambique":"MZ","republic of mozambique":"MZ","mauritania":"MR","islamic republic of mauritania":"MR","montserrat":"MS","martinique":"MQ","mauritius":"MU","republic of mauritius":"MU","malawi":"MW","republic of malawi":"MW","malaysia":"MY","mayotte":"YT","namibia":"NA","republic of namibia":"NA","new caledonia":"NC","niger":"NE","republic of the niger":"NE","norfolk island":"NF","nigeria":"NG","federal republic of nigeria":"NG","nicaragua":"NI","republic of nicaragua":"NI","niue":"NU","netherlands":"NL","kingdom of the netherlands":"NL","norway":"NO","kingdom of norway":"NO","nepal":"NP","federal democratic republic of nepal":"NP","nauru":"NR","republic of nauru":"NR","new zealand":"NZ","oman":"OM","sultanate of oman":"OM","pakistan":"PK","islamic republic of pakistan":"PK","panama":"PA","republic of panama":"PA","pitcairn":"PN","peru":"PE","republic of peru":"PE","philippines":"PH","republic of the philippines":"PH","palau":"PW","republic of palau":"PW","papua new guinea":"PG","independent state of papua new guinea":"PG","poland":"PL","republic of poland":"PL","puerto rico":"PR","korea democratic people s republic of":"KP","north korea":"KP","democratic people s republic of korea":"KP","portugal":"PT","portuguese republic":"PT","paraguay":"PY","republic of paraguay":"PY","palestine state of":"PS","the state of palestine":"PS","french polynesia":"PF","qatar":"QA","state of qatar":"QA","reunion":"RE","romania":"RO","russian federation":"RU","rwanda":"RW","rwandese republic":"RW","saudi arabia":"SA","kingdom of saudi arabia":"SA","sudan":"SD","republic of the sudan":"SD","senegal":"SN","republic of senegal":"SN","singapore":"SG","republic of singapore":"SG","south georgia and the south sandwich islands":"GS","saint helena ascension and tristan da cunha":"SH","svalbard and jan mayen":"SJ","solomon islands":"SB","sierra leone":"SL","republic of sierra leone":"SL","el salvador":"SV","republic of el salvador":"SV","san marino":"SM","republic of san marino":"SM","somalia":"SO","federal republic of somalia":"SO","saint pierre and miquelon":"PM","serbia":"RS","republic of serbia":"RS","south sudan":"SS","republic of south sudan":"SS","sao tome and principe":"ST","democratic republic of sao tome and principe":"ST","suriname":"SR","republic of suriname":"SR","slovakia":"SK","slovak republic":"SK","slovenia":"SI","republic of slovenia":"SI","sweden":"SE","kingdom of sweden":"SE","eswatini":"SZ","kingdom of eswatini":"SZ","sint maarten dutch part":"SX","seychelles":"SC","republic of seychelles":"SC","syrian arab republic":"SY","syria":"SY","turks and caicos islands":"TC","chad":"TD","republic of chad":"TD","togo":"TG","togolese republic":"TG","thailand":"TH","kingdom of thailand":"TH","tajikistan":"TJ","republic of tajikistan":"TJ","tokelau":"TK","turkmenistan":"TM","timor leste":"TL","democratic republic of timor leste":"TL","tonga":"TO","kingdom of tonga":"TO","trinidad and tobago":"TT","republic of trinidad and tobago":"TT","tunisia":"TN","republic of tunisia":"TN","turkiye":"TR","republic of turkiye":"TR","tuvalu":"TV","taiwan province of china":"TW","taiwan":"TW","tanzania united republic of":"TZ","tanzania":"TZ","united republic of tanzania":"TZ","uganda":"UG","republic of uganda":"UG","ukraine":"UA","united states minor outlying islands":"UM","uruguay":"UY","eastern republic of uruguay":"UY","united states":"US","united states of america":"US","uzbekistan":"UZ","republic of uzbekistan":"UZ","holy see vatican city state":"VA","saint vincent and the grenadines":"VC","venezuela bolivarian republic of":"VE","venezuela":"VE","bolivarian republic of venezuela":"VE","virgin islands british":"VG","british virgin islands":"VG","virgin islands u s":"VI","virgin islands of the united states":"VI","viet nam":"VN","vietnam":"VN","socialist republic of viet nam":"VN","vanuatu":"VU","republic of vanuatu":"VU","wallis and futuna":"WF","samoa":"WS","independent state of samoa":"WS","yemen":"YE","republic of yemen":"YE","south africa":"ZA","republic of south africa":"ZA","zambia":"ZM","republic of zambia":"ZM","zimbabwe":"ZW","republic of zimbabwe":"ZW","uk":"GB","u k":"GB","great britain":"GB","britain":"GB","u k of great britain":"GB","usa":"US","u s a":"US","us":"US","u s":"US","republic of korea":"KR","dpr korea":"KP","russia":"RU","brunei":"BN","cape verde":"CV","ivory coast":"CI","swaziland":"SZ","macedonia":"MK","micronesia":"FM","palestine":"PS","turkey":"TR","vatican city":"VA","kosovo":"XK"}));
function countryFlag(value) {
  const code = COUNTRY_CODE_BY_NAME.get(searchable(countryName(value)));
  return code ? [...code].map(letter => String.fromCodePoint(letter.charCodeAt(0) + 127397)).join("") : "";
}

function countryCode(value) {
  return COUNTRY_CODE_BY_NAME.get(searchable(countryName(value))) || "";
}


function makeCountryFlag(country) {
  const code = countryCode(country);
  const flag = document.createElement("span");
  flag.className = "country-flag-badge";
  flag.textContent = code || "🌐";
  flag.setAttribute("aria-hidden", "true");
  if (code) {
    const image = document.createElement("img");
    image.src = `https://flagcdn.com/w80/${code.toLowerCase()}.png`;
    image.alt = "";
    image.addEventListener("error", () => image.remove(), { once: true });
    flag.append(image);
  }
  return flag;
}

function refreshCountryPicker(select) {
  let picker = select.nextElementSibling;
  if (!picker?.classList.contains("country-picker")) {
    picker = document.createElement("details");
    picker.className = "country-picker";
    const summary = document.createElement("summary");
    summary.setAttribute("aria-label", "Filter by country");
    const options = document.createElement("div");
    options.className = "country-picker-options";
    picker.append(summary, options);
    select.after(picker);
    select.hidden = true;
    select.addEventListener("change", () => refreshCountryPicker(select));
    picker.addEventListener("keydown", event => {
      if (event.key === "Escape") { picker.open = false; summary.focus(); }
    });
    document.addEventListener("pointerdown", event => {
      if (!picker.contains(event.target)) picker.open = false;
    });
  }
  const summary = picker.querySelector("summary");
  const options = picker.querySelector(".country-picker-options");
  const current = select.selectedOptions[0];
  summary.replaceChildren(makeCountryFlag(current?.value), document.createTextNode(current?.value || "All countries"));
  options.replaceChildren(...Array.from(select.options, option => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(option.selected));
    button.append(makeCountryFlag(option.value), document.createTextNode(option.value || "All countries"));
    button.addEventListener("click", event => {
      event.preventDefault();
      select.value = option.value;
      picker.open = false;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      summary.focus();
    });
    return button;
  }));
}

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
  all.value = ""; all.textContent = "🌍 All countries";
  select.replaceChildren(all);
  for (const country of countries) {
    const option = document.createElement("option");
    option.value = country; option.textContent = [countryFlag(country), country].filter(Boolean).join(" "); select.append(option);
  }
  select.value = state.country;
  refreshCountryPicker(select);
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
  const country = countryName(job.country);
  organization.textContent = [job.organization, country].filter(Boolean).join(" · ") || "Institution details on source page";
  if (country) organization.prepend(makeCountryFlag(country));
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
  const activeSources = state.sources.filter(source => source.enabled);
  const checkedSources = activeSources.filter(source => source.checked_at || source.pages > 0 || source.error).length;
  $("source-count").title = "Enabled sources attempted in the latest completed scan. A checked source may have no matching vacancies or may reject automated requests.";
  $("source-count").textContent = [checkedSources, activeSources.length].join(" / ");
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

let activeListingLoad = null;
let listingLoadRevision = 0;
function applyListingPayload(data, privateServiceAvailable, revision) {
  if (revision !== listingLoadRevision) return;
  applySiteAppearance(data.siteAppearance);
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
  } else if (privateServiceAvailable === false) {
    $("status-note").hidden = false;
    $("status-note").textContent = "Full listing service is temporarily unavailable. Showing the public preview.";
  }
  updateCountryOptions();
  render();
}

async function readPublicPreview() {
  const response = await fetch(`${DATA_URL}?v=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Listing data is not available yet");
  const data = await response.json();
  data.jobs = Array.isArray(data.jobs) ? data.jobs.slice(0, 2) : [];
  return data;
}

async function loadData({ force = false } = {}) {
  if (activeListingLoad && !force) return activeListingLoad;
  const revision = ++listingLoadRevision;
  const task = (async () => {
    const previewPromise = readPublicPreview().then(data => ({ data, source: "preview" })).catch(error => ({ error, source: "preview" }));
    const privatePromise = fetch("https://scan.irrig8.ir/api/jobs", {
      credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12000),
    }).then(async response => {
      if (!response.ok) throw new Error("Full listing service unavailable");
      return response.json();
    }).then(data => ({ data, private: true, source: "private" })).catch(error => ({ error, source: "private" }));
    const first = await Promise.race([previewPromise, privatePromise]);
    if (first.data && first.private) {
      applyListingPayload(first.data, true, revision);
    } else if (first.data) {
      applyListingPayload(first.data, null, revision);
      const privateResult = await privatePromise;
      if (privateResult.data) applyListingPayload(privateResult.data, true, revision);
      else applyListingPayload(first.data, false, revision);
    } else if (first.source === "private") {
      const preview = await previewPromise;
      if (preview.data) applyListingPayload(preview.data, false, revision);
      else throw first.error || preview.error || new Error("Listing service unavailable");
    } else {
      const privateResult = await privatePromise;
      if (privateResult.data) applyListingPayload(privateResult.data, true, revision);
      else throw privateResult.error || first.error || new Error("Listing service unavailable");
    }
  })().catch(error => {
    if (revision !== listingLoadRevision) return;
    state.jobs = []; state.sources = []; state.updatedAt = "";
    $("last-updated").textContent = "Waiting for the first successful scan";
    $("status-note").hidden = false;
    $("status-note").textContent = "The site is online, but its listing data has not been published yet.";
    updateCountryOptions(); render();
  }).finally(() => { if (activeListingLoad === task) activeListingLoad = null; });
  activeListingLoad = task;
  return task;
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

const professorState = { researchers: [], query: "", country: "", topic: "", sort: "relevance", scope: "all", minMatch: 20, maxMatch: 100, view: "horizontal", shown: 40 };
const professorProfileCache = new Map();
const PROFESSOR_DIRECTORY_CACHE = "irrig8-professor-directory-v1";
let professorDirectoryLoad = null;
let professorDirectoryMeta = { lastScanAt: 0, lastScanCount: 0, sourceCount: 0 };
let professorSeedRecords = [];
let professorProfileObserver = null;
if ("IntersectionObserver" in window) {
  professorProfileObserver = new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    professorProfileObserver.unobserve(entry.target);
    loadOfficialProfile(entry.target.__researcher, entry.target);
  }), { rootMargin: "600px 0px" });
}

function setAppView(app, updateUrl = true) {
  const active = app === "professors" ? "professors" : "phd";
  const previous = document.body.dataset.app;
  document.body.dataset.app = active;
  document.querySelectorAll("[data-app-view]").forEach(view => { view.hidden = view.dataset.appView !== active; });
  document.querySelectorAll("[data-phd-nav]").forEach(link => { link.hidden = active === "professors"; });
  document.querySelectorAll("[data-professor-nav]").forEach(link => { link.hidden = active !== "professors"; });
  const footer = document.querySelector("footer span");
  if (footer) footer.textContent = active === "professors" ? "Irrig8 · Professor Finder" : "Irrig8 · PhD Finder";
  const footerNote = document.querySelector("footer span:last-child");
  if (footerNote) footerNote.textContent = active === "professors"
    ? "Browse a saved directory of researchers whose published interests match Irrig8 topics. Their connection to an open PhD position is shown separately; confirm details on the institution’s official profile."
    : "Listings are collected automatically. Visit the original posting and verify details, funding, eligibility, and deadlines. The site is currently free; report issues through Contact.";
  document.title = active === "professors" ? "Irrig8 · Professor Finder" : "Irrig8 · PhD Finder";
  if (updateUrl && previous !== active) recordUsage("page_view", active === "professors" ? "professors" : "positions");
  if (updateUrl) {
    const url = new URL(location.href);
    if (active === "professors") url.searchParams.set("app", "professors");
    else url.searchParams.delete("app");
    history.replaceState(null, "", url.pathname + url.search + (active === "professors" ? "#professors" : "#positions"));
  }
}

function setupAppChooser() {
  const dialog = $("app-chooser");
  const close = () => { if (dialog.open) dialog.close(); };
  const initial = new URL(location.href).searchParams.get("app");
  setAppView(initial === "professors" ? "professors" : "phd", false);
  $("app-chooser-toggle").addEventListener("click", () => { if (!dialog.open) dialog.showModal(); });
  $("app-chooser-close").addEventListener("click", close);
  dialog.addEventListener("click", event => { if (event.target === dialog) close(); });
  dialog.querySelectorAll("[data-app-choice]").forEach(button => button.addEventListener("click", () => {
    const choice = button.dataset.appChoice;
    recordUsage("app_choice", choice);
    if (choice === "profile") {
      location.href = "https://aliakbarzadeh.faculty.bio";
      return;
    }
    setAppView(choice);
    close();
    if (choice === "professors") { renderProfessors(); loadProfessorDirectory(); }
  }));
  if (initial === "professors") loadProfessorDirectory();
  window.setTimeout(() => { if (!dialog.open) dialog.showModal(); }, 320);
}

function matchingProfessors() {
  const terms = searchable(professorState.query).split(/\s+/).filter(Boolean);
  const list = professorState.researchers.filter(person => {
    if (person.matchPercent < professorState.minMatch || person.matchPercent > professorState.maxMatch) return false;
    if (professorState.country && (person.country || "Not specified") !== professorState.country) return false;
    const confidence = person.confidence || "listed";
    if (professorState.scope === "listed" && confidence !== "listed") return false;
    if (professorState.scope === "related" && confidence === "listed") return false;
    if (professorState.topic && !person.topics.includes(professorState.topic)) return false;
    const text = searchable([person.name, person.role, person.affiliation, person.country, person.confidence, person.topics.join(" "),
      person.interests, person.summary, person.opportunities.map(x => [x.title, x.organization, x.country, x.source].join(" ")).join(" "),
      Object.keys(person.links).join(" ")].join(" "));
    return terms.every(term => text.includes(term));
  });
  if (professorState.sort === "name") list.sort((a,b) => a.name.localeCompare(b.name));
  else if (professorState.sort === "institution") list.sort((a,b) => a.affiliation.localeCompare(b.affiliation) || a.name.localeCompare(b.name));
  else list.sort((a,b) => b.matchPercent - a.matchPercent || a.name.localeCompare(b.name));
  return list;
}

function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0,2).map(part => part[0] || "").join("").toUpperCase();
}

function officialProfileUrl(person) {
  for (const label of ["University", "Institution", "Website"])
    if (/^https:\/\//i.test(person.links?.[label] || "")) return person.links[label];
  return "";
}

function loadOfficialProfile(person, card) {
  if (!person || !card?.isConnected) return;
  const url = officialProfileUrl(person);
  if (!url || professorProfileCache.has(url + "|" + person.name)) {
    if (url && professorProfileCache.has(url + "|" + person.name)) professorProfileCache.get(url + "|" + person.name).then(result => applyProfilePreview(person, card, result));
    return;
  }
  const request = fetch("https://scan.irrig8.ir/api/professor-profile?url=" + encodeURIComponent(url) + "&name=" + encodeURIComponent(person.name), { credentials: "include", cache: "force-cache" })
    .then(response => response.ok ? response.json() : null).catch(() => null);
  professorProfileCache.set(url + "|" + person.name, request);
  request.then(result => applyProfilePreview(person, card, result));
}

function applyProfilePreview(person, card, profile) {
  if (!profile || !card.isConnected) return;
  const photo = card.querySelector(".professor-photo");
  if (profile.personName === person.name && profile.image && photo && !photo.dataset.realPhoto) setProfessorPhoto(photo, person, profile.image);
  if (profile.personName === person.name && profile.email && !person.email) {
    person.email = profile.email;
    renderProfessorEmail(card.querySelector(".professor-email"), person);
  }
  if (person.profileIsDirectory) return;
  const role = card.querySelector(".professor-role");
  if (role && profile.role && (!person.role || !person.role.trim())) role.textContent = profile.role;
  for (const [label, url] of Object.entries(profile.links || {})) {
    if (person.links[label]) continue;
    person.links[label] = url;
    const links = card.querySelector(".professor-links");
    if (!links) continue;
    const fallback = [...links.querySelectorAll("a")].find(anchor => anchor.textContent === `Search ${label}` || (label === "Scholar" && anchor.textContent === "Search Google Scholar"));
    if (fallback) { fallback.href = url; fallback.textContent = label === "Scholar" ? "Google Scholar" : label; }
    else {
      const anchor = document.createElement("a"); anchor.href = url; anchor.target = "_blank"; anchor.rel = "noopener noreferrer";
      anchor.textContent = label === "Scholar" ? "Google Scholar" : label; links.append(anchor);
    }
  }
  const description = profile.description;
  if (description && !card.querySelector(".professor-bio")) {
    const shouldRefreshSearch = !person.summary;
    person.summary = description;
    const bio = document.createElement("p");
    bio.className = "professor-bio"; bio.textContent = "Official profile: " + description;
    card.querySelector(".professor-card-main")?.append(bio);
    if (shouldRefreshSearch && professorState.query) renderProfessors();
  }
}


function professorPhotoProxyUrl(person) {
  const profileUrl = officialProfileUrl(person);
  if (!profileUrl) return "";
  const proxy = new URL("https://scan.irrig8.ir/api/professor-photo");
  proxy.searchParams.set("profile", profileUrl); proxy.searchParams.set("name", person.name); proxy.searchParams.set("v", "2");
  
  return proxy.href;
}

function setProfessorPhoto(container, person, url) {
  const avatar = () => {
    delete container.dataset.realPhoto;
    const image = document.createElement("img");
    const hair = person.avatar === "female" ? '<path d="M27 55V35a23 25 0 0 1 46 0v20H60V36H40v19Z" fill="#355165"/>' : person.avatar === "male" ? '<path d="M29 34a21 23 0 0 1 42 0v5C59 37 51 24 42 30l-13 9Z" fill="#355165"/>' : '';
    image.src = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="10" fill="#e2eef0"/><path d="M12 100c1-26 17-40 38-40s37 14 38 40" fill="#557f91"/>' + hair + '<circle cx="50" cy="40" r="18" fill="#c2d4d8"/><path d="M36 65l14 12 14-12" fill="#f4f8f8"/></svg>');
    image.alt = "Illustrated placeholder avatar (not an actual photograph)";
    container.replaceChildren(image);
  };
  avatar();
  if (!/^https:\/\//i.test(url || "")) return;
  const proxyUrl = professorPhotoProxyUrl(person);
  const load = (source, proxied = false) => {
    const image = new Image();
    image.alt = person.name;
    image.referrerPolicy = proxied ? "no-referrer" : "strict-origin-when-cross-origin";
    if (proxied) image.crossOrigin = "anonymous";
    image.onload = () => { container.dataset.realPhoto = "yes"; container.replaceChildren(image); };
    image.onerror = () => {
      if (container.dataset.realPhoto) return;
      if (!proxied && proxyUrl) load(proxyUrl, true);
      else avatar();
    };
    image.src = source;
  };
  load(url);
}

function renderProfessorEmail(container, person) {
  if (!container) return;
  container.replaceChildren();
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(person.email || "")) {
    const link = document.createElement("a");
    link.href = "mailto:" + person.email;
    link.textContent = person.email;
    container.append(link);
  } else container.textContent = "Email not yet verified";
}
function renderProfessorCard(person) {
  const card = document.createElement("article"); card.className = "professor-card";
  const photo = document.createElement("div"); photo.className = "professor-photo"; photo.setAttribute("aria-label", "Profile photo of " + person.name);
  setProfessorPhoto(photo, person, person.photoUrl);
  const main = document.createElement("div"); main.className = "professor-card-main";
  const name = document.createElement("h3"); name.textContent = person.name;
  const role = document.createElement("p"); role.className = "professor-role"; role.textContent = person.role || "Academic role not stated in the source";
  const institution = document.createElement("p"); institution.className = "professor-institution";
  const country = countryName(person.country || person.opportunities.map(item => item.country).find(Boolean)) || "";
  institution.textContent = [person.affiliation, country].filter(Boolean).join(" · ") || "Institution not stated";
  if (country) institution.prepend(makeCountryFlag(country));
  const tags = document.createElement("div"); tags.className = "professor-tags";
  const confidence = document.createElement("span"); confidence.className = "tag confidence";
  confidence.textContent = person.confidence === "related" ? "Related researcher · supervision unconfirmed"
    : person.confidence === "contact" ? "Advertised contact · supervision unconfirmed" : "Named in project listing";
  tags.append(confidence);
  const matchTag = document.createElement("span"); matchTag.className = "tag confidence"; matchTag.textContent = `${person.matchPercent}% topic match`; tags.append(matchTag);
  if (person.topics.length) {
    const contextLabel = document.createElement("span"); contextLabel.className = "professor-context-label"; contextLabel.textContent = "Research-interest areas"; tags.append(contextLabel);
    person.topics.forEach(topic => { const tag = document.createElement("span"); tag.className = "tag"; tag.textContent = topic; tags.append(tag); });
  }
  const email = document.createElement("p"); email.className = "professor-email";
  renderProfessorEmail(email, person);
  main.append(name, role, institution, email, tags);
  const interests = document.createElement("p"); interests.className = "professor-bio";
  interests.textContent = person.interests || person.summary || "Research interests are described on the official profile.";
  main.append(interests);
  const links = document.createElement("div"); links.className = "professor-links";
  const existing = { ...person.links };
  const query = [person.name, person.affiliation].filter(Boolean).join(" ");
  if (!existing.LinkedIn) existing["Search LinkedIn"] = "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(query);
  if (!existing.Scholar) existing["Search Google Scholar"] = "https://scholar.google.com/scholar?q=" + encodeURIComponent(query);
  for (const [label, url] of Object.entries(existing)) {
    if (!/^https:\/\//i.test(url)) continue;
    const link = document.createElement("a"); link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
    link.textContent = label === "Scholar" ? "Google Scholar" : label; links.append(link);
  }
  main.append(links);
  const associated = document.createElement("div"); associated.className = "professor-associated";
  const associatedCount = document.createElement("span"); associatedCount.textContent = person.opportunities.length
    ? person.opportunities.length + (person.opportunities.length === 1 ? " linked opportunity" : " linked opportunities")
    : "Not linked to a current listed position";
  associated.append(associatedCount);
  if (person.opportunities.length) {
    const details = document.createElement("details"); details.className = "professor-opportunities";
    const summary = document.createElement("summary"); summary.textContent = "View linked opportunities";
    const entries = document.createElement("div"); entries.className = "professor-opportunity-links";
    for (const opportunity of person.opportunities) {
      if (!/^https:\/\//i.test(opportunity.url)) continue;
      const link = document.createElement("a"); link.href = opportunity.url; link.target = "_blank"; link.rel = "noopener noreferrer";
      link.textContent = opportunity.title; entries.append(link);
    }
    details.append(summary, entries); associated.append(document.createElement("br"), details);
  }
  card.append(photo, main, associated);
  card.__researcher = person;
  if (professorProfileObserver) professorProfileObserver.observe(card);
  else loadOfficialProfile(person, card);
  return card;
}

function renderProfessors() {
  const all = matchingProfessors();
  const visible = all.slice(0, professorState.shown);
  const list = $("professor-list"); list.replaceChildren(...visible.map(renderProfessorCard));
  list.dataset.view = professorState.view;
  $("professor-count").textContent = String(professorState.researchers.length);
  $("professor-empty").hidden = all.length > 0;
  let loadMore = $("professor-load-more");
  if (!loadMore) {
    loadMore = document.createElement("button"); loadMore.id = "professor-load-more"; loadMore.className = "secondary-button professor-load-more"; loadMore.type = "button";
    loadMore.addEventListener("click", () => { professorState.shown += 40; renderProfessors(); });
    list.after(loadMore);
  }
  loadMore.hidden = all.length <= visible.length;
  loadMore.textContent = `Load more researchers (${Math.min(40, all.length - visible.length)} more)`;
  if (all.length !== professorState.researchers.length) $("professor-count").textContent = `${all.length} shown · ${professorState.researchers.length} total`;
}

function setProfessorCountryOptions() {
  const select = $("professor-country");
  const countries = [...new Set(professorState.researchers.map(person => countryName(person.country || person.opportunities.map(item => item.country).find(Boolean))).filter(Boolean))].sort((a,b) => a.localeCompare(b));
  select.replaceChildren(new Option("🌍 All countries", ""));
  countries.forEach(country => select.append(new Option([countryFlag(country), country].filter(Boolean).join(" "), country)));
  if (countries.includes(professorState.country)) select.value = professorState.country; else professorState.country = "";
  refreshCountryPicker(select);
}

function normalizeProfessorRecord(person, seed = false) {
  if (!person || typeof person.name !== "string" || !person.name.trim()) return null;
  const profileUrl = person.profileUrl || person.profile_url || person.links?.University || "";
  const sourceUrl = person.sourceUrl || person.source_url || person.links?.["Official source"] || "";
  const topics = Array.isArray(person.topics) ? person.topics.filter(topic => ["Irrigation", "Water resources", "Drainage", "Drought and heat", "Crop water relations"].includes(topic)) : [];
  const interests = String(person.interests || person.summary || "").trim();
  return {
    ...person,
    name: person.name.trim(),
    country: countryName(person.country || "") || String(person.country || ""),
    role: String(person.role || "").trim(),
    affiliation: String(person.affiliation || "").trim(),
    interests,
    summary: interests,
    topics,
    links: { ...(profileUrl ? { University: profileUrl } : {}), ...(sourceUrl ? { "Official source": sourceUrl } : {}), ...(person.links || {}) },
    confidence: person.confidence || "related",
    matchPercent: Number(person.matchPercent) || Math.min(90, 60 + topics.length * 6),
    opportunities: Array.isArray(person.opportunities) ? person.opportunities : [],
  };
}

function professorWebsiteCount(records) {
  return new Set(records.map(person => person.sourceUrl || person.source_url || person.links?.["Official source"] || person.profileUrl || person.links?.University)
    .filter(Boolean).map(value => { try { return new URL(value).hostname; } catch { return ""; } }).filter(Boolean)).size;
}

function updateProfessorDirectoryStatus() {
  const count = professorState.researchers.length;
  $("professor-count").textContent = String(count);
  $("professor-source-count").textContent = String(professorDirectoryMeta.sourceCount || professorWebsiteCount(professorState.researchers));
  const latest = professorDirectoryMeta.lastScanAt
    ? `Last scan: ${formatDate(new Date(professorDirectoryMeta.lastScanAt * 1000).toISOString(), { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · ${professorDirectoryMeta.lastScanCount} found.`
    : "No manual scan yet.";
  const status = $("professor-search-status");
  status.classList.remove("error");
  status.textContent = `${count} relevant researchers saved. ${latest} Browse now or refresh from current listings.`;
}

function mergeProfessorDirectory(primary, secondary) {
  const merged = new Map();
  for (const record of [...primary, ...secondary]) {
    const person = normalizeProfessorRecord(record);
    if (!person) continue;
    const key = searchable(person.name);
    const previous = merged.get(key);
    if (!previous) { merged.set(key, person); continue; }
    merged.set(key, {
      ...previous, ...person,
      affiliation: person.affiliation || previous.affiliation,
      country: person.country || previous.country,
      role: person.role || previous.role,
      email: person.email || previous.email,
      photoUrl: person.photoUrl || previous.photoUrl,
      avatar: person.avatar || previous.avatar,
      interests: person.interests || previous.interests,
      summary: person.summary || previous.summary,
      topics: [...new Set([...previous.topics, ...person.topics])],
      links: { ...previous.links, ...person.links },
      opportunities: [...new Map([...previous.opportunities, ...person.opportunities].map(item => [item.url, item])).values()],
      confidence: previous.confidence === "listed" || person.confidence === "listed" ? "listed" : "related",
      matchPercent: Math.max(previous.matchPercent || 0, person.matchPercent || 0),
    });
  }
  return [...merged.values()];
}

async function loadProfessorDirectory({ refresh = false } = {}) {
  if (professorDirectoryLoad && !refresh) return professorDirectoryLoad;
  professorDirectoryLoad = (async () => {
    const cached = (() => { try { return JSON.parse(localStorage.getItem(PROFESSOR_DIRECTORY_CACHE) || "null"); } catch { return null; } })();
    if (cached?.researchers?.length) {
      professorState.researchers = cached.researchers.map(person => normalizeProfessorRecord(person)).filter(Boolean);
      professorDirectoryMeta = { ...professorDirectoryMeta, ...(cached.meta || {}) };
      setProfessorCountryOptions(); renderProfessors(); updateProfessorDirectoryStatus();
    }
    let seed = [];
    try {
      const response = await fetch("researchers.json?v=8", { cache: "force-cache", signal: AbortSignal.timeout(7000) });
      if (response.ok) {
        const data = await response.json();
        seed = (Array.isArray(data.researchers) ? data.researchers : []).map(person => normalizeProfessorRecord(person, true)).filter(Boolean);
        professorSeedRecords = seed;
        if (seed.length && !professorState.researchers.length) professorState.researchers = seed;
        else if (seed.length) professorState.researchers = mergeProfessorDirectory(professorState.researchers, seed);
        professorDirectoryMeta.sourceCount = professorWebsiteCount(seed);
        setProfessorCountryOptions(); renderProfessors(); updateProfessorDirectoryStatus();
      }
    } catch { /* Use the last saved directory if the static catalogue is temporarily unavailable. */ }
    try {
      const response = await fetch("https://scan.irrig8.ir/api/professors", {
        credentials: "include", cache: "no-store", signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("Saved researcher directory unavailable");
      const data = await response.json();
      const incoming = Array.isArray(data.researchers) ? data.researchers : [];
      professorState.researchers = mergeProfessorDirectory(incoming, seed);
      professorDirectoryMeta = { lastScanAt: Number(data.lastScanAt || 0), lastScanCount: Number(data.lastScanCount || 0),
        sourceCount: Number(data.sourceCount || professorDirectoryMeta.sourceCount || 0) };
      professorState.shown = Math.max(professorState.shown, 40);
      setProfessorCountryOptions(); renderProfessors(); updateProfessorDirectoryStatus();
      try { localStorage.setItem(PROFESSOR_DIRECTORY_CACHE, JSON.stringify({ researchers: professorState.researchers, meta: professorDirectoryMeta })); } catch {}
    } catch {
      if (!professorState.researchers.length && seed.length) professorState.researchers = seed;
      setProfessorCountryOptions(); renderProfessors(); updateProfessorDirectoryStatus();
    }
  })().finally(() => { professorDirectoryLoad = null; });
  return professorDirectoryLoad;
}

function setupProfessorFinder() {
  const challenge = createSecurityChallenge("professor-search-challenge", "professor_search");
  const button = $("professor-search-button");
  button.addEventListener("click", async () => {
    if (!setButtonBusy(button, true, "Refreshing researchers…")) return;
    const status = $("professor-search-status"); status.classList.remove("error"); status.textContent = "Checking security and refreshing researchers from current listings…";
    try {
      const token = await challenge.token();
      const response = await fetch("https://scan.irrig8.ir/api/professors/search", { method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ turnstileToken: token }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "The researcher search could not finish.");
      professorState.researchers = mergeProfessorDirectory(Array.isArray(data.researchers) ? data.researchers : [], professorSeedRecords);
      professorDirectoryMeta = { lastScanAt: Number(data.lastScanAt || 0), lastScanCount: Number(data.lastScanCount || data.scanCount || 0),
        sourceCount: Number(data.sourceCount || professorDirectoryMeta.sourceCount || 0) };
      professorState.shown = 40;
      setProfessorCountryOptions(); renderProfessors();
      updateProfessorDirectoryStatus();
      status.textContent = `Latest search: ${data.scanCount || 0} researchers from ${data.searchedPositions || 0} listings. Directory: ${professorState.researchers.length}. Supervision is unconfirmed unless a listing names the researcher.`;
      try { localStorage.setItem(PROFESSOR_DIRECTORY_CACHE, JSON.stringify({ researchers: professorState.researchers, meta: professorDirectoryMeta })); } catch {}
    } catch (error) {
      status.classList.add("error"); status.textContent = error.message || "The researcher search could not finish. Please try again.";
    } finally { challenge.reset(); setButtonBusy(button, false); }
  });
  $("professor-search-input").addEventListener("input", event => { professorState.query = event.target.value; professorState.shown = 40; renderProfessors(); });
  $("professor-country").addEventListener("change", event => { professorState.country = event.target.value; professorState.shown = 40; renderProfessors(); });
  $("professor-topic").addEventListener("change", event => { professorState.topic = event.target.value; professorState.shown = 40; renderProfessors(); });
  $("professor-sort").addEventListener("change", event => { professorState.sort = event.target.value; renderProfessors(); });
  document.querySelectorAll("[data-professor-scope]").forEach(button => button.addEventListener("click", () => {
    professorState.scope = button.dataset.professorScope;
    document.querySelectorAll("[data-professor-scope]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    professorState.shown = 40; renderProfessors();
  }));
  document.querySelectorAll("[data-professor-view]").forEach(button => button.addEventListener("click", () => {
    professorState.view = button.dataset.professorView;
    document.querySelectorAll("[data-professor-view]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    $("professor-list").dataset.view = professorState.view;
  }));
  const changeRange = changed => {
    let min = Number($("professor-match-min").value), max = Number($("professor-match-max").value);
    if (min > max) { if (changed === "min") $("professor-match-max").value = max = min; else $("professor-match-min").value = min = max; }
    professorState.minMatch = min; professorState.maxMatch = max;
    $("professor-match-value").textContent = min + "–" + max + "%"; professorState.shown = 40; renderProfessors();
  };
  $("professor-match-min").addEventListener("input", () => changeRange("min"));
  $("professor-match-max").addEventListener("input", () => changeRange("max"));
}

function setupUsageAnalytics() {
  const app = appAnalyticsName();
  let filterTimer = 0, pendingFilter = "";
  const scheduleFilterEvent = dimension => {
    pendingFilter = dimension;
    clearTimeout(filterTimer);
    filterTimer = window.setTimeout(() => { if (pendingFilter) recordUsage("filter_change", pendingFilter); }, 700);
  };
  let countedVisit = false;
  try {
    countedVisit = sessionStorage.getItem("irrig8-visit-counted") === "yes";
    if (!countedVisit) sessionStorage.setItem("irrig8-visit-counted", "yes");
  } catch {}
  if (!countedVisit) recordUsage("visit", app);
  recordUsage("page_view", app);
  const heartbeat = () => { if (document.visibilityState === "visible") recordUsage("heartbeat", ""); };
  heartbeat();
  window.setInterval(heartbeat, 30000);
  document.addEventListener("visibilitychange", heartbeat);

  document.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const scanButton = event.target.closest("#manual-scan");
    if (scanButton) recordUsage("scan_start", "positions");
    if (event.target.closest("#account-toggle")) recordUsage("account_action", "account_panel");
    if (event.target.closest("#account-logout")) recordUsage("account_action", "sign_out");
    const scope = event.target.closest("#phd-app-view .scope button, #professor-app-view [data-professor-scope]");
    if (scope) recordUsage("filter_change", scope.closest("#professor-app-view") ? "professors:scope" : "positions:scope");
    const anchor = event.target.closest("a[href]");
    if (!anchor) return;
    let category = "other";
    const professorCard = anchor.closest(".professor-card");
    if (anchor.closest("#contact") || /^mailto:/i.test(anchor.getAttribute("href") || "")) category = "contact";
    else if (professorCard) category = "professor";
    else if (anchor.closest(".job-card")) category = "position";
    else if (anchor.closest("nav") || (anchor.getAttribute("href") || "").startsWith("#")) category = "navigation";
    else {
      try { category = new URL(anchor.href, location.href).origin === location.origin ? "internal" : "external"; }
      catch { category = "other"; }
    }
    recordUsage("link_click", category);
    if (category === "position") recordUsage("position_open", "positions");
    if (category === "professor" && !anchor.closest(".professor-opportunity-links"))
      recordUsage("professor_profile_open", "professors");
  });

  const filterFields = {
    "country-filter": "positions:country", "topic-filter": "positions:topic", "funding-filter": "positions:funding",
    "sort-select": "positions:sort", "professor-country": "professors:country", "professor-topic": "professors:topic",
    "professor-sort": "professors:sort",
  };
  document.addEventListener("change", event => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    const dimension = filterFields[target.id];
    if (dimension) recordUsage("filter_change", dimension);
    if (target.id === "search-input") recordUsage("search", "positions");
    if (target.id === "professor-search-input") recordUsage("search", "professors");
  });
  document.addEventListener("input", event => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== "range") return;
    if (["match-min", "match-max"].includes(target.id)) scheduleFilterEvent("positions:match");
    if (["professor-match-min", "professor-match-max"].includes(target.id)) scheduleFilterEvent("professors:match");
  });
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
if (new URL(location.href).searchParams.get("app") !== "professors") loadData();

setupAppChooser();
setupProfessorFinder();
setupUsageAnalytics();

function showLoginHelp(id, message) {
  const node = $(id);
  node.classList.add("error");
  const link = document.createElement("a");
  link.href = "#contact";
  link.textContent = "Message the administrator";
  node.replaceChildren(document.createTextNode(message + " Forgot your sign-in details? "), link,
    document.createTextNode(" using the form below. Never include your password."));
}
