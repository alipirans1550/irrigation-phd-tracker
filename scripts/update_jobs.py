#!/usr/bin/env python3
"""Check configured public job pages and RSS/Atom feeds for relevant PhD listings."""

from __future__ import annotations

import html
import ipaddress
import json
import re
import socket
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urldefrag, urljoin, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[1]
SOURCES_FILE = ROOT / "sources.json"
DATA_FILE = ROOT / "jobs.json"
USER_AGENT = "IrrigationPhDFinder/1.1 (+https://github.com/alipirans1550/irrigation-phd-tracker)"
MAX_PAGE_BYTES = 5_000_000
RETENTION_DAYS = 21
STALE_LISTING_DAYS = 90
MAX_LISTING_TEXT = 2400
MAX_LISTING_LINKS = 6
EXCLUDED_COUNTRIES = {"united states"}
VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
SKIP_TEXT_TAGS = {"script", "style", "noscript", "svg", "template"}
CARD_CLASS_HINTS = ("-card", "card-", "teaser", "listing", "result", "vacancy", "job-item", "position-item", "opportunity-item", "post-outer", "entry-content")
NAV_CLASS_HINTS = ("navigation", "navbar", "menu", "breadcrumb", "post-label", "label-list", "tag-list", "category-list", "pagination", "social", "share", "sidebar", "widget")

PHD_RE = re.compile(r"\b(ph\.?d\.?|doctoral|doctorate|studentship|doctoral candidate)\b", re.I)
# High-recall research phrases based on Ali Akbarzadeh's CV: field irrigation,
# deficit irrigation/PRD, rice, water productivity, soil moisture, crop response,
# and drought/heat stress. Keep the PhD requirement in make_job() so these terms
# broaden subject coverage without turning ordinary job pages into results.
TOPIC_TERMS = {
    "Irrigation": (
        "irrigation", "irrigated", "irrigate", "irrigation scheduling",
        "deficit irrigation", "regulated deficit irrigation", "rdi",
        "partial root zone drying", "partial root-zone drying", "prd irrigation",
        "alternate partial root zone drying", "furrow irrigation",
        "raised bed irrigation", "raised-bed irrigation", "aerobic rice",
        "rice irrigation", "irrigation in rice", "rice water management",
        "raised bed rice", "furrow irrigated rice",
        "drip irrigation", "precision irrigation", "water saving irrigation",
        "water application", "irrigation management", "irrigation evaluation",
        "irrigation system design", "pressurized irrigation",
        "peppermint irrigation", "peppermint water stress",
        "irrigation of medicinal plants", "water productivity of medicinal plants",
        "essential oil yield irrigation",
    ),
    "Water resources": (
        "agricultural water", "agricultural water management", "water resources",
        "water management", "water productivity", "crop water productivity",
        "irrigation water productivity", "water use efficiency",
        "water-use efficiency", "irrigation efficiency", "water conservation",
        "water reuse", "water balance", "soil water balance",
        "crop water management", "irrigation water use", "water yield trade off",
        "water yield trade offs", "water yield quality trade off",
        "water yield quality trade offs", "water-yield-quality trade-offs",
    ),
    "Drainage": (
        "drainage", "drainage engineering", "subsurface drainage",
        "agricultural drainage", "waterlogging",
    ),
    "Drought and heat": (
        "drought", "drought stress", "drought resilience", "drought adaptation",
        "heat stress", "heatwave", "heat wave", "hydrothermal",
        "water stress", "water deficit", "soil water deficit", "abiotic stress",
        "plant stress physiology", "crop stress physiology", "crop response to drought",
        "climate stress", "climate resilience in agriculture",
        "physiological response to drought", "plant physiology under drought",
        "plant physiology under water stress",
    ),
    "Crop water relations": (
        "crop water relations", "crop water use", "crop response to irrigation",
        "crop response to drought", "crop response to water stress",
        "plant water relations", "plant-water relations", "soil plant water",
        "soil moisture", "soil moisture monitoring", "soil moisture dynamics",
        "soil moisture deficit", "soil water content", "root zone moisture",
        "root-zone moisture", "root zone water", "root water uptake",
        "root length density", "plant stress physiology", "crop stress physiology",
        "plant phenotyping under drought", "crop phenotyping for water stress",
        "time domain reflectometry", "gravimetric soil moisture", "tdr", "spad",
    ),
}


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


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
    value = value.strip()
    if re.fullmatch(r"\d{1,2}\s+[A-Za-z]{3,9}", value):
        value = f"{value} {datetime.now(timezone.utc).year}"
    parsed = None
    for fmt in ("%d %B %Y", "%d %b %Y", "%B %d, %Y", "%b %d, %Y", "%Y-%m-%d"):
        try:
            parsed = datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
            break
        except ValueError:
            continue
    if parsed is None:
        try:
            parsed = parsedate_to_datetime(value)
        except (TypeError, ValueError, OverflowError):
            try:
                parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError:
                return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).replace(microsecond=0).isoformat()


