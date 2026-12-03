#!/bin/bash
# Smoke Book PiFire setup, run ON the Pi (Pi Zero 2 W, Raspberry Pi OS Lite 64-bit) over SSH:
#     bash pi-setup.sh
# What it does, in order:
#   1. Turns on SPI (screen) and I2C (ADS1115 + pellet sensor).
#   2. Turns on the hardware watchdog: if the OS freezes, the Pi reboots and the relays drop
#      (wiring review problem 4: supervisor alone only restarts a crashed control.py).
#   3. Installs stock PiFire, pinned to v1.10.10 (the version the Smoke Book link was built against),
#      with no questions: the installer's whiptail prompts get fixed answers (supervisor web UI OFF,
#      continue on aarch64, no auto reboot).
# Safe to run again: skips PiFire if /usr/local/bin/pifire already exists.
set -e
PIFIRE_TAG=v1.10.10
LOG=~/logs/smokebook_setup.log
mkdir -p ~/logs
exec > >(tee -a "$LOG") 2>&1
echo "== Smoke Book PiFire setup $(date)"

echo "== 1. SPI + I2C on"
sudo raspi-config nonint do_spi 0
sudo raspi-config nonint do_i2c 0

echo "== 2. Hardware watchdog on (15 s)"
sudo mkdir -p /etc/systemd/system.conf.d
printf '[Manager]\nRuntimeWatchdogSec=15\nRebootWatchdogSec=2min\n' | sudo tee /etc/systemd/system.conf.d/watchdog.conf >/dev/null

if [ -d /usr/local/bin/pifire ]; then
  echo "== 3. PiFire already installed, skipping"
else
  echo "== 3. Installing PiFire $PIFIRE_TAG (takes a while on a Zero 2 W)"
  STUB=$(mktemp -d)
  cat > "$STUB/whiptail" <<'WT'
#!/bin/bash
# Fixed answers for PiFire's installer prompts.
case "$*" in
  *--radiolist*) echo DISABLE_SVISOR >&2; exit 0 ;;
  *"Installation Completed"*) exit 1 ;;   # do not reboot from inside the installer
  *) exit 0 ;;
esac
WT
  chmod +x "$STUB/whiptail"
  curl -fsSL "https://raw.githubusercontent.com/nebhead/PiFire/$PIFIRE_TAG/auto-install/install.sh" -o "$STUB/install.sh"
  # Pin the clone to the tag instead of main.
  sed -i "s#git clone --depth 1 https://github.com/nebhead/pifire\$#git clone --depth 1 --branch $PIFIRE_TAG https://github.com/nebhead/pifire#" "$STUB/install.sh"
  grep -q -- "--branch $PIFIRE_TAG" "$STUB/install.sh" || { echo "Could not pin the PiFire version. Stopping."; exit 1; }
  PATH="$STUB:$PATH" bash "$STUB/install.sh"
fi

echo "== Check"
cd /usr/local/bin/pifire && echo "PiFire at: $(git describe --tags 2>/dev/null || git rev-parse --short HEAD)"
ls /dev/spidev* /dev/i2c-* 2>/dev/null || echo "(SPI/I2C devices appear after reboot)"
echo "== Done. Reboot next: sudo reboot"
