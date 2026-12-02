#!/bin/bash
# Installs the Smoke Book link on the Pi that runs PiFire. Run it on the Pi:
#     bash install.sh
# It asks for your PiFire address from Smoke Book (Thermometers > Add > PiFire). The address is a password:
# it is typed here, saved where only root can read it, and never shown again.
# Safe to run again: it keeps the saved address unless you type a new one.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ENV=/etc/smokebook-pifire.env

if ! curl -s -o /dev/null --max-time 5 http://127.0.0.1/api/current; then
  echo "PiFire is not answering on this Pi (http://127.0.0.1/api/current). Install and start PiFire first."
  exit 1
fi

if sudo test -f "$ENV"; then
  read -r -s -p "Smoke Book PiFire address (press Enter to keep the saved one): " ADDRESS; echo
else
  read -r -s -p "Paste your Smoke Book PiFire address (it will not show): " ADDRESS; echo
  if [ -z "$ADDRESS" ]; then echo "No address given. Nothing installed."; exit 1; fi
fi
if [ -n "$ADDRESS" ]; then
  case "$ADDRESS" in
    https://*/ingest/*) ;;
    *) echo "That does not look like a Smoke Book address (https://.../ingest/...). Nothing changed."; exit 1 ;;
  esac
  printf 'SMOKEBOOK_ADDRESS=%s\nPIFIRE_URL=http://127.0.0.1\n# yes: Smoke Book and Claude can change the grill. no: read only.\nALLOW_CONTROL=yes\n' "$ADDRESS" | sudo tee "$ENV" > /dev/null
  sudo chmod 600 "$ENV"
fi

sudo mkdir -p /opt/smokebook-pifire
sudo cp "$HERE/smokebook_pifire.py" /opt/smokebook-pifire/
sudo cp "$HERE/smokebook-pifire.service" /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now smokebook-pifire
sudo systemctl restart smokebook-pifire
sleep 4
sudo systemctl --no-pager --lines=8 status smokebook-pifire || true
echo
echo "Done. The grill shows in Smoke Book within a minute."
echo "To watch it:   journalctl -u smokebook-pifire -f"
echo "To turn control off (read only): sudo nano $ENV, set ALLOW_CONTROL=no, then sudo systemctl restart smokebook-pifire"
