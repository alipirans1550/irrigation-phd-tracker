"""Build an encrypted Worker publication and a full public listing."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import update_jobs

ROOT = Path(__file__).resolve().parents[1]


def migrate_sources(settings, defaults):
    """Add each new source pack once, preserving existing choices and settings."""
    sources = settings["sources"]
    version = int(settings.get("sourcePackVersion") or 0)
    known = {source["url"] for source in sources}
    for source in defaults:
        if version < source.get("pack_version", 0) <= 2 and source["url"] not in known:
            sources.append(source)
            known.add(source["url"])
    if version < 3:
        revisions = {s.get("previous_url"): s for s in defaults if s.get("revision") == 3}
        for source in sources:
            revision = revisions.get(source.get("url"))
            if revision:
                # Keep the administrator's enabled choice and custom scan limits.
                for key in ("url", "parser", "phd_only", "country", "organization"):
                    if key in revision:
                        source[key] = revision[key]
                source["previous_url"] = revision["previous_url"]
                source["revision"] = 3
    if version < 4:
        # Earlier user-added lu.se links returned 403; keep them pointed at the
        # public English vacancy page without losing their enabled setting.
        aliases = {"https://lu.se/vacancies", "https://www.lu.se/vacancies"}
        canonical = "https://www.lunduniversity.lu.se/vacancies"
        for source in sources:
            if source.get("url", "").rstrip("/").lower() in aliases:
                source["url"] = canonical
                source["organization"] = source.get("organization") or "Lund University"
                source["country"] = source.get("country") or "Sweden"
        unique = {}
        for source in sources:
            url = source.get("url", "")
            if url in unique:
                # Preserve an administrator's disabled choice if either duplicate was disabled.
                unique[url]["enabled"] = unique[url].get("enabled", True) and source.get("enabled", True)
                continue
            unique[url] = source
        sources[:] = unique.values()
        known = {source["url"] for source in sources}
        for source in defaults:
            if source.get("pack_version") == 4 and source["url"] not in known:
                sources.append(source)
                known.add(source["url"])
    if version < 6:
        for source in defaults:
            if source.get("pack_version") in (5, 6) and source["url"] not in known:
                sources.append(source)
                known.add(source["url"])
    if version < 7:
        for source in defaults:
            if source.get("pack_version") == 7 and source["url"] not in known:
                sources.append(source)
                known.add(source["url"])
    settings["sourcePackVersion"] = max(version, 7)
    return sources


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
    update_jobs.DATA_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Prepared", len(payload["jobs"]), "public positions and encrypted Worker data.")


if __name__ == "__main__":
    main()