def normalize_url(value: str) -> str:
    value = (value or "").strip()
    if not value:
        return ""
    value, _fragment = urldefrag(value)
    parts = urlsplit(value)
    if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
        return ""
    return urlunsplit((parts.scheme.lower(), parts.netloc, parts.path.rstrip("/"), parts.query, ""))


def validate_public_source_url(value: str) -> str:
    normalized = normalize_url(value)
    if not normalized:
        raise ValueError("Source URL must use http or https")
    parts = urlsplit(normalized)
    hostname = (parts.hostname or "").lower().rstrip(".")
    if not hostname or hostname in {"localhost", "localhost.localdomain"} or hostname.endswith((".local", ".internal", ".localhost")):
        raise ValueError("Local and internal network addresses are not allowed")
    try:
        addresses = {ipaddress.ip_address(hostname)}
    except ValueError:
        try:
            addresses = {ipaddress.ip_address(result[4][0]) for result in socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)}
        except OSError as exc:
            raise ValueError(f"Could not resolve source host: {exc}") from exc
    if not addresses or any(not address.is_global for address in addresses):
        raise ValueError("Source must resolve only to public internet addresses")
    return normalized


def topic_matches(text: str) -> list[str]:
    lowered = re.sub(r"\s+", " ", re.sub(r"[\u2010-\u2015\-]+", " ", text.lower()))
    return [topic for topic, terms in TOPIC_TERMS.items() if any((bool(re.search(rf"\b{term}\b", lowered)) if term in {"rdi", "prd", "tdr", "spad"} else re.sub(r"[\u2010-\u2015\-]+", " ", term) in lowered) for term in terms)]


def infer_funding(text: str) -> str:
    lowered = text.lower()
    if "fully funded" in lowered or "full funding" in lowered:
        return "Fully funded"
    if any(term in lowered for term in ("funded", "studentship", "scholarship", "stipend", "salary")):
        return "Funding mentioned — verify details"
    return "Not stated"


def infer_deadline(text: str) -> str:
    match = re.search(r"(?:application\s+)?(?:deadline|closing\s+date|apply\s+by)\s*[:\-]?\s*([^.;\n]{3,48})", text, re.I)
    return match.group(1).strip(" :,-") if match else ""


def infer_posted_at(text: str) -> str | None:
    match = re.search(
        r"(?:posted(?:\s+on)?|date\s+added|published(?:\s+on)?)\s*[:\-]?\s*(\d{1,2}\s+[A-Za-z]{3,9}(?:\s+\d{4})?|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})",
        text,
        re.I,
    )
    return parse_date(match.group(1)) if match else None


def infer_posted_at_from_url(url: str) -> str | None:
    match = re.search(r"/(20\d{2})/(\d{1,2})/", urlsplit(url).path)
    if not match:
        return None
    year, month = (int(value) for value in match.groups())
    try:
        return datetime(year, month, 1, tzinfo=timezone.utc).isoformat()
    except ValueError:
        return None


def infer_country(text: str) -> str:
    if re.search(r"\b(?:u\.?s\.?a\.?|united states(?: of america)?)\b", text, re.I):
        return "United States"
    countries = (
        "United Kingdom", "UK", "Canada", "Australia", "New Zealand", "Germany", "France", "Italy",
        "Denmark", "Sweden", "Norway", "Finland", "Netherlands", "Belgium", "Switzerland", "Austria",
        "Spain", "Portugal", "Ireland", "Poland", "Czech Republic", "Armenia", "Japan", "China", "India",
        "Brazil", "Morocco", "South Africa", "Austria",
    )
    lowered = text.lower()
    for country in countries:
        if re.search(rf"\b{re.escape(country.lower())}\b", lowered):
            return "United Kingdom" if country == "UK" else country
    return ""


def deadline_date_from_text(text: str) -> str | None:
    deadline_text = infer_deadline(text)
    if not deadline_text:
        return None
    return parse_date(deadline_text)


