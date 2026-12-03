#!/bin/bash
# Puts PiFire's settings and pellet list back from the newest Smoke Book card backup.
# For a new memory card flashed from the card image (see pi/README.md, "If the memory card dies"). Run it on the Pi:
#     git -C ~/smoker-monitor pull && bash ~/smoker-monitor/pi/restore-settings.sh
# It uses the Smoke Book address already saved on the Pi (/etc/smokebook-pifire.env, from install.sh), so it asks nothing.
# The files it replaces are kept beside the new ones as <name>.before-restore.
# Why only these two: the card image already holds PiFire, the drivers, the link and the address. What changes after the
# image is made is PiFire's settings (probes, calibration, PID, names) and its pellet list. cloud/src/pibackup.js keeps them.
set -e
ENV=/etc/smokebook-pifire.env
PIFIRE_DIR=${PIFIRE_DIR:-/usr/local/bin/pifire}
[ "$(id -u)" = 0 ] || exec sudo PIFIRE_DIR="$PIFIRE_DIR" bash "$0" "$@"

ADDRESS=$(sed -n 's/^SMOKEBOOK_ADDRESS=//p' "$ENV" 2>/dev/null | tail -n 1)
if [ -z "$ADDRESS" ]; then echo "No Smoke Book address on this Pi. Run pi/install.sh first, then this again."; exit 1; fi
if [ ! -d "$PIFIRE_DIR" ]; then echo "PiFire is not at $PIFIRE_DIR. Flash the card image (or set up PiFire) first."; exit 1; fi

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
if ! curl -fsS --max-time 60 "$ADDRESS/backup" -o "$TMP/backup.json"; then
  echo "Could not get the backup from Smoke Book. Check the Wi-Fi, and that Smoke Book shows a backup on Smokers > Upkeep."
  exit 1
fi

# Check it before stopping anything.
python3 - "$TMP/backup.json" <<'PY'
import json, sys, datetime
b = json.load(open(sys.argv[1]))
f = b.get("files") or {}
json.loads(f["settings.json"])
if "pelletdb.json" in f:
    json.loads(f["pelletdb.json"])
when = datetime.datetime.fromtimestamp(b["at"] / 1000).strftime("%b %d %Y %I:%M %p")
print("Backup from", when, "| PiFire", (b.get("info") or {}).get("pifire") or "?", "|", ", ".join(sorted(f)))
PY

echo "Stopping PiFire for a moment..."
supervisorctl stop control webapp >/dev/null || true

python3 - "$TMP/backup.json" "$PIFIRE_DIR" <<'PY'
import json, os, shutil, sys
b, d = json.load(open(sys.argv[1])), sys.argv[2]
for name in ("settings.json", "pelletdb.json"):
    text = b["files"].get(name)
    if text is None:
        continue
    dest = os.path.join(d, name)
    st = os.stat(dest) if os.path.exists(dest) else os.stat(d)
    if os.path.exists(dest):
        shutil.copy2(dest, dest + ".before-restore")
    tmp = dest + ".restoring"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.chown(tmp, st.st_uid, st.st_gid)
    os.chmod(tmp, 0o644)
    os.replace(tmp, dest)
    print("Restored", name)
PY

# PiFire keeps a copy of both in Redis. Starting control reads the files again and refreshes it.
supervisorctl start control webapp >/dev/null
sleep 8
if curl -fsS --max-time 5 http://127.0.0.1/api/current >/dev/null; then
  echo "Done. PiFire is running with the restored settings. Smoke Book shows the grill within a minute."
else
  echo "Settings are back, but PiFire is not answering yet. Give it a minute, or: sudo supervisorctl restart control webapp"
fi
