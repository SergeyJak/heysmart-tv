#!/usr/bin/env python3
"""Generate a small now/next index from a trusted local XMLTV file."""
import argparse
from bisect import insort_right
import datetime as dt
import gzip
import json
import os
import re
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

def timestamp(value):
    match = re.fullmatch(r"(\d{12}(?:\d{2})?)\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?", (value or "").strip())
    if not match:
        return None
    digits, zone = match.groups()
    if len(digits) == 12:
        digits += "00"
    if zone in (None, "UTC", "GMT"):
        zone = "+0000"
    try:
        instant = dt.datetime.strptime(digits + zone, "%Y%m%d%H%M%S%z")
        return int(instant.timestamp() * 1000)
    except (ValueError, OverflowError, OSError):
        return None

def build(source, now):
    guide = {}
    icons = {}
    opener = gzip.open if str(source).endswith(".gz") else open
    with opener(source, "rb") as stream:
        events = ET.iterparse(stream, events=("start", "end"))
        _, root = next(events)
        for event, node in events:
            if event != "end":
                continue
            if node.tag == "programme":
                start, stop = timestamp(node.get("start")), timestamp(node.get("stop"))
                channel, title = node.get("channel"), node.findtext("title")
                if channel and title and start is not None and stop is not None and start < stop and stop > now and start < now + 6 * 3600000:
                    items = guide.setdefault(channel, [])
                    if len(items) < 100 or start < items[-1][0]:
                        # XMLTV may contain several descriptions, including empty or alternate-language ones.
                        descriptions = [(" ".join("".join(desc.itertext()).split()), (desc.get("lang") or "").lower())
                                        for desc in node.findall("desc")]
                        descriptions = [(value, lang) for value, lang in descriptions if value]
                        description = max(descriptions, key=lambda pair: (pair[1] in ("ru", "rus", "ru-ru"), len(pair[0])), default=("", ""))[0][:1000]
                        insort_right(items, (start, stop, title[:250], description))
                        if len(items) > 100:
                            items.pop()
                root.remove(node)
            elif node.tag == "channel":
                icon = node.find("icon")
                if node.get("id") and icon is not None and icon.get("src"):
                    icons[node.get("id")] = icon.get("src")[:2048]
                root.remove(node)
    return {channel: [{"start": start, "stop": stop, "title": title,
                       **({"description": description} if description else {}),
                       **({"icon": icons[channel]} if channel in icons and index == 0 else {})}
                      for index, (start, stop, title, description) in enumerate(items)]
            for channel, items in guide.items()}

def atomic_json(path, value):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.destination.resolve() == args.source.resolve():
        parser.error("Source and destination must be different files")
    guide = build(args.source, int(time.time()*1000))
    if not guide:
        raise SystemExit("No current programmes found; previous index retained")
    args.destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    atomic_json(args.destination, guide)
    print("Indexed channels:",len(guide))

if __name__ == "__main__":
    main()
