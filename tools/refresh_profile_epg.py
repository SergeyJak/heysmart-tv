#!/usr/bin/env python3
"""Build guide indexes using each private playlist's existing gateway XMLTV link."""
import argparse
from http.client import HTTPException
import json
import os
import re
import tempfile
import time
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
from epg_index import atomic_json, build

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def epg_url(playlist, origin):
    with Path(playlist).open(encoding="utf-8-sig") as stream:
        first = stream.readline(65536)
    if not re.match(r"^#EXTM3U(?:\s|$)", first):
        raise ValueError("Missing M3U header")
    for match in re.finditer(r'\s(?:x-tvg-url|url-tvg)\s*=\s*"([^"]+)"', first, re.I):
        for candidate in match.group(1).split(","):
            try:
                u = urlsplit(candidate.strip())
            except ValueError:
                continue
            if u.scheme == "https" and u.netloc.lower() == origin.lower() and u.username is None and u.password is None and not u.fragment:
                if u.path.endswith((".xml", ".xml.gz")):
                    return candidate.strip()
    raise ValueError("No matching gateway XMLTV URL")

def refresh(playlist, destination, origin):
    url = epg_url(playlist, origin)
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
        now = int(time.time()*1000)
        guide = build(Path(filename), now)
        if not guide:
            raise ValueError("No current programmes; previous index retained")
        atomic_json(destination, guide)
        print("Indexed channels:", len(guide))
        current = [p for items in guide.values() for p in items if p["start"] <= now < p["stop"]]
        print("Current programmes with descriptions:", sum(bool(p.get("description")) for p in current), "/", len(current))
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
    protected_paths = {args.profiles.resolve()}
    index_owners = {}
    jobs = []
    success = failed = matched = 0
    for profile in profiles:
        selected = not args.profile or isinstance(profile, dict) and profile.get("name") == args.profile
        try:
            if not isinstance(profile, dict):
                raise ValueError("Invalid profile")
            playlist = Path(profile["playlist"])
            owner = playlist.resolve()
            protected_paths.add(owner)
            if selected:
                matched += 1
            if not profile.get("epgIndex") and not (selected and args.configure):
                continue
            destination = Path(profile.get("epgIndex") or str(playlist) + ".epg.json")
            if not destination.is_absolute():
                raise ValueError("Index must use an absolute path")
            resolved = destination.resolve()
            index_owners.setdefault(resolved, set()).add(owner)
            if selected:
                jobs.append((profile, playlist, destination, resolved))
        except (OSError, ValueError, KeyError, TypeError, RuntimeError) as error:
            if selected:
                failed += 1
                print("Invalid profile:", type(error).__name__)
    changed = False
    for profile, playlist, destination, resolved in jobs:
        try:
            if resolved in protected_paths or len(index_owners[resolved]) > 1:
                raise ValueError("Index conflicts with another profile file")
            refresh(playlist, destination, args.origin)
            success += 1
            if not profile.get("epgIndex"):
                profile["epgIndex"] = str(destination)
                changed = True
        except (OSError, ValueError, RuntimeError, EOFError,
                ET.ParseError, HTTPException, zlib.error) as error:
            failed += 1
            print("Guide refresh failed:", type(error).__name__, "(previous index retained)")
    if changed:
        if args.profiles.read_bytes() != original:
            raise SystemExit("Profiles changed concurrently; rerun configuration")
        atomic_json(args.profiles,profiles)
    print("Profiles updated:",success,"failed:",failed)
    if failed or (args.profile and not matched):
        raise SystemExit(1)

if __name__ == "__main__":
    main()
