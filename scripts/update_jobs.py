"""Check configured public job pages and RSS/Atom feeds for relevant PhD listings."""

from __future__ import annotations

import html
import ipaddress
import json
import os
import re
import socket
import unicodedata
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, replace, field
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote, urlencode, urljoin, urlsplit, urlunsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCES_FILE = ROOT / "sources.json"
DATA_FILE = ROOT / "jobs.json"
DEFAULT_KEYWORDS = ["irrigat", "drainage", "water resources", "water management", "agricultural water",
                    "drought", "heat stress", "crop water", "soil moisture", "water productivity",
                    "agrohydrology", "rainfed agriculture", "water use efficiency"]
CUSTOM_KEYWORDS = None
USER_AGENT = "IrrigationPhDFinder/2.0 (+https://github.com/alipirans1550/irrigation-phd-tracker)"
MAX_PAGE_BYTES = 5_000_000
RETENTION_DAYS = 7
STALE_LISTING_DAYS = 90
MAX_LISTING_TEXT = 2400
MAX_LISTING_LINKS = 6
EXCLUDED_COUNTRIES = set()
VOID_TAGS = {
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
}
SKIP_TEXT_TAGS = {"script", "style", "noscript", "svg", "template"}
CARD_CLASS_HINTS = (
    "-card",
    "card-",
    "teaser",
    "listing",
    "result",
    "vacancy",
    "job-item",
    "position-item",
    "opportunity-item",
    "post-outer",
    "entry-content",
)
NAV_CLASS_HINTS = (
    "navigation",
    "navbar",
    "menu",
    "breadcrumb",
    "post-label",
    "label-list",
    "tag-list",
    "category-list",
    "pagination",
    "social",
    "share",
    "sidebar",
    "widget",
)

# High-recall research phrases from field research: field irrigation,
# deficit irrigation/PRD, rice, water productivity, soil moisture, crop response,
# and drought/heat stress. Keep the PhD requirement in make_job() so these terms
# broaden subject coverage without turning ordinary job pages into results.
TOPIC_TERMS = {
    "Irrigation": (
        "irrigation",
        "irrigated",
        "irrigate",
        "irrigation scheduling",
        "deficit irrigation",
        "regulated deficit irrigation",
        "rdi",
        "partial root zone drying",
        "partial root-zone drying",
        "prd irrigation",
        "alternate partial root zone drying",
        "furrow irrigation",
        "raised bed irrigation",
        "raised-bed irrigation",
        "aerobic rice",
        "rice irrigation",
        "irrigation in rice",
        "rice water management",
        "raised bed rice",
        "furrow irrigated rice",
        "drip irrigation",
        "precision irrigation",
        "water saving irrigation",
        "water application",
        "irrigation management",
        "irrigation evaluation",
        "irrigation system design",
        "pressurized irrigation",
        "riego",
        "regadio",
        "area regada",
        "peppermint irrigation",
        "peppermint water stress",
        "irrigation of medicinal plants",
        "water productivity of medicinal plants",
        "essential oil yield irrigation",
    ),
    "Water resources": (
        "agricultural water",
        "agricultural water management",
        "water resources",
        "water management",
        "water productivity",
        "crop water productivity",
        "irrigation water productivity",
        "water use efficiency",
        "water-use efficiency",
        "irrigation efficiency",
        "water conservation",
        "water reuse",
        "water balance",
        "soil water balance",
        "crop water management",
        "irrigation water use",
        "water yield trade off",
        "water yield trade offs",
        "water yield quality trade off",
        "water yield quality trade offs",
        "water-yield-quality trade-offs",
        "uso eficiente del agua",
        "eficiencia hidrica",
        "gestion del agua",
        "gestion de los recursos hidricos",
        "recursos hidricos",
        "productividad del agua",
    ),
    "Drainage": (
        "drainage",
        "drainage engineering",
        "subsurface drainage",
        "agricultural drainage",
        "waterlogging",
        "drenaje agricola",
    ),
    "Drought and heat": (
        "drought",
        "drought stress",
        "drought resilience",
        "drought adaptation",
        "heat stress",
        "heatwave",
        "heat wave",
        "hydrothermal stress",
        "water stress",
        "water deficit",
        "soil water deficit",
        "abiotic stress",
        "plant stress physiology",
        "crop stress physiology",
        "crop response to drought",
        "climate stress",
        "climate resilience in agriculture",
        "physiological response to drought",
        "plant physiology under drought",
        "plant physiology under water stress",
        "sequia",
        "estres hidrico",
        "resiliencia a la sequia",
    ),
    "Crop water relations": (
        "crop water relations",
        "crop water use",
        "crop response to irrigation",
        "crop response to drought",
        "crop response to water stress",
        "plant water relations",
        "plant-water relations",
        "soil plant water",
        "soil moisture",
        "soil moisture monitoring",
        "soil moisture dynamics",
        "soil moisture deficit",
        "soil water content",
        "root zone moisture",
        "root-zone moisture",
        "root zone water",
        "root water uptake",
        "root length density",
        "plant stress physiology",
        "crop stress physiology",
        "plant phenotyping under drought",
        "crop phenotyping for water stress",
        "time domain reflectometry",
        "gravimetric soil moisture",
        "tdr",
        "spad",
        "humedad del suelo",
        "agua del suelo",
        "relaciones hidricas de las plantas",
    ),
}


def now_iso() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat()


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].split(":")[-1].lower()


def child_text(element: ET.Element, *names: str) -> str:
    wanted = {name.lower() for name in names}
    for child in list(element):
        if local_name(child.tag) in wanted:
            value = " ".join(child.itertext()).strip()
            if value:
                return value
    return ""


def clean_html(value: str) -> str:
    value = html.unescape(value or "")
    value = re.sub(r"(?is)<(script|style).*?>.*?</\1>", " ", value)
    value = re.sub(r"(?s)<[^>]+>", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def parse_date(value: str) -> str | None:
    if not value:
        return None
    value = re.sub(r"(?<=\d)\s*(st|nd|rd|th)\b", "", value.strip(), flags=re.IGNORECASE)
    value = re.sub(r"\bSept\b", "Sep", value, flags=re.IGNORECASE)
    if re.fullmatch(r"\d{1,2}\s+[A-Za-z]{3,9}", value):
        value = f"{value} {datetime.now(UTC).year}"
    parsed = None
    for fmt in (
        "%d %B %Y",
        "%d %b %Y",
        "%B %d, %Y",
        "%b %d, %Y",
        "%B %d %Y",
        "%b %d %Y",
        "%Y-%m-%d",
        "%Y/%m/%d",
        "%d/%m/%Y",
        "%d.%m.%Y",
        "%d-%m-%Y",
    ):
        try:
            parsed = datetime.strptime(value, fmt).replace(tzinfo=UTC)
            break
        except ValueError:
            continue
    if parsed is None:
        try:
            parsed = parsedate_to_datetime(value)
        except (TypeError, ValueError, OverflowError):
            try:
                parsed = datetime.fromisoformat(value)
            except ValueError:
                return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).replace(microsecond=0).isoformat()


def normalize_url(value: str) -> str:
    value = (value or "").strip()
    if not value:
        return ""
    parts = urlsplit(value)
    if (
        parts.scheme.lower() not in {"http", "https"}
        or not parts.hostname
        or parts.username is not None
        or parts.password is not None
    ):
        return ""
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path, parts.query, parts.fragment))


def validate_public_source_url(value: str) -> str:
    normalized = normalize_url(value)
    if not normalized:
        raise ValueError("Source URL must use http or https")
    parts = urlsplit(normalized)
    hostname = (parts.hostname or "").lower().rstrip(".")
    if (
        not hostname
        or hostname in {"localhost", "localhost.localdomain"}
        or hostname.endswith((".local", ".internal", ".localhost"))
    ):
        raise ValueError("Local and internal network addresses are not allowed")
    try:
        addresses = {ipaddress.ip_address(hostname)}
    except ValueError:
        try:
            addresses = {
                ipaddress.ip_address(result[4][0])
                for result in socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
            }
        except OSError as exc:
            raise ValueError(f"Could not resolve source host: {exc}") from exc
    if not addresses or any(not address.is_global for address in addresses):
        raise ValueError("Source must resolve only to public internet addresses")
    return normalized


