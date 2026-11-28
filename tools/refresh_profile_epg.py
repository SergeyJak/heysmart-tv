#!/usr/bin/env python3
"""Build guide indexes using each private playlist's existing gateway XMLTV link."""
import argparse
import json
import os
import re
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
from epg_index import build

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def atomic_json(path, value):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def epg_url(playlist, origin):
    first = Path(playlist).open(encoding="utf-8-sig").readline(65536)
    for match in re.finditer(r'(?:x-tvg-url|url-tvg)\s*=\s*"([^"]+)"', first, re.I):
        for candidate in match.group(1).split(","):
            u = urlsplit(candidate.strip())
            if u.scheme == "https" and u.netloc == origin and not u.username and not u.password and not u.fragment:
                if u.path.endswith((".xml", ".xml.gz")):
                    return candidate.strip()
    raise ValueError("No matching gateway XMLTV URL")

def refresh(profile, origin, config, configure):
    url = epg_url(profile["playlist"], origin)
    playlist = Path(profile["playlist"])
    destination = Path(profile.get("epgIndex") or str(playlist) + ".epg.json")
    if not profile.get("epgIndex") and not configure:
        return False
    if not destination.is_absolute():
        raise ValueError("Index must use an absolute path")
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, filename = tempfile.mkstemp(dir=destination.parent, suffix=".xml.gz" if urlsplit(url).path.endswith(".gz") else ".xml")
    try:
        opener = build_opener(NoRedirect())
        with os.fdopen(fd, "wb") as output, opener.open(Request(url, headers={"Accept-Encoding":"identity"}), timeout=30) as response:
            total = 0
            while True:
                chunk = response.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > 128 * 1024 * 1024:
                    raise ValueError("XMLTV exceeds limit")
                output.write(chunk)
        guide = build(Path(filename), int(time.time()*1000))
        if not guide:
            raise ValueError("No current programmes; previous index retained")
        atomic_json(destination, guide)
        profile["epgIndex"] = str(destination)
        print("Indexed channels:", len(guide))
        return True
    finally:
        if os.path.exists(filename):
            os.unlink(filename)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profiles", type=Path)
    parser.add_argument("--origin", default="tv.heysmart.lv", help="Exact trusted gateway host")
    parser.add_argument("--profile")
    parser.add_argument("--configure", action="store_true")
    args = parser.parse_args()
    original = args.profiles.read_bytes()
    profiles = json.loads(original)
    if not isinstance(profiles, list):
        raise SystemExit("Invalid profile configuration")
    success = failed = 0
    for profile in profiles:
        if args.profile and profile.get("name") != args.profile:
            continue
        try:
            success += bool(refresh(profile,args.origin,args.profiles,args.configure))
        except (OSError, ValueError, KeyError, TypeError, RuntimeError) as error:
            failed += 1
            print("Guide refresh failed:", type(error).__name__, "(previous index retained)")
    if args.configure and success:
        if args.profiles.read_bytes() != original:
            raise SystemExit("Profiles changed concurrently; rerun configuration")
        atomic_json(args.profiles,profiles)
    print("Profiles updated:",success,"failed:",failed)
    if failed or not success:
        raise SystemExit(1)

if __name__ == "__main__":
    main()
