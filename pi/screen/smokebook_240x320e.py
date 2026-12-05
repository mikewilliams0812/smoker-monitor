#!/usr/bin/env python3
'''
Smoke Book look for PiFire's on-grill screen (2" ST7789, 320x240, KY-040 knob).

WHY THIS FILE EXISTS
  The owner wants the grill's own screen to look like the Smoke Book site
  (colors, fonts, logo, tiles). PiFire hard-codes its colors, font and layout
  in display/base_240x320.py, so a theme setting can't do it.

HOW IT STAYS SAFE
  - It is an ADD-ON file. PiFire's own files are not edited. It subclasses
    PiFire's st7789_240x320e Display, so the screen driver, the knob code and
    any fix made to them on the Pi are used as they are.
  - It only changes DRAWING. What each knob menu item does (start, hold, smoke,
    shut down, prime, power) is still PiFire's own code: _menu_display() runs
    PiFire's logic with its drawing switched off, then draws our screen from
    the same menu state.
  - Every draw is wrapped: if ours fails (a PiFire update renamed something,
    a font is missing), it logs once and falls back to PiFire's stock drawing.
    The screen never goes blank because of this file.
  - PiFire's updater runs `git reset --hard`, which keeps untracked files, so
    this file and static/smokebook/ survive updates. Turn it off by setting
    modules.display back to st7789_240x320e (pi/screen/install-screen.sh off).

SPEED (Pi Zero W, armv6)
  PiFire redraws the dashboard every 0.1 s. Stock reloads fonts on every
  frame. Here fonts and the logo are loaded once, so a frame is cheaper.

Owner's choices (2026-12-04): list-style knob menus; set-temp screen has
NO quick-pick temperature buttons.
'''
import os
import time
import socket
import logging
from PIL import Image, ImageDraw, ImageFont

from display.st7789_240x320e import Display as StockDisplay

log = logging.getLogger('control')

ASSETS = 'static/smokebook'          # relative to the PiFire folder (PiFire runs from there)
FA_FONT = 'static/font/FA-Free-Solid.otf'

# Smoke Book site colors (cloud/src: --bg, --panel, --line, --text, ...). Keep in step with the site.
C = dict(bg='#1B1E16', panel='#23281C', line='#394030', text='#ECE6D6', muted='#A39E86',
         ember='#C9672F', brass='#C9A13B', olive='#8E9A5A', maroon='#8E2A24', cream='#FFE8BA',
         bad='#E08A7E', ink='#1B1E16')

# Friendlier menu names than PiFire's. Unknown keys fall back to PiFire's displaytext.
LABELS = {
    'Startup': 'Start up', 'Prime': 'Prime auger', 'Monitor': 'Monitor only', 'Stop': 'Stop',
    'Network': 'Wi-Fi QR code', 'Power': 'Power', 'Hold': 'Hold temp', 'Shutdown': 'Shut down',
    'Smoke': 'Smoke', 'SmokePlus': 'Smoke+', 'NextStep': 'Next recipe step',
    'Power_Off': 'Shut down Pi', 'Power_Restart': 'Restart Pi', 'Menu_Back': 'Back',
    'Prime_10': 'Prime 10 g', 'Prime_25': 'Prime 25 g', 'Prime_50': 'Prime 50 g',
    'Prime_10_Start': 'Prime 10 g + start', 'Prime_25_Start': 'Prime 25 g + start',
    'Prime_50_Start': 'Prime 50 g + start',
}
# Items drawn in red because they stop a fire or the Pi.
DANGER = {'Power_Off'}
DANGER_WHEN_COOKING = {'Stop'}
TITLES = {'inactive': 'MENU', 'active': 'MENU', 'active_recipe': 'MENU', 'power_menu': 'POWER',
          'prime_selection': 'PRIME'}
MODE_WORDS = {'Stop': 'OFF', 'Error': 'ERROR', 'Monitor': 'MONITOR', 'Prime': 'PRIME', 'Startup': 'STARTING',
              'Reignite': 'RELIGHT', 'Smoke': 'SMOKE', 'Hold': 'HOLD', 'Shutdown': 'SHUT DOWN', 'Recipe': 'RECIPE'}