# General job boards need evidence of a doctoral opening, not just a PhD requirement.
PHD_RE = re.compile(
    r"\b(?:ph\.?\s*d|dphil|doctoral|doctorate|doctorad\w*|studentships?|predoctoral|doktora?nd\w*|"
    r"promovendus|doctorant\w*|contrat doctoral|th[èe]se|doktorgradsstipendiat)\b",
    re.IGNORECASE,
)
OTHER_ROLE = re.compile(
    r"\b(?:post[\s-]?doc\w*|post[\s-]?doctor\w*|professors?|lecturer|internship|"
    r"senior scientist|research technician|research associate|assistant professor|"
    r"research fellow|research scientist|programme manager)\b",
    re.IGNORECASE,
)
CLOSED = re.compile(
    r"\((?:closed|expired|filled)\)|\b(?:applications? (?:are |have )?(?:now )?closed|"
    r"position (?:has been |is )filled|deadline (?:has )?passed|no longer accepting applications)\b",
    re.IGNORECASE,
)
AG = re.compile(
    r"\b(?:agri\w*|agro\w*|arable|cropp?\w*|cultiv\w*|farm\w*|rice|arroz|maize|wheat|horticultur\w*|"
    r"vineyard\w*|viticulture|grasslands?|pasture\w*|rainfed|food production|food security|"
    r"plant physiology|plant water|root zone|plant soil|soil plant)\b"
)
WATER = re.compile(
    r"\b(?:water|rainfall|runoff|evaporation|transpiration|hydrolog\w*|"
    r"irrigat\w*|riego\w*|regad\w*|agua\w*|hidric\w*|groundwater|drought\w*|sequia\w*|"
    r"salinity|heat|soil moisture|humedad del suelo|dryland\w*|hydroclimat\w*)\b"
)
OFF_SUBJECT = re.compile(
    r"\b(?:antarcti\w*|mars|glaci\w*|icebergs?|firn|seismic|landslide\w*|malaria|"
    r"pipelines?|data centres?|ice sheet|deglaciat\w*|holocene|geologic past|mems sensors?|wastewater|microplastics?|geothermal|heat engines?|palaeo\w*|"
    r"magmat\w*|hydrothermal liquefaction|drinking water|tumou?rs?|cancer|human health)\b"
)
BROAD = {
    "Water resources": r"\b(?:groundwater|aquifers?|hydrogeolog\w*|(?:eco)?hydrolog(?:y|ic|ical)|"
    r"hydroclimat\w*|water (?:security|scarcity|availability|allocation|budget\w*|demand|storage)|"
    r"water (?:and carbon )?footprint|water[ -]level management|catchment management|water decision making|water supply|watershed management|"
    r"uso eficiente del agua|eficiencia hidrica|gestion del agua|recursos hidricos|productividad del agua)\b",
    "Crop water relations": r"\b(?:evapotranspiration|water uptake|water acquisition|water retention|"
    r"root water|soil water|plant hydraulics|soil plant interactions?|plant soil interactions?|"
    r"plant water use|stomatal conductance|crop coefficients?|vapou?r pressure deficit)\b",
    "Drought and heat": r"\b(?:drought\w*|sequia\w*|estres hidrico|resiliencia a la sequia|heatwaves?|heat waves?|heat tolerance|climate extremes|dry spells?|hydrothermal stress\w*)\b",
    "Drainage": r"\b(?:waterlogged|land drainage|drenaje agricola|soil salinity|agricultural runoff|tile drains?)\b",
    "Irrigation": r"\b(?:irrigat\w*|riego\w*|regad\w*|irrigaci[oó]n|bew[aä]sserung|fertigation|root zone drying|alternate wetting and drying)\b",
}
TOPIC_RE = {
    name: re.compile(
        r"\b(?:"
        + "|".join(re.escape(s.replace("-", " ")) for s in sorted(values, key=len, reverse=True))
        + r")\b|"
        + BROAD[name]
    )
    for name, values in TOPIC_TERMS.items()
}
DOMAIN = re.compile(
    r"\b(?:agricultur\w*|agronom\w*|crop\w*|cultiv\w*|farm\w*|soil\w*|suelo\w*|agua\w*|riego\w*|"
    r"hydro\w*|water\w*|"
    r"plant physiolog\w*|irrigat\w*|drought\w*|viticultur\w*|grasslands?|dryland\w*|"
    r"evapotranspiration|agroecolog\w*|rainfed)\b"
)
MONTH = r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
DAY = r"\d{1,2}(?:\s*(?:st|nd|rd|th))?"
DATE_PAT = rf"(?:20\d\d[/-]\d{{1,2}}[/-]\d{{1,2}}|{DAY}\s+{MONTH}\s+20\d\d|{MONTH}\s+{DAY},?\s+20\d\d|\d{{1,2}}[./-]\d{{1,2}}[./-]20\d\d)"
DATES = re.compile(rf"(?<!\d){DATE_PAT}(?!\d)", re.IGNORECASE)
DUE = re.compile(
    r"\b(?:deadline|closing date|closes?(?:\s+(?:at|on))?|apply by|last application date|"
    r"application due|applications? (?:until|close)|ansøgningsfrist|sista ansökningsdag)\b",
    re.IGNORECASE,
)
TEHRAN = ZoneInfo("Asia/Tehran")


def today():
    return datetime.now(TEHRAN).date()


def plain(value):
    normalized = unicodedata.normalize("NFKD", str(value).casefold())
    normalized = "".join(char for char in normalized if not unicodedata.combining(char))
    return re.sub(r"[\W_]+", " ", normalized).strip()


def extract_date(text, prefix=DUE):
    for label in prefix.finditer(text):
        part = text[label.end() : label.end() + 100]
        if re.match(r"\s*:?\s*(?:until filled|open until|rolling|not specified)", part, re.IGNORECASE):
            return ""
        m = DATES.search(part)
        if m and (date := parse_date(m.group())):
            return date[:10]
    return ""


def short_date(value, posted=False):
    """Josh's board omits the year for dates in this calendar year."""
    value = value.strip()
    if re.fullmatch(rf"\d{{1,2}}\s+{MONTH}", value, re.IGNORECASE):
        value += " " + str(datetime.now(UTC).year)
    date = parse_date(value)
    if date and posted and datetime.fromisoformat(date).date() > today() + timedelta(days=2):
        return str(int(date[:4]) - 1) + date[4:]
    return date


def infer_country(text):
    if re.search(r"\b(?:U\.?S\.?A|United States(?: of America)?)\b|,\s*U\.?S\.?$", text, re.IGNORECASE):
        return "United States"
    for country in (
        "United Kingdom",
        "UK",
        "Canada",
        "Australia",
        "New Zealand",
        "Germany",
        "France",
        "Italy",
        "Denmark",
        "Sweden",
        "Norway",
        "Finland",
        "Netherlands",
        "Belgium",
        "Switzerland",
        "Austria",
        "Spain",
        "Portugal",
        "Ireland",
        "Poland",
        "Czech Republic",
        "Armenia",
        "Japan",
        "China",
        "India",
        "Brazil",
        "Morocco",
        "South Africa",
        "Greece",
        "Luxembourg",
        "Iceland",
        "Hungary",
        "Chile",
        "Mexico",
        "South Korea",
        "Egypt",
        "Türkiye",
        "Turkey",
        "Singapore",
        "Saudi Arabia",
        "Israel",
        "Pakistan",
        "Taiwan",
    ):
        if re.search(rf"\b{country}\b", text, re.IGNORECASE):
            return "United Kingdom" if country == "UK" else country
    return ""


def funding(text):
    phrase = plain(text)
    if re.search(r"\b(?:self funded|unfunded|no funding available)\b", phrase):
        return "Self-funded / no funding"
    if re.search(r"uk students only|only (?:available )?to uk|uk applicants only|home students only", phrase):
        return "UK funding only"
    if re.search(
        r"competition funded|funding competition|competitive funding|competition for funding", phrase
    ):
        return "Competitive funding"
    if re.search(r"\b(?:fully funded|full funding|full studentship)\b", phrase):
        return "Fully funded"
    if re.search(r"\b(?:salary|salaried|phd contract|predoctoral research contract)\b", phrase):
        return "Paid position / contract"
    if re.search(r"\b(?:funded|studentships?|scholarships?|stipend|fellowship)\b", phrase):
        return "Funding mentioned"
    return "Not stated"


def matches(title, description):
    name = plain(title)
    text = plain(title + " " + description)
    if CUSTOM_KEYWORDS is not None and not any(plain(k) and plain(k) in text for k in CUSTOM_KEYWORDS):
        return {}, 0
    if OFF_SUBJECT.search(name) and not re.search(r"\birrigat\w*|crop water", name):
        return {}, 0
    found = {k: m.group() for k, rx in TOPIC_RE.items() if (m := rx.search(text))}
    agriculture = bool(AG.search(text))
    if (
        agriculture
        and not found
        and re.search(
            r"\b(?:crop climate risk|climate resilient agriculture|agricultural water|farm water|water for agriculture|water in agriculture|agricultural drought|agricultural hydrology|agrohydrology|soil plant atmosphere|water limited|rainfed agriculture)\b",
            text,
        )
    ):
        found["Water resources"] = "farm water and climate"
    if not agriculture:
        if found.get("Crop water relations") in {
            "water retention",
            "water uptake",
            "stomatal conductance",
            "root length density",
            "tdr",
            "spad",
        }:
            del found["Crop water relations"]
        if found.get("Drought and heat") in {
            "abiotic stress",
            "climate stress",
            "heat stress",
            "hydrothermal stress",
            "climate extremes",
        }:
            del found["Drought and heat"]
        if found.get("Irrigation") in {"water application", "rdi"}:
            del found["Irrigation"]
    custom = [str(k) for k in (CUSTOM_KEYWORDS or []) if str(k).strip() and plain(str(k)) in text]
    if custom and not found:
        found["Custom keywords"] = ", ".join(custom[:5])
    if not found:
        return {}, 0
    primary = (
        ("Irrigation" in found and (agriculture or re.search(r"\b(?:irrig\w*|riego\w*|regadio\w*)\b", name)))
        or (
            AG.search(name)
            and (
                WATER.search(name)
                or "Drainage" in found
                or "Drought and heat" in found
                or "soil plant" in name
                or "plant soil" in name
            )
        )
        or bool(
            re.search(
                r"\b(?:soil moisture|root zone|water use efficiency|crop water|soil water|water productivity|plant water|"
                r"uso eficiente del agua|eficiencia hidrica|agua del suelo|humedad del suelo)\b",
                name,
            )
        )
    )
    rank = (
        5
        if "Irrigation" in found and re.search(r"\b(?:irrig\w*|riego\w*|regadio\w*)\b", name)
        else 4
        if "Irrigation" in found and primary
        else 3
        if primary
        else 1
    )
    return found, rank


@dataclass
class Listing:
    title: str
    url: str
    description: str = ""
    org: str = ""
    country: str = ""
    posted: str = ""
    deadline: str = ""
    phd: bool = False
    source_url: str = ""
    access: str = ""
    funding: str = ""
    rolling: bool = False
    detail_checked: str = ""
    professors: list = field(default_factory=list)


def acceptable(item):
    if len(item.title) < 6 or not normalize_url(item.url) or OTHER_ROLE.search(item.title):
        return False
    if CLOSED.search(item.title + " " + item.description[:500]) or item.country.lower() in EXCLUDED_COUNTRIES:
        return False
    if item.deadline and item.deadline[:10] < today().isoformat():
        return False
    if (
        item.posted
        and not item.deadline
        and item.posted[:10] < (today() - timedelta(days=STALE_LISTING_DAYS)).isoformat()
    ):
        return False
    return not (
        not item.phd
        and not PHD_RE.search(item.title)
        and (
            not PHD_RE.search(item.description[:1400])
            or re.search(
                r"(?:requires?|hold|obtained|have|with|completed|possess) (?:an? )?Ph\.?D\b|Ph\.?D (?:required|is required)",
                item.description,
                re.IGNORECASE,
            )
        )
    )