def is_stale_listing(job: dict) -> bool:
    posted_at = parse_date(job.get("posted_at") or "")
    if not posted_at:
        return False
    posted = datetime.fromisoformat(posted_at)
    if datetime.now(timezone.utc) - posted <= timedelta(days=STALE_LISTING_DAYS):
        return False
    deadline = parse_date(job.get("deadline_date") or "")
    return not deadline or datetime.fromisoformat(deadline) < datetime.now(timezone.utc)


def make_job(title: str, link: str, description: str, source_name: str, posted_at: str | None = None, organization: str = "", country_hint: str = "") -> dict | None:
    title = clean_html(title)
    link = normalize_url(link)
    summary = clean_html(description)
    raw_text = f"{title} {summary}"
    topics = topic_matches(raw_text)
    if not title or not link or not PHD_RE.search(raw_text) or not topics:
        return None
    country = country_hint or infer_country(raw_text)
    if country.lower() in EXCLUDED_COUNTRIES:
        return None
    deadline_text = infer_deadline(raw_text)
    return {
        "id": link,
        "title": title[:260],
        "organization": clean_html(organization)[:120],
        "country": country,
        "url": link,
        "source": source_name,
        "summary": summary[:700],
        "topics": topics,
        "funding": infer_funding(raw_text),
        "posted_at": posted_at or infer_posted_at(raw_text),
        "deadline_text": deadline_text[:100],
        "deadline_date": deadline_date_from_text(raw_text),
        "last_seen": now_iso(),
    }


def make_rss_item(item: ET.Element, source: dict) -> dict | None:
    title = child_text(item, "title")
    link = child_text(item, "link")
    if not link:
        for child in list(item):
            if local_name(child.tag) == "link" and child.attrib.get("href"):
                link = child.attrib["href"]
                break
    link = urljoin(source.get("url") or source.get("feed_url", ""), link)
    description = child_text(item, "description", "summary", "content", "encoded")
    raw_text = f"{title} {clean_html(description)} {clean_html(child_text(item, 'category'))}"
    posted_at = parse_date(child_text(item, "pubdate", "published", "updated", "date"))
    organization = child_text(item, "organization", "publisher", "source", "creator")
    job = make_job(title, link, raw_text, source.get("name", "RSS source"), posted_at, organization)
    return None if job and is_stale_listing(job) else job


class HtmlNode:
    def __init__(self, tag: str, attrs: dict[str, str], parent: "HtmlNode | None" = None):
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
    if node.tag in SKIP_TEXT_TAGS:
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
    if node.tag in {"article", "li"}:
        return True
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
        if current.tag in {"nav", "header", "aside"}:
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
        if is_card_container(parent):
            return parent
        if len(node_text(parent)) <= MAX_LISTING_TEXT and descendant_link_count(parent) <= MAX_LISTING_LINKS:
            fallback = parent
        else:
            break
        parent = parent.parent
        steps += 1
    return fallback


def title_from_anchor(anchor: HtmlNode) -> str:
    for key in ("aria-label", "title", "data-title"):
        value = anchor.attrs.get(key, "").strip()
        if value:
            return value
    for child in walk_nodes(anchor):
        if child.tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            value = node_text(child)
            if value:
                return value
    value = node_text(anchor)
    value = re.sub(r"^(?:(?:featured|new|hiring|open to international|local recruitment)\s+)+", "", value, flags=re.I)
    return value[:320]


def make_html_jobs(body: bytes, source: dict) -> tuple[list[dict], int]:
    encoding = "utf-8"
    try:
        page_text = body.decode(encoding, errors="replace")
    except LookupError:
        page_text = body.decode("utf-8", errors="replace")
    parser = HtmlTreeBuilder()
    parser.feed(page_text)
    jobs = []
    candidates = 0
    base_url = source.get("url") or source.get("feed_url", "")
    source_parts = urlsplit(base_url)
    source_is_phd_listing = bool(re.search(r"phd|doctoral|doctorate|studentship", f"{source.get('name', '')} {source_parts.path}", re.I))
    for node in walk_nodes(parser.root):
        if node.tag != "a":
            continue
        href = node.attrs.get("href", "").strip()
        if not href or href.startswith(("#", "javascript:", "mailto:", "tel:")):
            continue
        link = urljoin(base_url, href)
        if is_category_link(link) or is_navigation_context(node):
            continue
        title = title_from_anchor(node)
        if len(title) < 12 or (not PHD_RE.search(title) and not source_is_phd_listing):
            continue
        context = listing_context(node)
        detail = node_text(context)
        if not PHD_RE.search(f"{title} {detail}"):
            if not source_is_phd_listing:
                continue
            detail = f"{detail} Doctoral PhD listing"
        candidates += 1
        job = make_job(title, link, detail, source.get("name", "Web page"), country_hint=source.get("country", ""))
        if job:
            if not job.get("posted_at"):
                job["posted_at"] = infer_posted_at_from_url(link)
            if not is_stale_listing(job):
                jobs.append(job)
    return jobs, candidates


