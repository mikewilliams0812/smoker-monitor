#!/usr/bin/env bash
# Smoke Book look for PiFire's grill screen. Run ON the Pi:
#   bash ~/smoker-monitor/pi/screen/install-screen.sh        # install / update and turn on
#   bash ~/smoker-monitor/pi/screen/install-screen.sh off    # back to PiFire's stock look
#   bash ~/smoker-monitor/pi/screen/install-screen.sh status
#
# Why it is built this way (see "Grill screen" in ARCHITECTURE.md):
# - Adds two things to PiFire and edits none of its files: display/smokebook_240x320e.py
#   and static/smokebook/ (fonts + logo). PiFire's updater keeps untracked files.
# - Switches settings.json modules.display between smokebook_240x320e and st7789_240x320e,
#   and gives our module a copy of the stock module's config (rotation, SPI device).
#   PiFire's control.py needs that config entry or it falls back to no screen at all.
# - Only PiFire's "control" program is restarted (a few seconds; the fire is never on while
#   installing, the script refuses if it is). No pip, no compiling: safe for the Zero W watchdog.
set -euo pipefail
PIFIRE=${PIFIRE:-/usr/local/bin/pifire}
HERE="$(cd "$(dirname "$0")" && pwd)"
CMD=${1:-on}
OURS=smokebook_240x320e
STOCK=st7789_240x320e

[ -f "$PIFIRE/control.py" ] || { echo "PiFire not found at $PIFIRE"; exit 1; }
OWNER=$(stat -c %U:%G "$PIFIRE/display")

mode_now() { curl -s -m 3 http://127.0.0.1/api/current 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin).get("status",{}).get("mode",""))' 2>/dev/null || true; }

if [ "$CMD" = status ]; then
  python3 -c "import json;s=json.load(open('$PIFIRE/settings.json'));print('screen module:',s['modules']['display'])"
  exit 0
fi

M=$(mode_now)
case "$M" in Startup|Smoke|Hold|Reignite|Shutdown|Recipe|Prime)
  echo "The grill is running ($M). Try again when it is off."; exit 1;; esac

if [ "$CMD" = on ]; then
  sudo install -o "${OWNER%%:*}" -g "${OWNER##*:}" -m 644 "$HERE/$OURS.py" "$PIFIRE/display/$OURS.py"
  sudo mkdir -p "$PIFIRE/static/smokebook"
  sudo install -o "${OWNER%%:*}" -g "${OWNER##*:}" -m 644 "$HERE"/assets/* "$PIFIRE/static/smokebook/"
  TARGET=$OURS
elif [ "$CMD" = off ]; then
  TARGET=$STOCK
else
  echo "Use: on | off | status"; exit 1
fi

sudo supervisorctl stop control >/dev/null
sudo cp "$PIFIRE/settings.json" "$PIFIRE/settings.json.before-screen"
sudo python3 - "$PIFIRE/settings.json" "$TARGET" "$OURS" "$STOCK" <<'PY'
import json, sys
path, target, ours, stock = sys.argv[1:]
s = json.load(open(path))
cfg = s.setdefault('display', {}).setdefault('config', {})
cfg[ours] = dict(cfg.get(stock, {'rotation': 0, 'spi_device': 0}))   # same rotation / SPI as stock
s['modules']['display'] = target
json.dump(s, open(path, 'w'), indent=2, sort_keys=True)
print('screen module ->', target, '| rotation', cfg[ours].get('rotation'))
PY
sudo chown "$OWNER" "$PIFIRE/settings.json"
sudo supervisorctl start control >/dev/null
echo "Done. The screen shows the new look after its boot splash (about 10 seconds)."
echo "If anything looks wrong: bash $0 off"
