#!/bin/bash
# Smoke Book: install the Waveshare screen fix on the PiFire Pi. Run from the Mac:
#   bash install-display-fix.sh [user@host]   (default pi@pifire.local)
# What it does (see pifire-display-fix.py for the why):
#   1. puts PiFire's own display driver back to stock (an earlier hand patch lived there)
#   2. installs /usr/local/sbin/pifire-display-fix, which patches the st7789 library in the venv
#   3. systemd: run it at boot (before PiFire starts) and whenever the library file changes
set -e
PI=${1:-pi@pifire.local}
cd "$(dirname "$0")"
scp -q pifire-display-fix.py "$PI":/tmp/pifire-display-fix.py
ssh "$PI" 'set -e
cd /usr/local/bin/pifire
if [ -f display/st7789_240x320e.py.orig ]; then mv display/st7789_240x320e.py.orig display/st7789_240x320e.py; fi
sudo install -m 755 /tmp/pifire-display-fix.py /usr/local/sbin/pifire-display-fix
sudo tee /etc/systemd/system/pifire-display-fix.service >/dev/null <<EOF
[Unit]
Description=Smoke Book: PiFire Waveshare screen reset fix (st7789 library)
Before=supervisor.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/pifire-display-fix
[Install]
WantedBy=multi-user.target
EOF
LIB=$(ls /usr/local/bin/pifire/lib/python3*/site-packages/st7789/__init__.py | head -1)
sudo tee /etc/systemd/system/pifire-display-fix.path >/dev/null <<EOF
[Unit]
Description=Smoke Book: re-run screen fix if the st7789 library is reinstalled
[Path]
PathChanged=$LIB
[Install]
WantedBy=multi-user.target
EOF
# No "systemctl daemon-reload/enable/start" here on purpose: on a Pi Zero they take ~17 s, and if the
# systemd watchdog is short (RuntimeWatchdogSec=15) the Pi hard-reboots mid-install and leaves
# zero-byte files. Enable by symlink instead; systemd picks the units up at the next boot.
sudo ln -sf /etc/systemd/system/pifire-display-fix.service /etc/systemd/system/multi-user.target.wants/pifire-display-fix.service
sudo ln -sf /etc/systemd/system/pifire-display-fix.path /etc/systemd/system/multi-user.target.wants/pifire-display-fix.path
sync
sudo /usr/local/sbin/pifire-display-fix   # patches the library now and restarts PiFire control if it changed anything
sync
grep -c "Smoke Book fix" "$LIB" display/st7789_240x320e.py || true
'
