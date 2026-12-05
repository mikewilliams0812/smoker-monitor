#!/usr/bin/env python3
# Smoke Book: keep PiFire's Waveshare 2" ST7789 screen working across reboots and PiFire updates.
#
# WHY: the Pimoroni `st7789` 1.0.1 library claims the RST pin as an output held LOW and never
# pulses it (Pimoroni's own boards don't wire RST). On a Waveshare panel RST is wired, so the
# screen sits in reset forever: backlight on, nothing drawn, no errors in any log.
# (`pinctrl get 25` shows "lo" while PiFire is running = this bug.)
#
# FIX: patch the library (in PiFire's venv, NOT PiFire's own git-tracked files) so the
# constructor does a hardware reset before init. PiFire's code stays stock, so its updater
# never hits a modified file. This script is idempotent; it runs at boot and whenever the
# library file changes (systemd: pifire-display-fix.service / pifire-display-fix.path).
#
# Install on the Pi:  sudo install -m 755 pifire-display-fix.py /usr/local/sbin/pifire-display-fix
# Rotation (panel is mounted upside down) lives in PiFire's settings.json, which PiFire keeps
# across updates: display.config.st7789_240x320e.rotation = 180. Not enforced here.
import glob, subprocess, sys

MARK = 'Smoke Book fix'
OLD = ('            self._rst = gpiodevice.get_pin(rst, "st7789-rst", OUTL)\n'
       '\n'
       '        self._init()\n')
NEW = ('            self._rst = gpiodevice.get_pin(rst, "st7789-rst", OUTL)\n'
       '\n'
       '        # Smoke Book fix: RST was claimed LOW above and never released, which holds a\n'
       '        # panel with RST wired (Waveshare) in reset forever. Pulse it, then init.\n'
       '        self.reset()\n'
       '        self._init()\n')

paths = glob.glob('/usr/local/bin/pifire/lib/python3*/site-packages/st7789/__init__.py')
if not paths:
    sys.exit('pifire-display-fix: st7789 library not found in PiFire venv')
changed = False
for path in paths:
    src = open(path).read()
    if MARK in src:
        continue
    if src.count(OLD) != 1:
        sys.exit(f'pifire-display-fix: {path} layout changed (new library version?). '
                 'Check whether it now resets RST itself; see Smoke Book handbook.')
    open(path, 'w').write(src.replace(OLD, NEW))
    changed = True
    print('patched', path)

if changed and '--no-restart' not in sys.argv:
    # supervisor may not be up yet at boot; that is fine, it will start control with the fix in place
    subprocess.run(['supervisorctl', 'restart', 'control'], check=False,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
print('pifire-display-fix: ok' + (' (patched)' if changed else ' (already in place)'))
