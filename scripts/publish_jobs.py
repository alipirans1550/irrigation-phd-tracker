"""Publish full listings privately to the Worker and write only the public preview."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request

import update_jobs

ENDPOINT = "https://scan.irrig8.ir/internal/jobs"
AUDIENCE = "https://scan.irrig8.ir/internal"


def request_json(url, *, token, payload=None):
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        body = error.read(8192).decode("utf-8", errors="replace").lower()
        print("Worker HTTP status:", error.code,
              "server:", error.headers.get("server", "unknown"),
              "challenge:", error.headers.get("cf-mitigated", "none"),
              "error1010:", "1010" in body,
              "error1020:", "1020" in body,
              "html:", "<html" in body, flush=True)
        raise


def workflow_token():
    base = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    separator = "&" if "?" in base else "?"
    url = base + separator + urllib.parse.urlencode({"audience": AUDIENCE})
    request = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]
    })
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)["value"]


def public_preview(payload):
    return {**payload, "jobs": payload["jobs"][:2]}


def main():
    token = workflow_token()
    try:
        previous = request_json(ENDPOINT, token=token)
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise
        previous = {"jobs": []}
    sources = json.loads(update_jobs.SOURCES_FILE.read_text(encoding="utf-8"))
    payload = update_jobs.collect(sources, previous.get("jobs", []))
    for source in payload["sources"]:
        print(source["name"], source.get("entries_checked", 0), "entries",
              source.get("items_found", 0), "matches", source.get("error") or source.get("warning", ""))
    if not any(source.get("entries_checked") for source in payload["sources"]):
        raise SystemExit("No readable sources. Previous publication preserved.")
    token = workflow_token()
    request_json(ENDPOINT, token=token, payload=payload)
    update_jobs.DATA_FILE.write_text(json.dumps(public_preview(payload), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Published", len(payload["jobs"]), "positions privately. Public preview contains at most two.")


if __name__ == "__main__":
    main()