# Profile URLs below were checked against the named person's institutional or
# personal page. Match both name and institution before applying them.
VERIFIED_PROFILES = {
    ("amelia hood", "reading"): {"University": "https://www.reading.ac.uk/sustainable-land-management/our-staff/amelia-hood", "ORCID": "https://orcid.org/0000-0003-3803-0603"},
    ("p burgess", "cranfield"): {"University": "https://www.cranfield.ac.uk/people/professor-paul-burgess-784015", "LinkedIn": "https://uk.linkedin.com/in/pauljohnburgess", "ORCID": "https://orcid.org/0000-0001-8210-3430"},
    ("paul burgess", "cranfield"): {"University": "https://www.cranfield.ac.uk/people/professor-paul-burgess-784015", "LinkedIn": "https://uk.linkedin.com/in/pauljohnburgess", "ORCID": "https://orcid.org/0000-0001-8210-3430"},
    ("andrew wade", "reading"): {"University": "https://www.reading.ac.uk/ges/staff/professor-andrew-wade"},
    ("jess davies", "lancaster"): {"University": "https://www.lancaster.ac.uk/lec/about-us/people/jessica-davies", "ORCID": "https://orcid.org/0000-0001-9832-7412", "LinkedIn": "https://uk.linkedin.com/in/drjessdavies"},
    ("jessica davies", "lancaster"): {"University": "https://www.lancaster.ac.uk/lec/about-us/people/jessica-davies", "ORCID": "https://orcid.org/0000-0001-9832-7412", "LinkedIn": "https://uk.linkedin.com/in/drjessdavies"},
    ("ian dodd", "lancaster"): {"University": "https://www.lancaster.ac.uk/lec/about-us/people/ian-dodd", "ORCID": "https://orcid.org/0000-0003-2725-859X"},
    ("richard bardgett", "lancaster"): {"University": "https://www.lancaster.ac.uk/lec/about-us/people/richard-bardgett"},
    ("tara o neill", "lancaster"): {"Professional profile": "https://farmpep.net/user/tara-oneill"},
    ("pere quintana segui", "ramon llull"): {"University": "https://merit.url.edu/en/persons/pere-quintana-segu%C3%AD-4/", "ORCID": "https://orcid.org/0000-0002-7107-9671"},
    ("olivier merlin", "ramon llull"): {"Institution": "https://www.cesbio.cnrs.fr/author/olivier-merlin/", "LinkedIn": "https://fr.linkedin.com/in/olivier-merlin-07a85924a", "ORCID": "https://orcid.org/0000-0003-1985-6039"},
}

def add_verified_profiles(people, organization):
    org = plain(organization or "")
    for person in people:
        name = plain(person["name"])
        for (known, institution), links in VERIFIED_PROFILES.items():
            if name == known and institution in plain(person.get("affiliation") or organization or ""):
                person.setdefault("links", {}).update(links)
                break
    return people


def supervisors_from_text(text, source_url=""):
    """Read explicitly labelled supervisor fields from a single project page."""
    match = re.search(
        r"\b(?:(?:PhD|Project|Academic|Research|Primary|Lead|Co|Secondary)\s+)?Supervisors?\s*[:–-]?\s+"
        r"(.{3,3000}?)(?=\s+(?:For (?:all )?enquiries|For (?:further|information|specific)|Contact|Apply|Application|"
        r"Overview|Project Summary|Summary|Eligibility|Funding|Research (?:area|field)|"
        r"Institution|Academic Supervisors?|Research Themes|Project Partners|Relevant Degree)\b|$)", text, re.I)
    if not match:
        return []
    block = match.group(1)
    block = re.sub(r"<?[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}>?", ",", block)
    block = re.sub(r"\s*\([^)]*\)", "", block).strip(" ,.:")
    return named_people(block, source_url)


def named_people(block, source_url, confidence="listed"):
    """Parse names only inside a source's supervisor line or heading."""
    block = re.sub(r"\s+", " ", block).strip(" .:–-")
    result = []
    for part in re.split(r"\s*[,;]\s*|\s+(?:and|&|y|et)\s+", block):
        part = part.strip()
        titles = []
        title_pattern = re.compile(
            r"^(Associate Professor|Assistant Professor|Senior Lecturer|Professor|Prof\.?|Lecturer|Reader|Doctor|Dr\.?)\s+",
            re.I,
        )
        while title_match := title_pattern.match(part):
            titles.append(title_match.group(1).rstrip("."))
            part = part[title_match.end():]
        words = part.strip(" .:").split()
        if not 2 <= len(words) <= 5:
            continue
        if not all(re.fullmatch(r"(?:[A-ZÀ-Ž][\w'’‘-]*|[A-Z]\.)", w) for w in words):
            continue
        name = " ".join(words)
        if any(plain(p["name"]) == plain(name) for p in result):
            continue
        person = {"name": name, "confidence": confidence,
                  "links": {"Source offer": source_url} if source_url.startswith("https://") else {}}
        if titles:
            person["title"] = " · ".join(titles)
        result.append(person)
    return result


def supervisors_from_intro(root, source_url):
    # Some boards put a bare list of titled names above the project background.
    lines = [node_text(n) for n in walk_nodes(root)
             if n.tag in {"p", "h2", "h3", "h4", "h5", "strong", "b"} and node_text(n)]
    for line in lines:
        if re.match(r"^(?:Professor|Prof\.?|Dr\.?|Doctor)\s+", line, re.I):
            people = named_people(line, source_url)
            if people:
                return people
    return []


def supervisors_from_tree(root, source_url):
    all_nodes = list(walk_nodes(root))
    people, seen = [], set()
    for index, node in enumerate(all_nodes):
        if node.tag not in {"h2", "h3", "h4", "h5", "h6", "p", "strong", "b", "dt"}:
            continue
        if not re.fullmatch(r"(?:(?:PhD|Project|Academic|Research|Primary|Lead|Co|Secondary)\s+)?Supervisors?\s*:?", node_text(node), re.I):
            continue
        block = []
        for following in all_nodes[index + 1:]:
            if following.tag in {"h2", "h3", "h4", "h5", "h6", "dt"}:
                break
            if following.tag in {"p", "li", "dd"}:
                text = node_text(following)
                if re.match(r"(?:For (?:all )?enquiries|Contact|Apply|Application|Overview|Summary|Eligibility)", text, re.I):
                    break
                block.append(following)
        found = supervisors_from_text("Supervisors " + " ".join(node_text(n) for n in block), source_url)
        for person in found:
            for paragraph in block:
                for anchor in nodes(paragraph, "a"):
                    label = re.sub(r"^(?:Professor|Prof\.?|Dr\.?)\s+", "", node_text(anchor), flags=re.I)
                    href = anchor.attrs.get("href", "")
                    if plain(label) == plain(person["name"]) and href:
                        link = urljoin(source_url, href)
                        if link.startswith("https://") and "safelinks.protection.outlook.com" not in link:
                            person["links"]["Institution"] = link
            if plain(person["name"]) not in seen:
                people.append(person); seen.add(plain(person["name"]))
    return people