class Display(StockDisplay):

    # ------------------------------------------------------------------ setup
    def _init_assets(self):
        super()._init_assets()          # stock background + splash stay loaded as the fallback
        self._sb_ok = True
        self._sb_quiet = False           # True while PiFire's own menu drawing runs (we hide it)
        self._sb_failed = set()
        try:
            self._sb_fonts = {}
            logo = Image.open(os.path.join(ASSETS, 'logo.png')).convert('RGBA')
            self._sb_logo_small = logo.resize((40, round(40 * logo.height / logo.width)), Image.LANCZOS)
            self._sb_logo_big = logo.resize((200, round(200 * logo.height / logo.width)), Image.LANCZOS)
            self._sb_logo_mid = logo.resize((110, round(110 * logo.height / logo.width)), Image.LANCZOS)
            self._sb_font('BB', 12)      # fail now, not mid-cook, if fonts are missing
        except Exception:
            log.exception('Smoke Book screen: assets missing, using stock PiFire look')
            self._sb_ok = False

    def _sb_font(self, key, size):
        k = (key, size)
        if k not in self._sb_fonts:
            name = {'B': 'Barlow-Regular', 'BM': 'Barlow-Medium', 'BS': 'Barlow-SemiBold', 'BB': 'Barlow-Bold',
                    'H': 'LeagueSpartan-ExtraBold', 'HB': 'LeagueSpartan-Bold'}.get(key)
            path = FA_FONT if key == 'FA' else os.path.join(ASSETS, name + '.ttf')
            self._sb_fonts[k] = ImageFont.truetype(path, size)
        return self._sb_fonts[k]

    def _sb_guard(self, name, ours, stock, *args):
        '''Run our drawing; on any error log once and use PiFire's stock drawing.'''
        if self._sb_ok and name not in self._sb_failed:
            try:
                return ours(*args)
            except Exception:
                self._sb_failed.add(name)
                log.exception(f'Smoke Book screen: {name} failed, using stock PiFire drawing for it')
        return stock(*args)

    def _sb_show(self, img):
        StockDisplay._display_canvas(self, img)

    # Hide PiFire's own menu frames while its menu logic runs (see _menu_display).
    def _display_canvas(self, canvas):
        if self._sb_quiet:
            return
        super()._display_canvas(canvas)

    # While hidden, PiFire's menu drawing gets a 1x1 blank instead of rendering text,
    # so it costs almost nothing on the Zero W and can't fail on a missing stock font.
    def _draw_text(self, *args, **kwargs):
        if self._sb_quiet:
            return Image.new('RGBA', (1, 1))
        return super()._draw_text(*args, **kwargs)

    # --------------------------------------------------------------- helpers
    def _sb_canvas(self):
        img = Image.new('RGB', (self.WIDTH, self.HEIGHT), C['bg'])
        return img, ImageDraw.Draw(img)

    def _sb_tile(self, d, box, fill=None, outline=None, r=12):
        d.rounded_rectangle(box, radius=r, fill=fill or C['panel'], outline=outline or C['line'], width=1)

    def _sb_spaced(self, d, xy, txt, font, fill, sp=1.5):
        x, y = xy
        for ch in txt:
            d.text((x, y), ch, font=font, fill=fill)
            x += d.textlength(ch, font=font) + sp

    def _sb_deg(self, d, xy, num, font, fill, anchor='l'):
        '''Number with a small raised degree ring, like the site.'''
        x, y = xy
        s = str(num)
        tw = d.textlength(s, font=font)
        if anchor == 'm':
            x -= tw / 2 + 3
        elif anchor == 'r':
            x -= tw + 7
        d.text((x, y), s, font=font, fill=fill, anchor='ls')
        top = font.getbbox(s, anchor='ls')[1]
        r = max(2, font.size // 14)
        cx, cy = x + tw + r + 2, y + top + r + 1
        d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=fill, width=max(1, font.size // 22))

    def _sb_ring(self, d, cx, cy, r, pct, color, w=8):
        box = (cx - r, cy - r, cx + r, cy + r)
        d.arc(box, 0, 360, fill=C['line'], width=w)
        pct = max(0.0, min(1.0, pct))
        if pct <= 0:
            return
        d.arc(box, -90, -90 + 360 * pct, fill=color, width=w)
        import math
        for a in (-90, -90 + 360 * pct):     # round ends
            x = cx + (r - w / 2) * math.cos(math.radians(a))
            y = cy + (r - w / 2) * math.sin(math.radians(a))
            d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=color)

    def _sb_header(self, img, d, title, color, sub=None):
        img.paste(self._sb_logo_small, (6, 3), self._sb_logo_small)
        self._sb_spaced(d, (52, 8), title, self._sb_font('H', 17), color, sp=1.2)
        if sub:
            d.text((self.WIDTH - 8, 20), sub, font=self._sb_font('B', 13), fill=C['muted'], anchor='rs')

    def _sb_icon(self, d, xy, ch, size, fill):
        # PiFire's prime menu uses '10', '25', '50' as "icons": draw those as text.
        font = self._sb_font('FA', size) if ch and ord(ch[0]) >= 0xE000 else self._sb_font('BB', size)
        d.text(xy, ch, font=font, fill=fill, anchor='mm')

    # ---------------------------------------------------------------- splash
    def _display_splash(self):
        self._sb_guard('splash', self._sb_splash, super()._display_splash)

    def _sb_splash(self):
        img, d = self._sb_canvas()
        lg = self._sb_logo_big
        img.paste(lg, ((self.WIDTH - lg.width) // 2, 34), lg)
        d.text((self.WIDTH // 2, self.HEIGHT - 26), 'Starting up…', font=self._sb_font('BM', 15),
               fill=C['muted'], anchor='mm')
        self._sb_show(img)

    # ------------------------------------------------------------------ text
    def _display_text(self):
        self._sb_guard('text', self._sb_text, super()._display_text)

    def _sb_text(self):
        img, d = self._sb_canvas()
        lg = self._sb_logo_mid
        img.paste(lg, ((self.WIDTH - lg.width) // 2, 36), lg)
        d.text((self.WIDTH // 2, self.HEIGHT // 2 + 50), str(self.display_data), font=self._sb_font('BS', 26),
               fill=C['cream'], anchor='mm')
        self._sb_show(img)

    # --------------------------------------------------------------- network
    def _display_network(self, network_ip):
        self._sb_guard('network', self._sb_network, super()._display_network, network_ip)

    def _sb_network(self, network_ip):
        import qrcode
        img, d = self._sb_canvas()
        self._sb_header(img, d, 'WI-FI', C['cream'])
        self._sb_tile(d, (14, 40, 154, 180), fill=C['cream'], outline=C['cream'], r=10)
        qr = qrcode.QRCode(border=1, box_size=1)
        qr.add_data('http://' + network_ip)
        qr.make(fit=True)
        q = qr.make_image(fill_color=C['ink'], back_color=C['cream']).convert('RGB').resize((128, 128), Image.NEAREST)
        img.paste(q, (20, 46))
        d.text((166, 60), 'Scan to open', font=self._sb_font('B', 14), fill=C['muted'])
        d.text((166, 78), 'PiFire', font=self._sb_font('BB', 22), fill=C['text'])
        d.text((166, 116), socket.gethostname() + '.local', font=self._sb_font('BM', 15), fill=C['text'])
        d.text((166, 136), network_ip, font=self._sb_font('B', 14), fill=C['muted'])
        d.text((self.WIDTH // 2, self.HEIGHT - 22), 'Turn the knob to go back', font=self._sb_font('BM', 13),
               fill=C['muted'], anchor='mm')
        self._sb_show(img)

    # ------------------------------------------------------------- dashboard
    def _display_current(self, in_data, status_data):
        self._sb_guard('dashboard', self._sb_dashboard, super()._display_current, in_data, status_data)

    def _sb_status_line(self, mode, grill, setp, sd):
        '''Words under GRILL and their color.'''
        now = time.time()
        if mode in ('Startup', 'Reignite', 'Shutdown', 'Prime'):
            dur = {'Startup': 'start_duration', 'Reignite': 'start_duration',
                   'Prime': 'prime_duration', 'Shutdown': 'shutdown_duration'}[mode]
            left = max(0, int(sd.get(dur, 0) - (now - sd.get('start_time', now))))
            word = {'Startup': 'Lighting', 'Reignite': 'Relighting', 'Prime': 'Priming',
                    'Shutdown': 'Shutting down'}[mode]
            return f'{word} · {left // 60}:{left % 60:02d}', C['brass']
        if mode == 'Hold' and sd.get('lid_open_detected'):
            left = max(0, int(sd.get('lid_open_endtime', now) - now))
            return f'Lid open · {left}s', C['brass']
        if mode == 'Hold' and setp:
            diff = grill - setp
            if diff < -15:
                return 'Too cool', C['bad']
            if diff > 25:
                return 'Running hot', C['brass']
            return 'On target', C['olive']
        if mode == 'Smoke':
            return 'Smoke mode' + (' · Smoke+' if sd.get('s_plus') else ''), C['olive']
        if mode == 'Monitor':
            return 'Watching only', C['muted']
        if mode == 'Error':
            return 'Error · check grill', C['bad']
        return 'Grill is off', C['muted']

    def _sb_dashboard(self, in_data, sd):
        W, H = self.WIDTH, self.HEIGHT
        img, d = self._sb_canvas()
        mode = sd.get('mode', 'Stop')
        units = self.units
        cooking = mode not in ('Stop', 'Error', 'Monitor')

        # Header: logo, mode, output dots (igniter / auger / fan), pellets
        mode_color = {'Hold': C['olive'], 'Smoke': C['olive'], 'Startup': C['brass'], 'Reignite': C['brass'],
                      'Shutdown': C['brass'], 'Error': C['bad']}.get(mode, C['muted'])
        self._sb_header(img, d, MODE_WORDS.get(mode, mode.upper()), mode_color)
        x = W - 8
        if sd.get('hopper_level_enabled'):
            lvl = int(sd.get('hopper_level', 0))
            txt = f'{lvl}%'
            d.text((x, 20), txt, font=self._sb_font('BB', 17), fill=C['text'] if lvl > 15 else C['bad'], anchor='rs')
            x -= d.textlength(txt, font=self._sb_font('BB', 17)) + 4
            self._sb_icon(d, (x - 7, 14), '', 12, C['muted'])
            x -= 22
        outs = sd.get('outpins', {})
        for ch, key in (('', 'fan'), ('', 'auger'), ('', 'igniter')):
            self._sb_icon(d, (x - 8, 14), ch, 13, C['ember'] if outs.get(key) else C['line'])
            x -= 22

        # Banner: things worth a glance from across the yard
        y0 = 34
        banner = None
        notify = [n for n in sd.get('notify_data', []) if n.get('req') and n.get('type') != 'hopper']
        if sd.get('recipe_paused'):
            banner = ('Recipe paused · press for next step', C['brass'])
        elif sd.get('hopper_level_enabled') and int(sd.get('hopper_level', 100)) <= 15 and cooking:
            banner = ('Pellets low', C['maroon'])
        elif notify:
            banner = (f'{len(notify)} alert' + ('s' if len(notify) > 1 else '') + ' set', C['panel'])
        if banner:
            self._sb_tile(d, (6, y0, W - 6, y0 + 24), fill=banner[1], outline=banner[1], r=10)
            d.text((16, y0 + 12), banner[0], font=self._sb_font('BS', 14), fill=C['text'], anchor='lm')
            y0 += 28

        # Grill tile
        prim = in_data['probe_history']['primary']
        glabel = list(prim.keys())[0]
        grill = prim[glabel] or 0
        setp = in_data.get('primary_setpoint', 0) if mode == 'Hold' else 0
        gh = 104 if banner else 128
        self._sb_tile(d, (6, y0, W - 6, y0 + gh))
        self._sb_spaced(d, (18, y0 + 12), 'GRILL', self._sb_font('HB', 12), C['cream'], sp=1.8)
        words, wcolor = self._sb_status_line(mode, grill, setp, sd)
        d.text((18, y0 + 28), words, font=self._sb_font('B', 15), fill=wcolor)
        if setp:
            d.text((18, y0 + gh - 56), 'Set to', font=self._sb_font('B', 13), fill=C['muted'])
            self._sb_deg(d, (18, y0 + gh - 12), int(setp), self._sb_font('BB', 30), C['text'])
        r = (gh - 20) // 2
        cx, cy = W - 20 - r, y0 + gh // 2
        top = 500 if units == 'F' else 260
        self._sb_ring(d, cx, cy, r, grill / top, C['cream'], w=7 if banner else 8)
        self._sb_deg(d, (cx, cy + (12 if banner else 15)), int(round(grill)),
                     self._sb_font('BB', 36 if banner else 44), C['text'], anchor='m')

        # Probe tiles (up to two)
        food = in_data['probe_history'].get('food', {})
        targets = in_data.get('notify_targets', {})
        labels = list(food.keys())[:2]
        py = y0 + gh + 6
        ph = H - 6 - py
        pw = (W - 18) // 2
        for i in range(2):
            x = 6 + i * (pw + 6)
            self._sb_tile(d, (x, py, x + pw, py + ph))
            lab = labels[i] if i < len(labels) else None
            name = (lab or '—').upper()[:12]
            self._sb_spaced(d, (x + 12, py + 8), f'P{i + 1} · {name}', self._sb_font('HB', 11), C['cream'])
            t = food.get(lab) if lab else None
            if not t or t <= 0:
                d.text((x + 12, py + ph - 9), '—', font=self._sb_font('BB', 28), fill=C['muted'], anchor='ls')
                d.text((x + pw - 12, py + ph - 11), 'No probe', font=self._sb_font('B', 12),
                       fill=C['muted'], anchor='rs')
                continue
            self._sb_deg(d, (x + 12, py + ph - 9), int(round(t)), self._sb_font('BB', 28), C['text'])
            tgt = targets.get(lab, 0) or 0
            if tgt > 0:
                d.text((x + pw - 12, py + ph - 9), f'to {int(tgt)}°', font=self._sb_font('BS', 15),
                       fill=C['muted'], anchor='rs')
                bx0, bx1, by = x + 12, x + pw - 12, py + 25
                d.rounded_rectangle((bx0, by, bx1, by + 3), radius=2, fill=C['line'])
                p = max(0.0, min(1.0, (t - 40) / max(1, tgt - 40)))
                d.rounded_rectangle((bx0, by, bx0 + (bx1 - bx0) * p, by + 3), radius=2,
                                    fill=C['ember'] if t >= tgt - 8 else C['cream'])
        self._sb_show(img)

    # ----------------------------------------------------------------- menus
    def _menu_display(self, action):
        '''PiFire's menu logic runs unchanged with its drawing hidden; then we draw.'''
        if not self._sb_ok or 'menu' in self._sb_failed:
            return super()._menu_display(action)
        self._sb_quiet = True
        try:
            super()._menu_display(action)
        finally:
            self._sb_quiet = False
        if self.menu['current']['mode'] == 'none' or self.display_command in ('network', 'text'):
            return                       # menu closed, or PiFire asked for another screen
        try:
            self._sb_menu()
        except Exception:
            self._sb_failed.add('menu')
            log.exception('Smoke Book screen: menu failed, using stock PiFire menus')

    def _sb_menu(self):
        cur = self.menu['current']
        if cur['mode'] == 'grill_hold_value':
            return self._sb_settemp(cur['option'])
        items = list(self.menu[cur['mode']].items())
        sel = cur['option']
        W, H = self.WIDTH, self.HEIGHT
        img, d = self._sb_canvas()
        cooking = cur['mode'] in ('active', 'active_recipe')
        sub = None
        if cur['mode'] == 'inactive':
            sub = 'Grill off'
        elif cooking and self.in_data:
            sp = self.in_data.get('primary_setpoint', 0)
            mode = (self.status_data or {}).get('mode', '')
            sub = f'Holding {sp}°' if mode == 'Hold' and sp else mode
        self._sb_header(img, d, TITLES.get(cur['mode'], 'MENU'), C['cream'], sub)
        rowh, vis = 38, 5
        top = max(0, min(sel - 2, len(items) - vis))
        y = 36
        for i in range(top, min(len(items), top + vis)):
            key, item = items[i]
            on = i == sel
            danger = key in DANGER or (cooking and key in DANGER_WHEN_COOKING)
            box = (6, y, W - 10, y + rowh - 4)
            if on:
                self._sb_tile(d, box, fill=C['cream'], outline=C['cream'])
            else:
                self._sb_tile(d, box)
            mid = y + (rowh - 4) // 2
            icol = (C['maroon'] if danger else C['ember']) if on else (C['bad'] if danger else C['muted'])
            self._sb_icon(d, (30, mid), item.get('icon', ''), 15, icol)
            fg = C['ink'] if on else (C['bad'] if danger else C['text'])
            label = LABELS.get(key, item.get('displaytext', key))
            if key == 'SmokePlus' and self.status_data is not None:
                label += ' (on)' if self.status_data.get('s_plus') else ' (off)'
            d.text((52, mid), label, font=self._sb_font('BS', 18), fill=fg, anchor='lm')
            if on:
                d.text((W - 24, mid), '›', font=self._sb_font('BB', 22), fill=C['ink'], anchor='rm')
            y += rowh
        n = len(items)
        if n > vis:                      # scroll dots on the right edge
            for i in range(n):
                yy = 40 + i * (190 / (n - 1))
                d.ellipse((W - 5, yy - 1.5, W - 2, yy + 1.5), fill=C['cream'] if i == sel else C['line'])
        self._sb_show(img)

    def _sb_settemp(self, val):
        W, H = self.WIDTH, self.HEIGHT
        img, d = self._sb_canvas()
        self._sb_header(img, d, 'SET GRILL TEMP', C['cream'])
        cx, cy, r = W // 2, 132, 78
        top = 500 if self.units == 'F' else 260
        self._sb_ring(d, cx, cy, r, val / top, C['ember'], w=10)
        self._sb_deg(d, (cx, cy + 22), int(val), self._sb_font('BB', 64), C['text'], anchor='m')
        try:
            now = int(round(list(self.in_data['probe_history']['primary'].values())[0] or 0))
            d.text((cx, cy + 42), f'Grill now {now}°', font=self._sb_font('B', 13), fill=C['muted'], anchor='mm')
        except Exception:
            pass
        d.text((cx, H - 12), 'Turn to change  ·  Press to hold', font=self._sb_font('BM', 13),
               fill=C['muted'], anchor='mm')
        self._sb_show(img)
