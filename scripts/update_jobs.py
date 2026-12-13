#!/usr/bin/env python3
"""Fetch configured public RSS feeds and keep matching PhD opportunities."""

from __future__ import annotations

import html
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urldefrag, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[1]
SOURCES_FILE = ROOT / "sources.json"
DATA_FILE = ROOT / "jobs.json"
USER_AGENT = "IrrigationPhDFinder/1.0 (+public RSS feed reader)"
MAX_FEED_BYTES = 5_000_000
RETENTION_DAYS = 21

PHD_RE = re.compile(r"\b(ph\.?d\.?|doctoral|doctorate|studentship|doctoral candidate)\b", re.I)
TOPIC_TERMS = {
    "Irrigation": ("irrigation", "irrigated", "irrigate", "irrigation scheduling", "deficit irrigation", "water application"),
    "Water resources": ("agricultural water", "water resources", "water management", "water productivity", "water use efficiency"),
    "Drainage": ("drainage", "drainage engineering", "subsurface drainage", "waterlogging"),
    "Drought and heat": ("drought", "heat stress", "heatwave", "hydrothermal", "water stress", "climate stress"),
    "Crop water relations": ("crop water", "crop response", "plant water", "crop physiology", "soil moisture", "root zone"),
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
    if parsed is None:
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
    return urlunsplit((parts.scheme, parts.netloc, parts.path.rstrip("/"), parts.query, ""))


def topic_matches(text: str) -> list[str]:
    lowered = text.lower()
    return [topic for topic, terms in TOPIC_TERMS.items() if any(term in lowered for term in terms)]


def infer_funding(text: str) -> str:
    lowered = text.lower()
    if "fully funded" in lowered or "full funding" in lowered:
        return "Fully funded"
    if any(term in lowered for term in ("funded", "studentship", "scholarship", "stipend")):
        return "Funding mentioned — verify details"
    return "Not stated"


def infer_deadline(text: str) -> str:
    match = re.search(r"(?:application\s+)?(?:deadline|closing\s+date|apply\s+by)\s*[:\-]?\s*([^.;\n]{3,48})", text, re.I)
    return match.group(1).strip(" :,-") if match else ""


def infer_country(text: str) -> str:
    countries = (
        "United Kingdom", "UK", "Canada", "Australia", "New Zealand", "Germany", "France", "Italy",
        "Denmark", "Sweden", "Norway", "Finland", "Netherlands", "Belgium", "Switzerland", "Austria",
        "Spain", "Portugal", "Ireland", "Poland", "Czech Republic", "Armenia", "Japan", "China", "India",
        "United States", "USA", "United States of America",
    )
    lowered = text.lower()
    for country in countries:
        if re.search(rf"\b{re.escape(country.lower())}\b", lowered):
            if country == "UK":
                return "United Kingdom"
            if country in {"USA", "United States of America"}:
                return "United States"
            return country
    return ""


def make_item(item: ET.Element, source_name: str) -> dict | None:
    title = clean_html(child_text(item, "title"))
    link = child_text(item, "link")
    if not link:
        for child in list(item):
            if local_name(child.tag) == "link" and child.attrib.get("href"):
                link = child.attrib["href"]
                break
    link = normalize_url(link)
    description = child_text(item, "description", "summary", "content", "encoded")
    summary = clean_html(description)
    raw_text = f"{title} {summary} {clean_html(child_text(item, 'category'))}"
    topics = topic_matches(raw_text)
    if not title or not link or not PHD_RE.search(raw_text) or not topics:
        return None

    posted_at = parse_date(child_text(item, "pubdate", "published", "updated", "date"))
    deadline_text = infer_deadline(raw_text)
    deadline_date = parse_date(deadline_text)
    if not deadline_date:
        # Normalize common date-only deadlines without guessing ambiguous formats.
        for fmt in ("%d %B %Y", "%d %b %Y", "%B %d, %Y", "%b %d, %Y", "%Y-%m-%d"):
            try:
                deadline_date = datetime.strptime(deadline_text, fmt).replace(tzinfo=timezone.utc).isoformat()
                break
            except ValueError:
                continue

    organization = clean_html(child_text(item, "organization", "publisher", "source"))
    return {
        "id": link,
        "title": title[:260],
        "organization": organization[:120],
        "country": infer_country(raw_text),
        "url": link,
        "source": source_name,
        "summary": summary[:700],
        "topics": topics,
        "funding": infer_funding(raw_text),
        "posted_at": posted_at,
        "deadline_text": deadline_text[:100],
        "deadline_date": deadline_date,
        "last_seen": now_iso(),
    }


def read_feed(source: dict) -> list[dict]:
    request = urllib.request.Request(source["feed_url"], headers={"User-Agent": USER_AGENT, "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml"})
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read(MAX_FEED_BYTES + 1)
    if len(body) > MAX_FEED_BYTES:
        raise ValueError("Feed exceeded the 5 MB safety limit")
    root = ET.fromstring(body)
    entries = [node for node in root.iter() if local_name(node.tag) in {"item", "entry"}]
    found = []
    for entry in entries:
        job = make_item(entry, source.get("name", "RSS source"))
        if job:
            found.append(job)
    return found


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def main() -> None:
    sources = load_json(SOURCES_FILE, [])
    previous = load_json(DATA_FILE, {"jobs": [], "sources": []})
    source_status = []
    collected: dict[str, dict] = {}
    had_success = False

    for source in sources:
        if not source.get("enabled", True):
            source_status.append({"name": source.get("name", "RSS source"), "enabled": False})
            continue
        status = {"name": source.get("name", "RSS source"), "enabled": True, "checked_at": now_iso()}
        try:
            items = read_feed(source)
            had_success = True
            status["items_found"] = len(items)
            for job in items:
                collected[job["id"]] = job
        except Exception as exc:  # Keep a source failure visible without losing other feeds.
            status["error"] = f"{type(exc).__name__}: {str(exc)[:180]}"
        source_status.append(status)

    cutoff = datetime.now(timezone.utc) - timedelta(days=RETENTION_DAYS)
    for old in previous.get("jobs", []):
        key = normalize_url(old.get("url") or old.get("id", ""))
        if not key or key in collected:
            continue
        last_seen = parse_date(old.get("last_seen") or old.get("posted_at") or "")
        if last_seen:
            try:
                if datetime.fromisoformat(last_seen) < cutoff:
                    continue
            except ValueError:
                continue
        if not had_success or last_seen:
            collected[key] = old

    payload = {
        "updated_at": now_iso(),
        "jobs": sorted(collected.values(), key=lambda job: job.get("posted_at") or "", reverse=True),
        "sources": source_status,
    }
    DATA_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(payload['jobs'])} matching listings from {sum(s.get('items_found', 0) for s in source_status)} feed entries.")
    for status in source_status:
        if status.get("error"):
            print(f"Source error — {status['name']}: {status['error']}")


if __name__ == "__main__":
    main()
