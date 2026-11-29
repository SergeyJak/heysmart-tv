#!/usr/bin/env bash
set -e

tv_pid="$(systemctl show -p MainPID --value heysmart-tv.service)"
gateway_pid="$(systemctl show -p MainPID --value iptv-gateway.service)"
sudo python3 - "$tv_pid" "$gateway_pid" <<'PYTHON'
import fcntl
import http.client
import json
import os
import re
import secrets
import sys
import tempfile
from pathlib import Path

def proc(pid):
    if not pid.isdecimal() or int(pid) <= 0:
        raise SystemExit("Сервис не запущен.")
    return Path("/proc") / pid

def save(path, data, owner):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            os.fchown(file.fileno(), owner.st_uid, owner.st_gid)
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)

app, gateway = map(proc, sys.argv[1:])
env = dict(pair.split(b"=", 1) for pair in (app / "environ").read_bytes().split(b"\0") if b"=" in pair)
profile_file = env.get(b"TV_PROFILES_FILE")
if not profile_file:
    raise SystemExit("В heysmart-tv.service не задан TV_PROFILES_FILE.")
config = Path(os.fsdecode(profile_file))
if not config.is_absolute():
    config = (app / "cwd").resolve() / config
config = config.resolve(strict=True)
# Serialize repeated runs. Other tools that edit profiles are checked before publishing.
lock = os.open(config.with_name(config.name + ".family.lock"),
               os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
fcntl.flock(lock, fcntl.LOCK_EX)
original = config.read_bytes()
owner = config.stat()
profiles = json.loads(original)
if not isinstance(profiles, list):
    raise SystemExit("Неверный формат профилей HeySmart TV.")
main = next((p for p in profiles if str(p.get("name")).casefold() in {"sergey", "сергей"}), None)
if not main:
    raise SystemExit("Профиль Sergey / Сергей не найден.")

argv = [os.fsdecode(x) for x in (gateway / "cmdline").read_bytes().split(b"\0")]
cabinet_dir = ".iptv_profiles"
for index, arg in enumerate(argv):
    if arg == "--profiles-dir":
        cabinet_dir = argv[index + 1]
    elif arg.startswith("--profiles-dir="):
        cabinet_dir = arg.split("=", 1)[1]
cabinet_file = Path(cabinet_dir)
if not cabinet_file.is_absolute():
    cabinet_file = (gateway / "cwd").resolve() / cabinet_file
cabinets = json.loads((cabinet_file / "profiles.json").read_bytes())["profiles"]

cabinet_by_slot = {row["slot"]: row for row in cabinets if row["slot"] in (2, 3)}
if len(cabinet_by_slot) != 2:
    raise SystemExit("В настройках шлюза нужны два отдельных кабинета, №2 и №3.")

family_cabinets = [("Кристина", "kristina"), ("Вадим", "vadim")]
selected = {}
for name, latin in family_cabinets:
    matches = [
        slot for slot, row in cabinet_by_slot.items()
        if set(re.findall(r"[^\W_]+", row["name"].casefold())) & {name.casefold(), latin}
    ]
    if len(matches) == 1:
        selected[name] = matches[0]
if len(set(selected.values())) != len(selected):
    selected.clear()

def ask_cabinet(name, available):
    try:
        with open("/dev/tty", encoding="utf-8") as terminal:
            print(f"Выбери кабинет для профиля «{name}».", file=sys.stderr)
            for slot in sorted(available):
                label = str(cabinet_by_slot[slot]["name"])
                label = "".join(char if char.isprintable() else " " for char in label)
                print(f"  {slot} — {label}", file=sys.stderr)
            print("Номер кабинета (Enter — отмена): ", end="", flush=True, file=sys.stderr)
            answer = terminal.readline().strip()
    except OSError:
        raise SystemExit(f"Не удалось определить кабинет {name}. Запусти команду в интерактивном SSH-терминале.")
    if answer not in {str(slot) for slot in available}:
        raise SystemExit("Выбор отменён. Профили не изменены.")
    return int(answer)

for name, _ in family_cabinets:
    if name not in selected:
        selected[name] = ask_cabinet(name, set(cabinet_by_slot) - set(selected.values()))

plans = [("Родители", Path(main["playlist"]), main.get("epgIndex"))]
downloads = {}
for name, _ in family_cabinets:
    slot = selected[name]
    token = cabinet_by_slot[slot]["token"]
    if not re.fullmatch(r"[A-Za-z0-9_-]{22,128}", token):
        raise SystemExit(f"Неверный ключ кабинета {name}.")
    playlist = config.parent / f"heysmart-cabinet-{slot}.m3u8"
    if playlist in downloads or any(
        Path(profile["playlist"]).resolve() == playlist.resolve()
        and str(profile.get("name")).casefold() != name.casefold()
        for profile in profiles
    ):
        raise SystemExit(f"Плейлист {name} уже назначен другому профилю.")
    connection = http.client.HTTPSConnection("tv.heysmart.lv", timeout=25)
    try:
        connection.request("GET", "/" + token + "/channels.m3u")
        response = connection.getresponse()
        data = response.read(8 * 1024 * 1024 + 1)
        if response.status != 200 or len(data) > 8 * 1024 * 1024:
            raise ValueError()
        lines = data.decode("utf-8-sig").splitlines()
        if not lines or not lines[0].startswith("#EXTM3U") or not any(
            line.startswith(f"https://tv.heysmart.lv/{token}/") for line in lines[1:]
        ):
            raise ValueError()
    except (OSError, http.client.HTTPException, ValueError):
        raise SystemExit(f"Шлюз не отдал подходящий плейлист для {name}.")
    finally:
        connection.close()
    downloads[playlist] = data
    plans.append((name, playlist, None))

used = {p.get("code") for p in profiles}
added = []
for name, playlist, epg in plans:
    existing = [p for p in profiles if str(p.get("name")).casefold() == name.casefold()]
    if existing:
        if len(existing) != 1 or Path(existing[0]["playlist"]).resolve() != playlist.resolve():
            raise SystemExit(f"Профиль {name} уже существует с другим плейлистом.")
        continue
    code = str(100_000_000_000 + secrets.randbelow(900_000_000_000))
    while code in used:
        code = str(100_000_000_000 + secrets.randbelow(900_000_000_000))
    used.add(code)
    profile = {"name": name, "code": code, "playlist": str(playlist)}
    if epg:
        profile["epgIndex"] = epg
    profiles.append(profile)
    added.append(name)

if config.read_bytes() != original:
    raise SystemExit("Файл профилей изменился. Повтори команду.")
for playlist, data in downloads.items():
    save(playlist, data, owner)
if added:
    save(config, (json.dumps(profiles, ensure_ascii=False, indent=2) + "\n").encode(), owner)
os.close(lock)
print("Добавлены:", ", ".join(added) or "все профили уже есть")
PYTHON
