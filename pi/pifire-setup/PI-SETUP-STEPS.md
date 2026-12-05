# PiFire Pi software setup (tested 2026-12-02 on Mike's Pi Zero 2 W)

1. **Flash** with Raspberry Pi Imager 2.0.12 on the Mac: Pi OS (other) > Raspberry Pi OS Lite (64-bit) (Debian 13 Trixie). Customisation: hostname `pifire`, user `pi`, Wi-Fi, time zone America/Chicago, SSH **public key only** (`~/.ssh/id_ed25519.pub`), Pi Connect off. Use a good card (the first write failed verify; the rewrite passed).
2. **Passwordless sudo, once** (Imager 2.0 doesn't set it). Asks for the Pi password once:
   `ssh -t pi@pifire.local 'echo "pi ALL=(ALL) NOPASSWD: ALL" | sudo tee /etc/sudoers.d/010_pi-nopasswd && sudo chmod 440 /etc/sudoers.d/010_pi-nopasswd'`
3. **Base install:** `pi-setup.sh` turns on SPI and I2C, sets a 15 s systemd hardware watchdog, and installs PiFire pinned to **v1.10.10** with no prompts (about 9 min).
4. **Don't run PiFire's wizard install on Trixie.** It pip-builds `numpy==1.26.4` (pinned by the st7789 module), which freezes the 415 MB Pi; the watchdog reboots it. What worked instead:
   - `configure-pifire.sh wizard` saves the settings only.
   - Install drivers by hand in PiFire's venv, wheels only, keeping numpy 2.5.5: `pip install --no-deps st7789==1.0.1 pyky040==0.1.4 ADS1115==0.2.1`, then smbus2, gpiod, gpiodevice, `adafruit-circuitpython-ads1x15==2.4.3`, adafruit-blinka.
   - From apt: python3-spidev, python3-lgpio, python3-rpi-lgpio, i2c-tools. The venv uses system site-packages.
   - Run the wizard's last steps by hand from /usr/local/bin/pifire with `.venv/bin/python`: `board-config.py -ow -s -i`, `board-config.py -s`, `wizard/raspi5.sh`. Set `first_time_setup` False, reboot, then run `configure-pifire.sh probes`.
5. **Settings on the Pi now:** pcb_3.01a, Active LOW, PiFire only, display `st7789_240x320e` (2" + knob), distance none, ADS1115 at 0x48 (`ads1115_adafruit`), ADC0 Grill rd 1000 PT-1000-Ideal, ADC1/ADC2 P1/P2 rd 10000 ThermoWorks Pro, ADC3 off, voltage_ref 3.30 (replace with the measured 3.3 V rail), reignite retries 1. control + webapp RUNNING in Stop.
6. **After wiring:** `i2cdetect -y 1` should show 0x48. Then `sudo supervisorctl restart control`, because PiFire turns all probes off if the ADS1115 is missing at startup.
7. **Smoke Book link:** `pi/install.sh` from PR 40, once that PR is merged and deployed.

## Replacement board, 2026-12-04

The Pi Zero 2 W died during the bench build (cause not proven; most likely header soldering). The grill now runs on a **Pi Zero W v1.1** with a factory header, on Raspberry Pi OS Lite **32-bit** (Trixie). Steps 1 to 6 above still describe the method; flash the 32-bit image for this board.

Lesson, now a rule: boot a new board bare first. Then add one group of wires at a time (screen, knob, temperature board, box link), and check the pins before each power-on.

## Screen stays blank (Waveshare 2 inch ST7789, display `st7789_240x320e`)

- **Symptom:** backlight on, panel blank, nothing in the logs. `pinctrl get 25` shows `lo`.
- **Why:** Pimoroni `st7789` 1.0.1 claims RST as an output held LOW and never pulses it. A panel with RST wired (pin 22, GPIO25) stays in reset.
- **Fix: patch the library, not PiFire.** PiFire's own files stay stock. `/usr/local/sbin/pifire-display-fix` adds `self.reset()` before `self._init()` in the library's `__init__`, in PiFire's venv.
- **It re-applies itself.** `pifire-display-fix.service` runs it at boot (`Before=supervisor.service`), and `pifire-display-fix.path` runs it when the library file changes. So a PiFire update or a pip reinstall does not bring the blank screen back. Checked on a cold boot.
- **Source:** `pifire-display-fix.py` and `install-display-fix.sh`, in this folder. Run `bash install-display-fix.sh` from the computer. It enables the units by symlink and never calls `systemctl`, because of the watchdog trap below.
- **Rotation:** the panel is mounted upside down in the case, so `settings.json` > `display.config.st7789_240x320e.rotation` is 180.
- **Not a fault:** in Stop mode PiFire shows the splash for 3 s, then turns the screen off by design. Monitor mode keeps it lit.

## Watchdog trap on the Pi Zero W

`RuntimeWatchdogSec=15` (in `/etc/systemd/system.conf.d/watchdog.conf`) hard-reboots the Zero W during `systemctl daemon-reload` or `systemctl enable`, which take about 17 s on this board. Raise it to 1 min before installing or changing any systemd unit.

## Checked on the bench, 2026-12-04

- Knob: CLK GPIO16, DT GPIO20, SW GPIO21.
- ADS1115 answers at 0x48. A1 and A2 read 3.288 V with the jacks empty. A0 floats until the grill sensor is wired.
- Set the ADS `voltage_ref` to 3.29 (measured), not 3.30.

## Wiring facts the settings depend on

- Probe jacks: top jack is ADC1 (A1, P1), bottom jack is ADC2 (A2, P2).
- The 1k and both 10k divider resistors, the ADS1115 VDD and the knob + all share one soldered splice fed from Pi pin 17 (3.3 V).