def parse_source_body(body: bytes, source: dict) -> tuple[list[dict], str, int]:
    mode = str(source.get("mode", "auto")).lower()
    if mode in {"auto", "rss", "atom"}:
        try:
            root = ET.fromstring(body)
            entries = [node for node in root.iter() if local_name(node.tag) in {"item", "entry"}]
            if entries or mode in {"rss", "atom"}:
                jobs = [job for item in entries if (job := make_rss_item(item, source))]
                return jobs, "rss/atom", len(entries)
        except ET.ParseError:
            if mode in {"rss", "atom"}:
                raise
    if mode in {"auto", "html"}:
        jobs, candidates = make_html_jobs(body, source)
        return jobs, "html", candidates
    raise ValueError("Mode must be auto, html, rss, or atom")


def read_source(source: dict) -> tuple[list[dict], str, int]:
    url = validate_public_source_url(source.get("url") or source.get("feed_url", ""))
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.5",
        },
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        body = response.read(MAX_PAGE_BYTES + 1)
    if len(body) > MAX_PAGE_BYTES:
        raise ValueError("Page exceeded the 5 MB safety limit")
    return parse_source_body(body, source)


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def deduplicate(jobs: list[dict]) -> list[dict]:
    unique = {}
    title_keys = set()
    for job in jobs:
        link_key = normalize_url(job.get("url") or job.get("id", ""))
        title_key = re.sub(r"[^a-z0-9]+", "", (job.get("title") or "").lower())
        if link_key in unique or (len(title_key) >= 24 and title_key in title_keys):
            continue
        unique[link_key] = job
        if len(title_key) >= 24:
            title_keys.add(title_key)
    return list(unique.values())


def main() -> None:
    sources = load_json(SOURCES_FILE, [])
    previous = load_json(DATA_FILE, {"jobs": [], "sources": []})
    source_status: list[dict | None] = [None] * len(sources)
    collected: list[dict] = []
    had_success = False
    candidate_count = 0

    enabled_indices = []
    for index, source in enumerate(sources):
        if not source.get("enabled", True):
            source_status[index] = {"name": source.get("name", "Source"), "enabled": False}
        else:
            enabled_indices.append(index)

    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(read_source, sources[index]): index for index in enabled_indices}
        for future in as_completed(futures):
            index = futures[future]
            source = sources[index]
            status = {"name": source.get("name", "Web source"), "enabled": True, "checked_at": now_iso()}
            try:
                jobs, mode, candidates = future.result()
                had_success = True
                status.update({"mode": mode, "items_found": len(jobs), "entries_checked": candidates})
                collected.extend(jobs)
                candidate_count += candidates
            except Exception as exc:  # Keep a source failure visible without losing results from working sites.
                status["error"] = f"{type(exc).__name__}: {str(exc)[:180]}"
            source_status[index] = status

    collected = deduplicate(collected)
    collected_by_url = {job["id"]: job for job in collected}
    cutoff = datetime.now(timezone.utc) - timedelta(days=RETENTION_DAYS)
    for old in previous.get("jobs", []):
        key = normalize_url(old.get("url") or old.get("id", ""))
        if not key or key in collected_by_url:
            continue
        last_seen = parse_date(old.get("last_seen") or old.get("posted_at") or "")
        if last_seen:
            try:
                if datetime.fromisoformat(last_seen) < cutoff:
                    continue
            except ValueError:
                continue
        if not had_success or last_seen:
            collected_by_url[key] = old

    payload = {
        "updated_at": now_iso(),
        "jobs": sorted(collected_by_url.values(), key=lambda job: job.get("posted_at") or job.get("last_seen") or "", reverse=True),
        "sources": [status for status in source_status if status is not None],
    }
    DATA_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Checked {len(enabled_indices)} enabled sources and {candidate_count} page/feed entries.")
    print(f"Saved {len(payload['jobs'])} unique matching listings.")
    for status in payload["sources"]:
        if status.get("error"):
            print(f"Source error — {status['name']}: {status['error']}")
        else:
            print(f"Source checked — {status['name']}: {status.get('items_found', 0)} matching listings")


if __name__ == "__main__":
    main()
