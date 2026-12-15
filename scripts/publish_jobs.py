"""Build an encrypted full publication and a public two-position preview."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import update_jobs

ROOT = Path(__file__).resolve().parents[1]


def public_preview(payload):
    return {**payload, "jobs": payload["jobs"][:2]}


def main():
    settings_file = ROOT / "scanner-settings.json"
    if settings_file.exists():
        settings = json.loads(settings_file.read_text(encoding="utf-8"))
        sources = settings["sources"]
        if not settings.get("sourcePackVersion"):
            known = {s["url"] for s in sources}
            defaults = json.loads(update_jobs.SOURCES_FILE.read_text(encoding="utf-8"))
            sources.extend(s for s in defaults if s.get("pack_version") == 1 and s["url"] not in known)
        update_jobs.CUSTOM_KEYWORDS = (settings.get("keywords", []) if settings.get("sourcePackVersion")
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
    update_jobs.DATA_FILE.write_text(json.dumps(public_preview(payload), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Prepared", len(payload["jobs"]), "encrypted positions and at most two public previews.")


if __name__ == "__main__":
    main()