def terra_supervisors(url):
    """Read explicitly labelled supervisors from the programme's offer PDF."""
    try:
        from io import BytesIO
        from pypdf import PdfReader
        body, _ = fetch(url)
        if not body.startswith(b"%PDF"):
            return []
        pdf = PdfReader(BytesIO(body))
        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
    except Exception:
        return []
    people = []
    pattern = r"Name of the (?:first|second|principal|primary|co)[^\n]{0,28}supervisor\s*\n([^\n]+)"
    for match in re.finditer(pattern, text, re.IGNORECASE):
        line = match.group(1).strip()
        email = re.search(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", line, re.IGNORECASE)
        name = (line[:email.start()] if email else line).strip(" ,;–-")
        if not email:
            after = text[match.end():match.end()+120]
            email = re.match(r"\s*([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})", after, re.IGNORECASE)
            if email:
                address = email.group(1)
            else:
                address = ""
        else:
            address = email.group(0)
        if len(name.split()) < 2 or len(name) > 100 or not re.fullmatch(r"[\w\s.'’À-ž-]+", name):
            continue
        links = {"Source offer": url}
        if address:
            links["Email"] = "mailto:" + address
        people.append({"name": name, "confidence": "listed", "links": links})
    return people


def finalize(item, source):
    if not acceptable(item):
        return None
    found, score = matches(item.title, item.description)
    link = normalize_url(item.url)
    direct_urls = {normalize_url(url) for url in source.get("direct_urls", [])}
    if not score:
        if link not in direct_urls:
            return None
        # Preserve the five specific listings the user identified when a page exposes
        # too little text for ordinary topic matching.
        score = 1
    # Supply the terms which actually matched, not a generic description.
    reasons = list(dict.fromkeys(found.values()))
    if not reasons and link in direct_urls:
        reasons = ["Selected EveryPhD listing"]
    access = item.access
    if re.search(r"uk students only|only open to uk|uk applicants only", item.description, re.IGNORECASE):
        access = "UK only"
    known = item.deadline[:10] if item.deadline else None
    result = {
        "id": link,
        "title": item.title[:300],
        "organization": item.org or source.get("organization", ""),
        "country": item.country or source.get("country", ""),
        "url": link,
        "source": source["name"],
        "original_url": normalize_url(item.source_url),
        "topics": list(found),
        "matched": reasons,
        "score": score,
        "match_percent": min(100, max(20, 20 + score * 15 + min(20, len(found) * 5))),
        "summary": "",
        "access": access,
        "funding": item.funding or funding(item.title + " " + item.description),
        "posted_at": item.posted or None,
        "deadline_text": "" if known else ("Until filled" if item.rolling else "Check source"),
        "deadline_date": known,
        "last_seen": now_iso(),
        "detail_checked": item.detail_checked,
    }
    if item.professors:
        result["professors"] = add_verified_profiles(item.professors, result["organization"])
    return result


class HtmlNode:
    def __init__(self, tag: str, attrs: dict[str, str], parent: HtmlNode | None = None):
        self.tag = tag.lower()
        self.attrs = attrs
        self.parent = parent
        self.children: list[HtmlNode | str] = []


class HtmlTreeBuilder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = HtmlNode("document", {})
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = HtmlNode(tag, {key.lower(): value or "" for key, value in attrs}, self.stack[-1])
        self.stack[-1].children.append(node)
        if tag.lower() not in VOID_TAGS:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag.lower() not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        tag = tag.lower()
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        if data and self.stack:
            self.stack[-1].children.append(data)


def node_text(node: HtmlNode) -> str:
    if node.tag in SKIP_TEXT_TAGS or node.tag in {"nav", "aside", "footer"}:
        return ""
    pieces = []
    for child in node.children:
        pieces.append(child if isinstance(child, str) else node_text(child))
    return clean_html(" ".join(pieces))


def walk_nodes(root: HtmlNode):
    stack = [root]
    while stack:
        node = stack.pop()
        yield node
        stack.extend(child for child in reversed(node.children) if isinstance(child, HtmlNode))


def is_card_container(node: HtmlNode) -> bool:
    if node.tag in {"article", "li", "tr"} or node.attrs.get("role") == "article":
        return True
    if node.tag not in {"div", "section"}:
        return False
    classes = node.attrs.get("class", "").lower().split()
    return any(any(hint in token for hint in CARD_CLASS_HINTS) for token in classes)


def descendant_link_count(node: HtmlNode, limit: int = MAX_LISTING_LINKS + 1) -> int:
    count = 0
    stack = [node]
    while stack:
        current = stack.pop()
        if current.tag == "a":
            count += 1
            if count >= limit:
                return count
        stack.extend(child for child in current.children if isinstance(child, HtmlNode))
    return count


def is_navigation_context(node: HtmlNode) -> bool:
    current: HtmlNode | None = node
    for _ in range(8):
        if current is None:
            break
        if current.tag in {"article", "tr"} or current.attrs.get("role") == "article":
            return False
        if (
            current.tag in {"nav", "aside", "footer", "form", "select"}
            or current.attrs.get("role") == "navigation"
        ):
            return True
        classes = current.attrs.get("class", "").lower().split()
        if any(hint in token for token in classes for hint in NAV_CLASS_HINTS):
            return True
        current = current.parent
    return False


def is_category_link(url: str) -> bool:
    path = urlsplit(url).path.lower()
    return bool(re.search(r"/(?:search/label|category|categories|tag|tags|topics)(?:/|$)", path))


def listing_context(anchor: HtmlNode) -> HtmlNode:
    parent = anchor.parent
    fallback = anchor
    steps = 0
    while parent is not None and steps < 8:
        if is_navigation_context(parent):
            break
        if (
            is_card_container(parent)
            and len(node_text(parent)) <= 9000
            and descendant_link_count(parent, 16) < 16
        ):
            return parent
        if parent.tag in {"body", "html", "document", "main", "ul", "ol", "table", "tbody"}:
            break
        if descendant_link_count(parent, 3) < 3 and len(node_text(parent)) <= MAX_LISTING_TEXT:
            fallback = parent
        else:
            break
        parent = parent.parent
        steps += 1
    return fallback


def title_from_anchor(anchor: HtmlNode) -> str:
    for key in ("data-title",):
        value = anchor.attrs.get(key, "").strip()
        if value:
            return value
    for child in walk_nodes(anchor):
        if child.tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            value = node_text(child)
            if value:
                return value
    value = node_text(anchor) or anchor.attrs.get("aria-label") or anchor.attrs.get("title", "")
    value = re.sub(
        r"^(?:(?:featured|new|hiring|open to international|local recruitment)\s+)+",
        "",
        value,
        flags=re.IGNORECASE,
    )
    return value[:320]


def tree(body):
    parser = HtmlTreeBuilder()
    parser.feed(body.decode("utf-8-sig", errors="replace"))
    parser.close()
    return parser.root


def nodes(root, tag):
    return (n for n in walk_nodes(root) if n.tag == tag)


def has_class(node, name):
    return name in node.attrs.get("class", "").split()


def role_context(node, tag):
    while node and node.tag != tag:
        node = node.parent
    return node


def next_url(root, base, first=None):
    for a in nodes(root, "a"):
        label = node_text(a) or a.attrs.get("aria-label", "")
        if "next" in a.attrs.get("rel", "").lower().split() or re.fullmatch(
            r"(?:next(?: page)?|older posts)\s*[→›»]*", label, re.IGNORECASE
        ):
            url = normalize_url(urljoin(base, a.attrs.get("href", "")))
            if (
                url
                and urlsplit(url).netloc == urlsplit(base).netloc
                and urlsplit(url).path.startswith(urlsplit(first or base).path.rstrip("/"))
            ):
                return url
    return ""


def feed_items(root, source):
    for item in root.iter():
        if local_name(item.tag) not in {"item", "entry"}:
            continue
        link = child_text(item, "link") or next(
            (
                e.get("href")
                for e in item
                if local_name(e.tag) == "link" and e.get("href") and e.get("rel", "alternate") == "alternate"
            ),
            "",
        )
        if not link:
            continue
        title = clean_html(child_text(item, "title"))
        description = clean_html(
            " ".join(
                " ".join(c.itertext())
                for c in item
                if local_name(c.tag) in {"summary", "description", "content", "encoded", "category"}
            )
        )
        country = source.get("country") or infer_country(title + " " + description[:220])
        posted = parse_date(child_text(item, "pubdate", "published", "updated", "date"))
        yield Listing(
            title,
            urljoin(source["url"], link),
            description,
            child_text(item, "organization", "publisher", "source"),
            country,
            posted,
            extract_date(description),
            source.get("phd_only", False),
        )


def structured(root, source):
    """Some institution sites put JobPosting records directly on their listing page."""
    for script in nodes(root, "script"):
        if "ld+json" not in script.attrs.get("type", ""):
            continue
        try:
            records = [json.loads("".join(c for c in script.children if isinstance(c, str)))]
        except (ValueError, RecursionError):
            continue
        while records:
            entry = records.pop()
            if isinstance(entry, list):
                records.extend(entry)
                continue
            if not isinstance(entry, dict):
                continue
            records.extend(v for v in entry.values() if isinstance(v, (dict, list)))
            if entry.get("@type") != "JobPosting":
                continue
            url = entry.get("url") or entry.get("@id") or source["url"]
            if not isinstance(url, str):
                continue
            org = entry.get("hiringOrganization")
            org = org.get("name", "") if isinstance(org, dict) else ""
            loc = entry.get("jobLocation", {})
            if isinstance(loc, list):
                loc = next(iter(loc), {})
            addr = loc.get("address") if isinstance(loc, dict) else None
            country = addr.get("addressCountry", "") if isinstance(addr, dict) else ""
            if isinstance(country, dict):
                country = country.get("name", "")
            country = str(country or "")
            country = {
                "US": "United States",
                "USA": "United States",
                "GB": "United Kingdom",
                "DE": "Germany",
                "CA": "Canada",
                "AU": "Australia",
                "NL": "Netherlands",
            }.get(country.upper(), country)
            title = clean_html(str(entry.get("title", "")))
            desc = clean_html(str(entry.get("description", "")))
            due = str(entry.get("validThrough", ""))[:10]
            yield Listing(
                title,
                urljoin(source["url"], url),
                desc,
                str(org),
                country or source.get("country") or infer_country(title),
                parse_date(str(entry.get("datePosted", ""))),
                due if parse_date(due) else extract_date(desc),
                source.get("phd_only", False),
            )


def josh_items(root, source):
    for a in nodes(root, "a"):
        path = a.attrs.get("href", "")
        if not re.fullmatch(r"/opportunities/\d+/?", path):
            continue
        parts = [node_text(p) for p in nodes(a, "p") if node_text(p)]
        row = node_text(a)
        if len(parts) < 3 or not PHD_RE.search(" ".join(parts[3:]) or row):
            continue
        title, org, loc = parts[:3]
        due = re.search(r"Apply by\s*:\s*(.*)$", row, re.IGNORECASE)
        when = due[1] if due else ""
        start = re.search(r"Date added\s*:\s*(.+?)\s*Apply by", row, re.IGNORECASE)
        posted = short_date(start[1], True) if start else None
        deadline = short_date(when)
        country = infer_country(loc) or loc.rsplit(",", 1)[-1].split("•")[0].strip()
        access = (
            "Local recruitment"
            if "Local recruitment" in row
            else ("International listed" if "Open to international" in row else "")
        )
        yield Listing(
            title,
            urljoin(source["url"], path),
            "",
            org,
            country,
            posted,
            deadline or "",
            True,
            access=access,
            rolling="until filled" in when.lower(),
        )


def lancaster_items(root, source):
    # Each project has a button and its own panel. A programme heading may announce a shared date.
    panels = {n.attrs["id"]: n for n in walk_nodes(root) if n.attrs.get("id", "").startswith("panel-")}
    shared = ""
    for n in walk_nodes(root):
        if n.tag == "h2" and "accordion" not in node_text(n).lower():
            shared = ""
        if n.tag == "p" and "closing date for applications for the" in node_text(n).lower():
            shared = extract_date(node_text(n))
        if n.tag != "button" or not has_class(n, "accordion-title"):
            continue
        panel = panels.get(n.attrs.get("aria-controls"))
        if not panel or not n.attrs.get("id"):
            continue
        desc = node_text(panel)
        # When separate home and international deadlines are given, use the international one.
        overseas = extract_date(
            desc, re.compile(r"from (?:non-UK|international) applicants.{0,35}?\bto\b", re.IGNORECASE)
        )
        deadline = overseas or extract_date(desc) or shared
        yield Listing(
            node_text(n),
            source["url"] + "#" + n.attrs["id"],
            desc,
            deadline=deadline,
            phd=True,
            funding="Competitive funding" if shared else funding(desc),
            professors=supervisors_from_tree(panel, source["url"] + "#" + n.attrs["id"]) or supervisors_from_text(desc, source["url"] + "#" + n.attrs["id"]),
        )


def terra_items(root, source):
    for card in walk_nodes(root):
        if not has_class(card, "wp-block-accordion-item"):
            continue
        fields = {}
        for row in nodes(card, "tr"):
            parts = [node_text(td) for td in nodes(row, "td")]
            if len(parts) == 2:
                fields[parts[0]] = parts[1]
        title = next((node_text(n).split("|", 1)[-1].strip(" +") for n in nodes(card, "h3")), "")
        link = next(
            (a.attrs["href"] for a in nodes(card, "a") if ".pdf" in a.attrs.get("href", "").lower()), ""
        )
        if not link or not title:
            continue
        yield Listing(
            title,
            urljoin(source["url"], link),
            fields.get("Keywords", ""),
            fields.get("Host Institution", "").split(" – ")[-1],
            fields.get("Host Country", ""),
            deadline=source.get("due", ""),
            phd=True,
            funding="Funding mentioned",
        )


def programme_items(root, source):
    kind = source["parser"]
    for a in nodes(root, "a"):
        href = a.attrs.get("href", "")
        title = node_text(a)
        if len(title) < 14:
            continue
        url = urljoin(source["url"], href)
        due = source.get("due", "")
        desc = ""
        if kind == "aarhus":
            row = role_context(a, "tr")
            if not row or "/saeropslag/" not in href:
                continue
            due = extract_date("Deadline " + node_text(row))
            # The qualifications column lists acceptable degrees, not research subjects.
            desc = " ".join(node_text(td) for td in list(nodes(row, "td"))[2:3])
        elif kind == "yorkshire":
            article = role_context(a, "article")
            if "/research/" not in href or not title.startswith("YES-") or not article:
                continue
            tags = [
                s.removeprefix("ro_research_keyword-").replace("-", " ")
                for s in article.attrs.get("class", "").split()
                if s.startswith("ro_research_keyword-")
            ]
            desc = " ".join(tags)
            if due and not title.startswith("YES-" + due[2:4] + "-"):
                continue
        elif kind == "centa":
            if "/studentship/" not in href or not re.match(r"^20\d\d-", title):
                continue
            if due and title[:4] != due[:4]:
                continue
        else:
            continue
        yield Listing(
            title,
            url,
            desc,
            deadline=due,
            phd=True,
            funding="Competitive funding" if kind != "aarhus" else "",
        )


def general_items(root, source):
    yield from structured(root, source)
    base = source["url"]
    for a in nodes(root, "a"):
        path = a.attrs.get("href", "").strip()
        if not path or path.startswith(("#", "javascript:", "mailto:", "tel:")):
            continue
        # jobs.ac.uk wraps actual search results in a navigation-like filter container.
        job_result = (urlsplit(base).hostname or "").endswith("jobs.ac.uk") and bool(
            re.search(r"/job/[A-Z0-9]+/", urlsplit(urljoin(base, path)).path, re.I)
        )
        if is_navigation_context(a) and not job_result:
            continue
        url = normalize_url(urljoin(base, path))
        if not url or url.rstrip("/") == base.rstrip("/") or is_category_link(url):
            continue
        title = title_from_anchor(a)
        if len(title) < 6 or re.fullmatch(
            r"(?:view|show|explore|browse|search|read|more|all|see|apply|find|how to)\b.{0,42}",
            title,
            re.IGNORECASE,
        ):
            continue
        if re.search(
            r"^(?:ph\.?d\.?|doctoral)\s+(?:programmes?|degrees?|vacancies|positions|opportunities|education|overview|admission|funding|scholarships)$",
            title,
            re.IGNORECASE,
        ):
            continue
        if re.search(r"/(?:departments|categories|keywords?|tags?|people|authors?)/", urlsplit(url).path):
            continue
        container = role_context(a, "tr") or role_context(a, "article") or listing_context(a)
        if container.tag == "article" and len(node_text(container)) > 9500:
            container = listing_context(a)
        if "agriphd.com" in base and container.tag != "article":
            continue
        detail = node_text(container)
        # Never borrow the doctoral label or a subject from a neighbouring vacancy.
        other = [
            x
            for x in nodes(container, "a")
            if x != a
            and len(node_text(x)) >= 12
            and x.attrs.get("href") != path
            and (PHD_RE.search(node_text(x)) or DOMAIN.search(plain(node_text(x))))
            and not is_category_link(x.attrs.get("href", ""))
        ]
        if other:
            detail = node_text(a)
        degree_in_url = PHD_RE.search(plain(unquote(urlsplit(url).path.rstrip("/").rsplit("/", 1)[-1])))
        obvious = bool(PHD_RE.search(title) or degree_in_url)
        if not (obvious or PHD_RE.search(detail) or source.get("phd_only")):
            continue
        if not obvious and OTHER_ROLE.search(detail[:95]):
            continue
        if (
            not obvious
            and not DOMAIN.search(plain(title))
            and not re.search(
                r"vacanc|/jobs?/|/project/|studentship|jobid|/detail|show=|/positions?/", path, re.IGNORECASE
            )
        ):
            continue
        attrs = container.attrs
        due = attrs.get("data-deadline", "")
        if not parse_date(due):
            due = extract_date(detail)
        posted = extract_date(
            detail, re.compile(r"\b(?:posted(?: on)?|date added|published(?: on)?)\b", re.IGNORECASE)
        )
        if not posted:
            date = re.search(r"/(20\d{2})/(\d{2})/", urlsplit(url).path)
            if date:
                posted = parse_date(f"{date[1]}-{date[2]}-01") or ""
        country = (
            source.get("country")
            or infer_country(attrs.get("data-country", "").replace("_", " "))
            or infer_country(detail.replace("_", " ")[:380])
        )
        org = attrs.get("data-op-university", "")
        yield Listing(
            title,
            url,
            detail,
            org,
            country,
            posted,
            due,
            bool(source.get("phd_only") or obvious),
            rolling=bool(re.search("until (?:position is )?filled", detail, re.IGNORECASE)),
        )


def everyphd_items(root, source):
    """Read individual EveryPhD vacancies while ignoring its subject/country indexes."""
    source_parts = urlsplit(source["url"])
    if re.fullmatch(r"/phds/[^/]+/?", source_parts.path) and not source_parts.query:
        title_node = next((n for n in nodes(root, "h1") if node_text(n)), None)
        if not title_node:
            title_node = next((n for n in nodes(root, "title") if node_text(n)), None)
        title = node_text(title_node) if title_node else ""
        if not title or title.lower() == "everyphd":
            return
        main = next(nodes(root, "main"), None) or next(nodes(root, "article"), None) or root
        detail = node_text(main)
        yield Listing(
            title[:320],
            source["url"],
            detail[: MAX_LISTING_TEXT * 4],
            country=infer_country(detail[:800]),
            posted=extract_date(
                detail,
                re.compile(r"\b(?:posted(?: on)?|date added|published(?: on)?)\b", re.IGNORECASE),
            ),
            deadline=extract_date(detail),
            phd=bool(source.get("phd_only", True)),
            rolling=bool(re.search(r"until (?:position is )?filled", detail, re.IGNORECASE)),
        )
        return

    for item in general_items(root, source):
        parts = urlsplit(item.url)
        if parts.hostname != "everyphd.com":
            continue
        # Search/category URLs such as /phds?country=... are browse pages, not vacancies.
        # Actual vacancy pages use /phds/<slug> and contain no query string.
        if not re.fullmatch(r"/phds/[^/]+/?", parts.path) or parts.query:
            continue
        if re.match(r"phd programs? in |phd scholarships? in ", plain(item.title)):
            continue
        yield item


def section_items(root, source):
    """Read explicit project sections on group pages with headings rather than links."""
    headings = [n for n in walk_nodes(root) if n.tag in {"h2", "h3", "h4", "h5"}]
    for heading in headings:
        title = node_text(heading).strip()
        if re.search(r"previously announced|past (?:positions|vacancies)|archived (?:positions|vacancies)", title, re.I):
            break
        if len(title) < 12 or len(title) > 300 or not PHD_RE.search(title):
            continue
        if OTHER_ROLE.search(title) or re.search(r"previous|past|closed|archive", title, re.I):
            continue
        parts = []
        sibling = None
        current = heading
        # A heading may be wrapped in a div. Stop at the first level containing
        # content after the heading, without borrowing another project's text.
        for _ in range(3):
            parent = current.parent
            if not parent:
                break
            siblings = parent.children
            index = siblings.index(current)
            for child in siblings[index + 1:]:
                if isinstance(child, HtmlNode) and (child.tag in {"h2", "h3", "h4", "h5"} or
                    any(n.tag in {"h2", "h3", "h4", "h5"} for n in walk_nodes(child))):
                    break
                parts.append(node_text(child) if isinstance(child, HtmlNode) else child)
            if any(str(part).strip() for part in parts):
                break
            current = parent
        desc = clean_html(" ".join(parts))[:8000]
        if not desc:
            continue
        link = next((a.attrs["href"] for a in nodes(heading, "a") if a.attrs.get("href")), "")
        anchor = heading.attrs.get("id") or (heading.parent.attrs.get("id") if heading.parent else "")
        if link:
            url = urljoin(source["url"], link)
        elif anchor:
            url = source["url"].split("#")[0] + "#" + quote(anchor)
        else:
            url = source["url"].split("#")[0] + "#:~:text=" + quote(title, safe="")
        yield Listing(title, url, desc, country=source.get("country", ""),
                      org=source.get("organization", ""), deadline=extract_date(desc), phd=True)


def ufz_items(root, source):
    """Read the PhD accordion and its explicit links to individual UFZ offers."""
    ids = {n.attrs["id"]: n for n in walk_nodes(root) if n.attrs.get("id")}
    panel_id = "ccms-cit-accordion-element-11277929"
    panel = ids.get(panel_id)
    if not panel:
        return
    for a in nodes(panel, "a"):
        href = a.attrs.get("href", "")
        if not re.search(r"/Vacancies/\d+/", href, re.I):
            continue
        container = a.parent
        for _ in range(5):
            if not container or len(node_text(container)) >= 150:
                break
            container = container.parent
        if not container:
            continue
        desc = node_text(container)
        title = next((node_text(h) for h in walk_nodes(container)
                      if h.tag in {"h2", "h3", "h4", "h5", "strong"} and len(node_text(h)) > 12), "")
        if not title:
            title = re.sub(r"^.*?(?:Location:.*?[•|]\s*|Location:\s*\w+\s*)", "", desc, flags=re.I)
            title = re.split(r"To the job offer|Closing date", title, flags=re.I)[0].strip(" •-")
        if len(title) < 12 or len(title) > 300:
            continue
        yield Listing(title, urljoin(source["url"], href), desc,
                      org="Helmholtz Centre for Environmental Research (UFZ)",
                      country="Germany", deadline=extract_date(desc), phd=True)


PARSERS = {
    "sections": section_items,
    "ufz": ufz_items,
    "josh": josh_items,
    "lancaster": lancaster_items,
    "terra": terra_items,
    "aarhus": programme_items,
    "yorkshire": programme_items,
    "centa": programme_items,
    "everyphd": everyphd_items,
}


def parse_page(body, source):
    mode = source.get("mode", "auto").lower()
    if mode in {"auto", "rss", "atom"} and (
        mode != "auto" or re.search(rb"<(?:rss|feed|rdf:RDF)\b", body[:2000], re.IGNORECASE)
    ):
        root = ET.fromstring(body)
        return list(feed_items(root, source)), "rss/atom", ""
    if mode not in {"html", "auto"}:
        raise ValueError("Unknown format")
    root = tree(body)
    parser = PARSERS.get(source.get("parser"), general_items)
    return list(parser(root, source)), "html", next_url(root, source["url"], source.get("first"))


class PublicRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, validate_public_source_url(newurl))


