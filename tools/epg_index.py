#!/usr/bin/env python3
"""Generate a small now/next index from a trusted local XMLTV file."""
import argparse
import datetime as dt
import gzip
import json
import os
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

def timestamp(value):
    try:
        return int(dt.datetime.strptime(value.strip(), "%Y%m%d%H%M%S %z").timestamp() * 1000)
    except (ValueError, AttributeError):
        return None

def build(source, now):
    guide = {}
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
                    if len(items) < 100:
                        items.append({"start": start, "stop": stop, "title": title[:250]})
                root.remove(node)
            elif node.tag == "channel":
                root.remove(node)
    for items in guide.values():
        items.sort(key=lambda item: item["start"])
    return guide

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    guide = build(args.source, int(time.time()*1000))
    if not guide:
        raise SystemExit("No current programmes found; previous index retained")
    args.destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, tmp = tempfile.mkstemp(dir=args.destination.parent)
    try:
        with os.fdopen(fd,"w",encoding="utf-8") as stream:
            json.dump(guide, stream, ensure_ascii=False, separators=(",",":"))
        os.replace(tmp,args.destination)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    print("Indexed channels:",len(guide))

if __name__ == "__main__":
    main()
