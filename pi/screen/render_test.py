#!/usr/bin/env python3
'''
Offline test for the Smoke Book grill screen. No Pi, no screen, no knob.

  python3 pi/screen/render_test.py /path/to/PiFire  [out_dir]

Needs a PiFire v1.10.10 folder (for display/base_240x320.py and the icon font)
and Pillow + qrcode. Copies our module and assets into a temp copy of the
display folder, fakes the ST7789 driver, the knob and PiFire's control store,
drives the real PiFire menu logic with knob turns, and saves every frame the
screen would show as PNGs. Fails if a frame errors or falls back to stock.
'''
import os, sys, shutil, tempfile, types, time

here = os.path.dirname(os.path.abspath(__file__))
pifire = os.path.abspath(sys.argv[1])
out = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(tempfile.gettempdir(), 'sb-screen'))
os.makedirs(out, exist_ok=True)

work = tempfile.mkdtemp()
shutil.copytree(os.path.join(pifire, 'display'), os.path.join(work, 'display'))
shutil.copytree(os.path.join(pifire, 'static', 'font'), os.path.join(work, 'static', 'font'))
shutil.copytree(os.path.join(pifire, 'static', 'img', 'display'), os.path.join(work, 'static', 'img', 'display'))
shutil.copytree(os.path.join(here, 'assets'), os.path.join(work, 'static', 'smokebook'))
shutil.copy(os.path.join(here, 'smokebook_240x320e.py'), os.path.join(work, 'display'))
os.chdir(work)
sys.path.insert(0, work)

frames = []
class FakeST7789:
    def __init__(self, **kw): self.width, self.height = kw['width'], kw['height']
    def display(self, img): frames.append(img.copy())
    def set_backlight(self, v): pass
sys.modules['ST7789'] = types.SimpleNamespace(ST7789=FakeST7789)
class FakeEncoder:
    def __init__(self, **kw): pass
    def setup(self, **kw): pass
    def watch(self): pass
sys.modules['pyky040'] = types.SimpleNamespace(pyky040=types.SimpleNamespace(Encoder=FakeEncoder))
control = {'mode': 'Stop', 's_plus': False, 'primary_setpoint': 0, 'recipe': {}}
common = types.ModuleType('common')
common.read_control = lambda: dict(control)
common.write_control = lambda c, origin=None: control.update(c)
sys.modules['common'] = common

import threading
threading.Thread.start = lambda self: None      # no display loop or knob thread in the test

import logging
errors = []
class Catch(logging.Handler):
    def emit(self, rec): errors.append(rec.getMessage())
logging.getLogger('control').addHandler(Catch())

from display.smokebook_240x320e import Display
pins = {'display': {'dc': 24, 'led': 5, 'rst': 25}, 'input': {'up_clk': 16, 'down_dt': 20, 'enter_sw': 21}}
disp = Display(pins, rotation=180, units='F', config={})
assert disp._sb_ok, 'assets failed to load'

def save(name):
    frames[-1].save(os.path.join(out, name + '.png'))

def status(mode='Hold', **kw):
    s = {'mode': mode, 'outpins': {'fan': True, 'auger': True, 'igniter': False}, 'hopper_level_enabled': True,
         'hopper_level': 63, 's_plus': False, 'notify_data': [], 'recipe': False, 'recipe_paused': False,
         'p_mode': 2, 'start_duration': 240, 'prime_duration': 30, 'shutdown_duration': 60,
         'start_time': time.time() - 48, 'lid_open_detected': False, 'lid_open_endtime': 0, 'units': 'F'}
    s.update(kw)
    return s

def data(grill=226, setp=225, food=None, targets=None):
    food = {'Flat': 168, 'Point': 174} if food is None else food
    t = {'Grill': 0}
    t.update(targets if targets is not None else {k: 203 for k in food})
    return {'probe_history': {'primary': {'Grill': grill}, 'food': food}, 'primary_setpoint': setp, 'notify_targets': t}

disp._display_splash(); save('01-boot')
disp.in_data, disp.status_data = data(), status()
disp._display_current(disp.in_data, disp.status_data); save('02-dashboard-hold')
disp._display_current(data(204, 225, {'Brisket': 196}), status(hopper_level=12)); save('03-dashboard-low-pellets')
disp._display_current(data(118, 0, {}), status('Startup', outpins={'fan': True, 'auger': True, 'igniter': True})); save('04-dashboard-startup')
disp._display_current(data(58, 0, {}), status('Stop', outpins={}, hopper_level=80)); save('05-dashboard-off')

# Knob: grill off -> open menu, turn down the list
control['mode'] = 'Stop'
disp.in_data, disp.status_data = data(58, 0, {}), status('Stop')
disp._menu_display('ENTER'); save('06-menu-off')
for _ in range(3): disp._menu_display('UP')
save('07-menu-off-scrolled')
# Power submenu
for _ in range(2): disp._menu_display('UP')
disp._menu_display('ENTER'); save('08-menu-power')
disp.menu['current']['mode'] = 'none'

# Grill on, holding 225: menu, Hold -> set temp, turn up twice, press
control['mode'] = 'Hold'
disp.in_data, disp.status_data = data(), status()
disp._menu_display('ENTER'); save('09-menu-cooking')
disp._menu_display('ENTER'); save('10-set-temp')
disp.input_counter = 1
disp._menu_display('UP'); disp._menu_display('UP'); save('11-set-temp-235')
disp._menu_display('ENTER')
assert control['primary_setpoint'] == 235 and control['mode'] == 'Hold', control

disp._display_network('192.168.4.42'); save('12-wifi')
disp.display_data = 'Shutting Down...'; disp._display_text(); save('13-text')

bad = [e for e in errors if 'Smoke Book screen' in e]
assert not bad, bad
for f in frames:
    assert f.size == (320, 240), f.size
print(f'OK: {len(os.listdir(out))} screens in {out}, menu logic still PiFire\'s (set point 235 written)')