def fetch(url):
    request = urllib.request.Request(
        validate_public_source_url(url),
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/rss+xml,application/atom+xml,application/json,application/xml;q=0.9,*/*;q=0.5",
        },
    )
    with urllib.request.build_opener(PublicRedirects()).open(request, timeout=12) as response:
        body = response.read(MAX_PAGE_BYTES + 1)
        if len(body) > MAX_PAGE_BYTES:
            raise ValueError("Page exceeds 5 MB")
        return body, response.geturl()


def programme_due(kind, body):
    patterns = {
        "terra": r"call for candidates closes on",
        "yorkshire": r"and close (?:at|on)",
        "centa": r"deadline for submission of applications for (?:our )?project-based studentships",
    }
    return extract_date(node_text(tree(body)), re.compile(patterns[kind], re.IGNORECASE))


# Exact project and source match, checked against the project advertisement.
PROJECT_SUPERVISORS = {
    "working with farmers to improve water management with trees": (
        "reading", [("Amelia Hood", "University of Reading"), ("Paul Burgess", "Cranfield University"),
                    ("Andrew Wade", "University of Reading")]),
    "quantifying and predicting carbon cycling and water acquisition in multi species arable cropping systems": (
        "lancaster", [("Jess Davies", "Lancaster University"), ("Ian Dodd", "Lancaster University"),
                      ("Tara O’Neill", "Lancaster University")]),
    "building drought resilient grasslands through regenerative management": (
        "lancaster", [("Richard Bardgett", "Lancaster University"), ("Ian Dodd", "Lancaster University"),
                      ("Lisa Norton", "Lancaster University")]),
}

# Project-specific names from the linked official project descriptions.
VERIFIED_PROJECTS = [
    ("linking earth observation soil carbon and hydrological function across uk agricultural landscapes",
     "https://yes-dtn.ac.uk/research/yes-27-g-16-linking-earth-observation-soil-carbon-and-hydrological-function-across-uk-agricultural-landscapes/",
     [("Guy Ziv", "University of Leeds"), ("Richard Grayson", "University of Leeds")]),
    ("yes 27 g 16", "https://yes-dtn.ac.uk/research/yes-27-g-16-linking-earth-observation-soil-carbon-and-hydrological-function-across-uk-agricultural-landscapes/",
     [("Guy Ziv", "University of Leeds"), ("Richard Grayson", "University of Leeds")]),
    ("yes 27 g 06", "https://yes-dtn.ac.uk/research/yes-27-g-06-integrating-remote-sensing-and-field-measurements-to-monitor-amazon-forest-climate-risk/",
     [("David Galbraith", "University of Leeds"), ("Emanuel Gloor", "University of Leeds")]),
    ("yes 27 a 28", "https://yes-dtn.ac.uk/research/yes-27-a-28-hydrologic-whiplash-in-a-changing-climate-evaluating-earth-system-models-for-decision-relevant-climate-risk/",
     [("Caroline Wainwright", "University of Leeds"), ("Juliane Schwendike", "University of Leeds"),
      ("Mari Tye", "NCAR"), ("Monica Morrison", "NCAR")]),
    ("yes 27 g 02", "https://yes-dtn.ac.uk/research/yes-27-g-02-building-climate-resilient-landscapes-ecohydrological-recovery-of-peat-and-organo-mineral-soils/",
     [("Steph Bond", "Yorkshire Environmental Sciences"), ("Joseph Holden", "University of Leeds")]),
    ("yes 27 g 08", "https://yes-dtn.ac.uk/research/yes-27-g-08-evidencing-natural-flood-management-in-lowland-wetlands/",
     [("Joseph Holden", "University of Leeds"), ("Richard Grayson", "University of Leeds")]),
    ("new paradigm to disentangle hydrothermal stresses and assess regional agricultural vulnerability to drought heatwave events",
     "https://phd.tech.au.dk/for-applicants/apply-here/saeropslag/new-paradigm-to-disentangle-hydrothermal-stresses-and-assess-regional-agricultural-vulnerability-to-drought-heatwave-events",
     [("Sheng Wang", "Aarhus University"), ("Kiril Manevski", "Aarhus University"),
      ("Suxia Liu", "Aarhus University"), ("Yongqiang Zhang", "Aarhus University")]),
    ("optimising nature based interventions for flood and drought risk reduction",
     "https://www.lboro.ac.uk/study/postgraduate/research-degrees/phd-opportunities/optimising-nature-based-interventions/",
     [("Robert Houseago", "Loughborough University")]),
    ("hidden signals beneath our feet ai and soil edna for predicting ecosystem health and drought resilience",
     "https://www.lboro.ac.uk/study/postgraduate/research-degrees/phd-opportunities/hidden-signals-beneath-our-feet/",
     [("Baihua Li", "Loughborough University")]),
    ("fully funded ms phd research assistantships in ai and remote sensing for water resources",
     "https://www.egu.eu/jobs/8881/fully-funded-msphd-research-assistantships-in-ai-and-remote-sensing-for-water-resources/",
     [("Walter McDonald", "Marquette University")]),
    ("response of amazonian freshwaters to drought tipping points and ecosystem resilience", "",
     [("M de Novaes Nascimento", "University of Southampton"), ("Z Thomas", "University of Southampton"),
      ("PG Langdon", "University of Southampton"), ("G Inglis", "University of Southampton")]),
    ("assessment and physical understanding of multi year droughts in a changing climate", "",
     [("Emanuele Bevacqua", "Helmholtz Centre for Environmental Research")]),
    ("phd scholarship in high resolution soil moisture nowcasting", "",
     [("Thomas Bishop", "University of Sydney")]),
    ("microbial engineering of vineyard soils", "",
     [("Mayreli Ortiz", "Universitat Rovira i Virgili"), ("Antoni Sánchez-Ortiz", "Universitat Rovira i Virgili"),
      ("Olivier Geffroy", "Universitat Rovira i Virgili")]),
    ("deepsoil integrated soil hydrological assessment", "",
     [("Adnan Khan", "James Hutton Institute"), ("David Boldrin", "James Hutton Institute"),
      ("Zisis Gagkas", "James Hutton Institute")]),
    ("future proofing water resources integrating advanced analytical chemistry and catchment hydrology", "",
     [("Patrick Byrne", "Liverpool John Moores University")]),
    ("doctoral researcher in tree ecophysiology hydrogen isotopes and tree drought stress responses", "",
     [("Charlotte Angove", "University of Helsinki")]),
    ("predicting and managing flood and drought risks to buried water",
     "https://www.lboro.ac.uk/study/postgraduate/research-degrees/phd-opportunities/predicting-managing-flood-drought/",
     [("Qianchen Sun", "Loughborough University")]),
    ("phd in predicting uk acid sulfate soils for safer restoration",
     "https://www.cranfield.ac.uk/research/phd/hidden-acid-sulfate-soils",
     [("Dan Evans", "Cranfield University")]),
    ("exploiting insar loop closure for monitoring soil moisture and vegetation dynamics",
     "https://www.exeter.ac.uk/study/funding/award/?id=6058",
     [("Yasser Maghsoudi Mehrani", "University of Exeter"), ("Andy Hooper", "University of Oxford")]),
    ("how do peatland restoration activities influence drought resilience and the reliability of water supplies",
     "https://www.exeter.ac.uk/study/funding/award/?id=6049",
     [("Naomi Gatis", "University of Exeter"), ("Diego Panici", "University of Exeter"),
      ("Morag Angus", "South West Peatland Partnership"), ("Emma Taylor", "Environment Agency")]),
    ("phd candidate just water", "https://www.academictransfer.com/en/jobs/366320/phd-candidate-just-water/",
     [("Micha Werner", "IHE Delft"), ("Ilyas Masih", "IHE Delft")]),
    ("autoregressive neural operators for water management", "",
     [("Lia Song", "Adelaide University")]),
    ("climate change adaptation of drainage systems", "",
     [("Faisal Ahammed", "Adelaide University")]),
    ("optimizing urban water management through advanced rainwater storage", "",
     [("Lewis Mitchell", "Adelaide University")]),
    ("phd fellowship in plant nutrition foliar application of nanozymes", "",
     [("Søren Husted", "University of Copenhagen")]),
    ("ai augmented physiological modelling for prediction and mitigation of heat stress in pigs",
     "https://phd.tech.au.dk/for-applicants/apply-here/saeropslag/ai-augmented-physiological-modelling-for-prediction-and-mitigation-of-heat-stress-in-pigs",
     [("Li Rong", "Aarhus University"), ("Tao Huang", "Aarhus University")]),
    ("phd stipend in satellite monitoring of forest drought stress", "",
     [("Milad Asgarimehr", "Aalborg University")]),
    ("phd in satellite monitoring of forest drought stress", "",
     [("Milad Asgarimehr", "Aalborg University")]),
]

# Research leads for listings without a named supervisor. These are always
# labelled as related researchers, and their source is provided for review.
RELATED_PROJECT_LEADS = [
    ("fully funded phd positions in climate resilient agriculture rural water systems",
     "amrita", "Raji Pushpalatha", "Amrita Vishwa Vidyapeetham",
     "https://www.amrita.edu/faculty/raji-p/"),
    ("phd in climate vegetation modelling", "mpg", "Sönke Zaehle",
     "Max Planck Institute for Biogeochemistry",
     "https://www.bgc-jena.mpg.de/en/bsi/groups/tbm/team"),
    ("phd do trees remember droughts the mechanisms of tree memory", "birmingham",
     "Estrella Luna-Díez", "University of Birmingham",
     "https://membra.info/participating-organisations/"),
    ("phd researcher in biodiversity and earth observation for terrestrial water fluxes",
     "ufz", "Jian Peng", "Helmholtz Centre for Environmental Research",
     "https://www.ufz.de/index.php?en=47410"),
]

def project_people(item, organization=""):
    title = plain(item.title)
    context = plain(" ".join([item.org or "", organization or "", item.url or "", item.description or ""]))
    for key, institution, name, affiliation, source in RELATED_PROJECT_LEADS:
        if key in title and institution in context:
            return [{"name": name, "confidence": "related", "affiliation": affiliation,
                     "links": {"Research background": source}}]
    for key, official, names in VERIFIED_PROJECTS:
        if key in title:
            if "satellite monitoring of forest drought stress" in key and not any(
                marker in plain(" ".join([item.org or "", organization or "", item.url or ""]))
                for marker in ("aalborg", "aau")
            ):
                continue
            confidence = "listed"
            if key.startswith(("doctoral researcher in tree ecophysiology", "assessment and physical understanding of multi year droughts")):
                confidence = "contact"
            if key.startswith("phd scholarship in high resolution soil moisture nowcasting"):
                confidence = "related"
            return [{"name": name, "confidence": confidence, "affiliation": org,
                     "links": {("Official project" if official else "Source offer"): official or item.url}} for name, org in names]
    entry = PROJECT_SUPERVISORS.get(title)
    if not entry or entry[0] not in plain(item.org or organization):
        return []
    return [{"name": name, "confidence": "listed", "affiliation": org,
             "links": {"Source offer": item.url}} for name, org in entry[1]]

def project_contacts(item, organization=""):
    org = plain(item.org or organization)
    title = plain(item.title)
    if "universidad loyola" in org and "smart irrigation systems" in title and "sustain" in title:
        # The advertisement supplies a contact email. The role of supervisor is unconfirmed.
        return [{"name": "José María Manzano Crespo", "confidence": "contact",
                 "affiliation": "Universidad Loyola Andalucía",
                 "links": {"Email": "mailto:jmanzano@uloyola.es", "Source offer": item.url}}]
    if "pid2025 170575ob i00" in title:
        return [{"name": "María Fernanda Ortuño Gallud", "confidence": "listed", "affiliation": "CSIC · CEBAS",
                 "links": {"Email": "mailto:mfortuno@cebas.csic.es",
                           "Official call": "https://bambu.csic.es/alfresco/webdav/aplicaciones/Convocatorias/rrhh/2026/32/38253/75752/2026_32_38253_75752_38253_20261201_Convocatoria_PIF2026_conAnexo.pdf"}}]
    if "pid2025 167719ob i00" in title or ("digital twin" in title and "wefe nexus" in title and "zebra mussel" in title):
        source = "https://bambu.csic.es/alfresco/webdav/aplicaciones/Convocatorias/rrhh/2026/32/38253/75752/2026_32_38253_75752_38253_20261201_Convocatoria_PIF2026_conAnexo.pdf"
        return [{"name": name, "confidence": "listed", "affiliation": "CSIC · EEAD",
                 "links": {"Official call": source, "Email": "mailto:" + email}}
                for name, email in [("María Valvanera Zapata Ruiz", "vzap@eead.csic.es"),
                                    ("Javier Fernández Pato", "jfernandez@eead.csic.es")]]
    return []


def related_researchers(item):
    """Find explicitly unconfirmed, topic-related authors with matching affiliations."""
    org = item.org
    stop = {"university", "universityof", "college", "institute", "the", "and", "of", "for", "department"}
    org_words = {w for w in plain(org).split() if len(w) > 3 and w not in stop}
    topic_words = {w for w in plain(item.title).split() if len(w) > 5 and w not in stop}
    if not org_words or len(topic_words) < 2:
        return []
    url = "https://api.crossref.org/works?" + urlencode({
        "query.bibliographic": item.title, "query.affiliation": org,
        "rows": 25, "select": "title,author,DOI"
    })
    try:
        body, _ = fetch(url)
        works = json.loads(body)["message"]["items"]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    people, seen = [], set()
    for work in works:
        words = set(plain(" ".join(work.get("title", []))).split())
        if len(words & topic_words) < 2:
            continue
        doi = work.get("DOI", "")
        if not re.fullmatch(r"10\.\d{4,9}/\S+", doi):
            continue
        for author in work.get("author", []):
            name = " ".join(filter(None, [author.get("given"), author.get("family")])).strip()
            aff = set(plain(" ".join(a.get("name", "") for a in author.get("affiliation", []))).split())
            if not name or len(org_words & aff) < min(2, len(org_words)) or plain(name) in seen:
                continue
            seen.add(plain(name))
            links = {"Related publication": "https://doi.org/" + doi}
            if re.fullmatch(r"https?://orcid.org/\d{4}-\d{4}-\d{4}-[\dX]{4}", author.get("ORCID", ""), re.I):
                links["ORCID"] = author["ORCID"].replace("http://", "https://")
            people.append({"name": name, "confidence": "related", "affiliation": org, "links": links})
    return people


def enrich(item, source, body):
    root = tree(body)
    main = next(nodes(root, "main"), root)
    kind = source.get("parser")
    link = ""
    if kind == "josh":
        # Ignore the unrelated recommendations and the board's default sector labels below the ad.
        desc = next((node_text(n) for n in walk_nodes(main) if has_class(n, "job-description")), "")
        link = next(
            (a.attrs.get("href", "") for a in nodes(main, "a") if node_text(a).upper() == "APPLY"), ""
        )
        if not link.startswith("https://"):
            link = ""
    elif kind == "aarhus":
        desc = " ".join(node_text(n) for n in walk_nodes(root) if has_class(n, "frame-type-text"))
    else:
        card = next(nodes(main, "article"), main)
        desc = " ".join(node_text(n) for n in nodes(card, "p") if not is_navigation_context(n))[:9500]
    if not desc:
        return item
    if re.search(
        r"\b(?:this (?:job|position|vacancy|opportunity) (?:has (?:expired|closed)|is closed)|applications are now closed)\b",
        desc,
        re.IGNORECASE,
    ):
        return replace(item, description="Applications are now closed")
    access = item.access
    if re.search(
        r"students worldwide|international (?:and|or) domestic|open to international (?:applicants|students)",
        desc,
        re.IGNORECASE,
    ):
        access = "International listed"
    if re.search(r"uk students only|home students only|only open to uk", desc, re.IGNORECASE):
        access = "UK only"
    return replace(
        item,
        description=(item.description + " " + desc).strip(),
        source_url=link,
        access=access,
        deadline=item.deadline or extract_date(desc),
        detail_checked=now_iso(),
        professors=(item.professors or supervisors_from_tree(main, item.url)
                    or supervisors_from_text(desc, item.url)
                    or (supervisors_from_intro(next((n for n in walk_nodes(main) if has_class(n, "job-description")), main), item.url)
                        if kind == "josh" else [])),
    )


def interest(item):
    name = plain(item.title)
    if OFF_SUBJECT.search(name) or not DOMAIN.search(name):
        return 0
    if "irrigat" in name:
        return 6
    if AG.search(name) and WATER.search(name):
        return 5
    if AG.search(name) or "soil moisture" in name or "soil plant" in name:
        return 4
    if (
        re.search(r"\b(?:soil|agro|water|hydrolog|rainfall|drought)\w*\b", name)
        and not matches(item.title, item.description)[0]
    ):
        return 3
    return 2 if "drought" in name or "drainage" in name else 1


def read_source(source, previous=None, fetch_page=fetch):
    source = dict(source)
    source["url"] = source.get("url") or source["feed_url"]
    pages = max(1, min(20, int(source.get("pages", 1))))
    kind = source.get("parser", "auto")
    previous = previous or {}
    status = {
        "name": source["name"],
        "enabled": True,
        "checked_at": now_iso(),
        "pages": 0,
        "details": 0,
        "detail_errors": 0,
    }
    seen = set()
    candidates = {}
    if source.get("deadline_url"):
        body, _ = fetch_page(source["deadline_url"])
        due = programme_due(kind, body)
        if not due:
            raise ValueError("The programme deadline could not be verified")
        source["due"] = due
        status["programme_deadline"] = due
        if due < today().isoformat():
            status.update({"entries_checked": 0, "items_found": 0, "closed": True})
            return [], status

    search_urls = [source["url"]]
    query_topics = source.get("query_topics", [])
    if query_topics:
        parts = urlsplit(source["url"])
        base_query = [(key, value) for key, value in parse_qsl(parts.query, keep_blank_values=True) if key != "q"]
        search_urls = [
            urlunsplit(
                (parts.scheme, parts.netloc, parts.path, urlencode([*base_query, ("q", str(topic))]), parts.fragment)
            )
            for topic in query_topics
        ]
    search_urls.extend(source.get("direct_urls", []))
    for first_url in search_urls:
        url = first_url
        local_seen = set()
        while url and url not in seen and len(local_seen) < pages:
            try:
                body, base = fetch_page(url)
                entries, mode, nxt = parse_page(body, dict(source, url=base, first=first_url))
                seen.add(url)
                local_seen.add(url)
                status["mode"] = mode
                status["pages"] += 1
                for item in entries:
                    if item.url not in candidates or len(item.title) > len(candidates[item.url].title):
                        candidates[item.url] = item
                url = nxt
            except Exception as exc:
                if not seen:
                    raise
                status["warning"] = "Only some pages were readable: " + str(exc)[:110]
                break

    status["entries_checked"] = len(candidates)
    if not candidates:
        status["warning"] = "No readable listings. The page may be empty or require JavaScript."
    jobs = []
    budget = min(100, int(source.get("details", 20)))
    cache_limit = (datetime.now(UTC) - timedelta(hours=18)).isoformat()
    ordered = [l for l in candidates.values() if acceptable(l)]
    if budget:
        ordered.sort(key=interest, reverse=True)
    for item in ordered:
        if (
            source.get("details", 20)
            and interest(item) >= 2
            and urlsplit(item.url).netloc == urlsplit(source["url"]).netloc
            and not urlsplit(item.url).fragment
            and normalize_url(item.url) not in {normalize_url(url) for url in source.get("direct_urls", [])}
        ):
            last = previous.get(item.url)
            if (
                last
                and last.get("detail_checked", "") > cache_limit
                and last.get("source") == source["name"]
                and last.get("title") == item.title
                and last.get("professors")
            ):
                saved = dict(
                    last, last_seen=now_iso(), deadline_date=item.deadline[:10] or last.get("deadline_date")
                )
                if not expired(saved):
                    saved.pop("retained", None)
                    jobs.append(saved)
                continue
            if budget:
                budget -= 1
                try:
                    body, _ = fetch_page(item.url)
                    item = enrich(item, source, body)
                    status["details"] += 1
                except (OSError, ValueError, RecursionError, ET.ParseError):
                    status["detail_errors"] += 1
        curated = project_people(item, source.get("organization", ""))
        if curated:
            item = replace(item, professors=curated)
        elif not item.professors:
            item = replace(item, professors=project_contacts(item, source.get("organization", "")))
        job = finalize(item, source)
        if job:
            if source.get("parser") == "terra" and urlsplit(item.url).path.lower().endswith(".pdf"):
                previous_people = (previous.get(item.url) or {}).get("professors", [])
                people = previous_people or terra_supervisors(item.url)
                if people:
                    job["professors"] = add_verified_profiles(people, job.get("organization"))
            jobs.append(job)
    if status["detail_errors"]:
        status["warning"] = "Some detail pages could not be read. Titles and listing cards were used."
    jobs = deduplicate(jobs)
    status["items_found"] = len(jobs)
    return jobs, status


def expired(job):
    due = job.get("deadline_date")
    return bool(due and due[:10] < today().isoformat())


def title_key(title):
    t = plain(title)
    t = re.sub(
        r"^(?:(?:centa |iapetus dtp |gw4 dltp )?(?:20\d\d [a-z]+\d+ |yes \d+ \w+ \d+ |cr20\d\d \d+ )?(?:ph d |phd )?(?:project )?)",
        "",
        t,
    )
    t = re.sub(r" (?:ph d|phd)$", "", t)
    return t.replace(" ", "")


def deduplicate(jobs):
    result = []
    urls, titles = {}, {}

    def quality(j):
        return (
            not j.get("retained"),
            not bool(re.search(r"joshswaterjobs|agriphd\.com|agristok|findaphd", j["url"])),
            bool(j.get("deadline_date")),
            j.get("score", 0),
            len(j.get("matched", [])),
        )

    for job in sorted(jobs, key=quality, reverse=True):
        if expired(job):
            continue
        url = job["url"].rstrip("/")
        key = title_key(job["title"])
        old = urls.get(url)
        if old is None and len(key) > 30:
            other = titles.get(key)
            if other and (not job["country"] or not other["country"] or job["country"] == other["country"]):
                old = other
        if old is not None:
            if not old.get("access"):
                old["access"] = job.get("access", "")
            if not old.get("professors") and job.get("professors"):
                old["professors"] = job["professors"]
            if not old.get("posted_at"):
                old["posted_at"] = job.get("posted_at")
            if not old.get("deadline_date"):
                old["deadline_date"] = job.get("deadline_date")
            if not old.get("organization") or old.get("organization") in {
                "CENTA doctoral partnership",
                "University of Leeds / University of York",
            }:
                old["organization"] = job.get("organization") or old.get("organization", "")
            if old.get("funding") == "Not stated":
                old["funding"] = job.get("funding", "Not stated")
            for field in ("topics", "matched"):
                old[field] = list(dict.fromkeys(old.get(field, []) + job.get(field, [])))
            old["score"] = max(old.get("score", 1), job.get("score", 1))
            continue
        urls[url] = titles[key] = dict(job)
        result.append(urls[url])
    return result


def last_publication():
    # A GitHub Pages build starts from a clean checkout each time. Use only this
    # tracker's own last publication, and only data produced by the same schema.
    try:
        if os.getenv("GITHUB_REPOSITORY") == "alipirans1550/irrigation-phd-tracker":
            data = json.loads(fetch("https://alipirans1550.github.io/irrigation-phd-tracker/jobs.json")[0])
        else:
            data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        if data.get("schema") == 2:
            return data.get("jobs", [])
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        print("Previous scan unavailable:", str(exc)[:100])
    return []


def collect(sources, previous, fetch_page=fetch):
    prior = {j["url"]: j for j in previous if not expired(j) and normalize_url(j.get("url", ""))}
    statuses = [None] * len(sources)
    batches = [[] for _ in sources]
    with ThreadPoolExecutor(max_workers=12) as pool:
        active = {}
        for i, s in enumerate(sources):
            if s.get("enabled", True):
                active[pool.submit(read_source, s, prior, fetch_page)] = i
            else:
                statuses[i] = {"name": s["name"], "enabled": False}
        for task in as_completed(active):
            i = active[task]
            try:
                batches[i], statuses[i] = task.result()
            except Exception as exc:  # noqa: BLE001 - isolate broken sources in a batch
                statuses[i] = {
                    "name": sources[i]["name"],
                    "enabled": True,
                    "checked_at": now_iso(),
                    "error": f"{type(exc).__name__}: {str(exc)[:150]}",
                }
    jobs = [j for group in batches for j in group]
    cutoff = (datetime.now(UTC) - timedelta(days=RETENTION_DAYS)).isoformat()
    failed = {
        s["name"] for s in statuses if s.get("error") or (s.get("warning") and not s.get("detail_errors"))
    }
    for old in prior.values():
        if (
            old.get("source") in failed
            and old.get("last_seen", "") > cutoff
        ):
            jobs.append(dict(old, retained=True))
    jobs = deduplicate(jobs)
    def recover_supervisors(job):
        for url in dict.fromkeys([job.get("original_url"), job.get("url")]):
            if not url or not url.startswith("https://") or urlsplit(url).fragment:
                continue
            try:
                body, _ = fetch_page(url)
                root = tree(body)
                main = next(nodes(root, "main"), root)
                people = supervisors_from_tree(main, url) or supervisors_from_text(node_text(main), url)
                if people:
                    return add_verified_profiles(people, job.get("organization"))
            except (OSError, ValueError, RecursionError, KeyError):
                continue
        return []
    missing = [j for j in jobs if not j.get("professors")]
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(recover_supervisors, j): j for j in missing}
        for future in as_completed(futures):
            try:
                people = future.result()
                if people:
                    futures[future]["professors"] = people
            except (OSError, ValueError, TypeError, KeyError):
                pass
    # Related authors are clearly marked and never presented as supervisors.
    pending = [j for j in jobs if not j.get("professors") and j.get("organization")]
    def find_related(job):
        item = Listing(job["title"], job["url"], org=job["organization"])
        return related_researchers(item)
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(find_related, job): job for job in pending}
        for future in as_completed(futures):
            try:
                people = future.result()
                if people:
                    futures[future]["professors"] = people
            except (OSError, ValueError, TypeError):
                pass
    scan_time = now_iso()
    for job in jobs:
        old = prior.get(normalize_url(job.get("url", "")), {})
        job["added_at"] = old.get("added_at") or scan_time
    jobs.sort(key=lambda j: (-j["score"], j.get("deadline_date") or "9999", j["title"]))
    return {"schema": 2, "updated_at": now_iso(), "jobs": jobs, "sources": statuses}


def main():
    source_list = json.loads(SOURCES_FILE.read_text(encoding="utf-8"))
    payload = collect(source_list, last_publication())
    for status in payload["sources"]:
        print(
            status["name"],
            status.get("entries_checked", 0),
            "entries,",
            status.get("items_found", 0),
            "matches",
            status.get("error") or status.get("warning", ""),
        )
    if not any(s.get("entries_checked") for s in payload["sources"]):
        raise SystemExit("No readable entries on any source. Preserving previous deployment.")
    DATA_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Saved", len(payload["jobs"]), "unique positions.")


if __name__ == "__main__":
    main()
