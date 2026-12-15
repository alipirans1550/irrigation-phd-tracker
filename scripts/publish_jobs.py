"""Build an encrypted full publication and a public two-position preview."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import update_jobs

ROOT = Path(__file__).resolve().parents[1]


def public_preview(payload):
    return {**payload, "jobs": payload["jobs"][:2]}


def migrate_sources(settings, defaults):
    """Add each new source pack once, preserving existing choices and settings."""
    sources = settings["sources"]
    version = int(settings.get("sourcePackVersion") or 0)
    known = {source["url"] for source in sources}
    for source in defaults:
        if version < source.get("pack_version", 0) <= 2 and source["url"] not in known:
            sources.append(source)
            known.add(source["url"])
    settings["sourcePackVersion"] = max(version, 2)
    return sources


def diagnose_empty_sources(sources, statuses):
    """Report public default-page markup hints for parser maintenance."""
    from concurrent.futures import ThreadPoolExecutor
    from urllib.parse import urljoin
    defaults = {s["url"] for s in json.loads(update_jobs.SOURCES_FILE.read_text(encoding="utf-8"))}
    def inspect(source):
        try:
            body, base = update_jobs.fetch(source["url"])
            root = update_jobs.tree(body)
            main = next(update_jobs.nodes(root, "main"), root)
            import re
            links = []
            for a in update_jobs.nodes(root, "a"):
                title = update_jobs.title_from_anchor(a)[:100]
                href = a.attrs.get("href", "")
                if not href or href.startswith(("#", "mailto:", "javascript:")):
                    continue
                if re.search(r"ph\.?d|doctoral|studentship|/jobs?/|vacanc|/positions?/|scholarship", title + " " + href, re.I):
                    if not re.search(r"^(find|view all|search|open positions|phd positions|phd vacancies|jobs and vacancies)$", title, re.I):
                        links.append([title, urljoin(base, href)[:160], update_jobs.is_navigation_context(a)])
                if len(links) >= 5:
                    break
            heads = [update_jobs.node_text(n)[:110] for n in update_jobs.walk_nodes(root)
                     if n.tag in ("h2", "h3", "h4", "button")
                     and re.search(r"ph\.?d|doctoral|studentship|irrigation|drought|water management", update_jobs.node_text(n), re.I)][:5]
            return (source["name"], links, heads)
        except Exception as exc:
            return (source["name"], str(exc)[:150])
    selected = [s for s, status in zip(sources, statuses)
                if s["url"] in defaults and status.get("enabled") and not status.get("error")
                and not status.get("entries_checked") and not status.get("closed")]
    with ThreadPoolExecutor(max_workers=5) as pool:
        for result in pool.map(inspect, selected):
            print("PARSER-HINTS", json.dumps(result, ensure_ascii=True), flush=True)


def main():
    settings_file = ROOT / "scanner-settings.json"
    if settings_file.exists():
        settings = json.loads(settings_file.read_text(encoding="utf-8"))
        had_version = bool(settings.get("sourcePackVersion"))
        defaults = json.loads(update_jobs.SOURCES_FILE.read_text(encoding="utf-8"))
        sources = migrate_sources(settings, defaults)
        update_jobs.CUSTOM_KEYWORDS = (settings.get("keywords", []) if had_version
                                       else settings.get("keywords") or update_jobs.DEFAULT_KEYWORDS)
    else:
        sources = json.loads(update_jobs.SOURCES_FILE.read_text(encoding="utf-8"))
    # The Worker carries forward added dates and recently seen entries from
    # temporarily unavailable sources when it decrypts the new publication.
    payload = update_jobs.collect(sources, [])
    diagnose_empty_sources(sources, payload["sources"])
    for source in payload["sources"]:
        print(source["name"], source.get("entries_checked", 0), "entries",
              source.get("items_found", 0), "matches", source.get("error") or source.get("warning", ""))
    if not any(source.get("entries_checked") for source in payload["sources"]):
        raise SystemExit("No readable sources. Previous publication preserved.")
    sealed = subprocess.run(
        ["node", str(ROOT / "scripts" / "seal_jobs.mjs")],
        input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        stdout=subprocess.PIPE, check=True,
    ).stdout
    (ROOT / "sealed.json").write_bytes(sealed)
    update_jobs.DATA_FILE.write_text(json.dumps(public_preview(payload), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Prepared", len(payload["jobs"]), "encrypted positions and at most two public previews.")


if __name__ == "__main__":
    main()
