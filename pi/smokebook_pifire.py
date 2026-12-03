#!/usr/bin/env python3
"""Smoke Book link for PiFire.

Runs on the same Raspberry Pi as PiFire. It is the only thing that talks to both sides:

    PiFire (this Pi, http://127.0.0.1)  <-->  this program  -->  your Smoke Book site (the internet)

- Reads PiFire about every 5 seconds (free: it is the same machine).
- Sends readings and the grill's state to Smoke Book once a minute while the fire is on,
  every 2 minutes while it is off, and right away when something changes at the grill.
- Asks Smoke Book "anything for me?" every 15 seconds, does what was asked on PiFire,
  reads PiFire back to check it took, and reports how it went.

It only ever calls OUT. Nothing on the internet can reach PiFire through it except the
changes your own Smoke Book hands over on those calls. PiFire stays stock and stays in charge
of the fire: if this program, the Wi-Fi or Smoke Book stops, PiFire keeps doing what it was doing.

Uses only the Python standard library. Settings come from environment variables
(install.sh writes them to /etc/smokebook-pifire.env):

    SMOKEBOOK_ADDRESS   your PiFire address from Smoke Book > Thermometers (https://.../ingest/...). Keep it private.
    PIFIRE_URL          where PiFire answers on this Pi. Default http://127.0.0.1
    ALLOW_CONTROL       yes (default) lets Smoke Book and Claude change the grill. no = read only.
    PIFIRE_DIR          where PiFire is installed, for the card backup. Default /usr/local/bin/pifire

Card backup: every 10 minutes it looks at PiFire's settings.json and pelletdb.json (and a few small setup files).
When they changed it sends them to Smoke Book (at most every 30 minutes), and once a day either way, so a dead
memory card can be rebuilt from the card image plus pi/restore-settings.sh. See cloud/src/pibackup.js.
"""
import glob
import hashlib
import json
import os
import socket
import random
import sys
import threading
import time
import urllib.error
import urllib.request

VERSION = "1"
ADDRESS = os.environ.get("SMOKEBOOK_ADDRESS", "").strip().rstrip("/")
PIFIRE = os.environ.get("PIFIRE_URL", "http://127.0.0.1").strip().rstrip("/")
ALLOW_CONTROL = os.environ.get("ALLOW_CONTROL", "yes").strip().lower() not in ("no", "false", "0", "off")
STATE_FILE = os.environ.get("STATE_FILE", os.path.expanduser("~/.smokebook-pifire.json"))
# Seconds. The tests shrink these; on a grill leave them alone.
LOOK_EVERY = float(os.environ.get("LOOK_EVERY", "5"))        # read PiFire
ASK_EVERY = float(os.environ.get("ASK_EVERY", "15"))         # ask Smoke Book for changes
SEND_RUNNING = float(os.environ.get("SEND_RUNNING", "60"))   # full reading while the fire is on
SEND_IDLE = float(os.environ.get("SEND_IDLE", "120"))        # full reading while the grill is off
CONFIRM_FOR = float(os.environ.get("CONFIRM_FOR", "12"))     # how long to wait for PiFire to show a change
DOWN_AFTER = float(os.environ.get("DOWN_AFTER", "30"))       # PiFire quiet this long = say so (a restart is shorter)
AUGER_EVERY = float(os.environ.get("AUGER_EVERY", "1"))     # how often the auger clock looks at the auger pin
AFTER_START_MAX = 45 * 60                                    # a "then go to 225" older than this is forgotten

RUNNING = ("Startup", "Reignite", "Smoke", "Hold", "Recipe")
PIFIRE_DIR = os.environ.get("PIFIRE_DIR", "/usr/local/bin/pifire").rstrip("/")
BACKUP_LOOK = float(os.environ.get("BACKUP_LOOK", "600"))    # look for changed settings
BACKUP_GAP = float(os.environ.get("BACKUP_GAP", "1800"))     # at most one changed backup this often (the pellet sensor changes pelletdb a lot)
BACKUP_DAILY = 24 * 3600                                     # send even when nothing changed, so Smoke Book shows it was checked


def log(*words):
    print(time.strftime("%H:%M:%S"), *words, flush=True)


# ---------- PiFire (see blueprints/api/routes.py and common/common.py process_command in nebhead/PiFire) ----------
def pifire(path, body=None, timeout=8):
    """GET (or POST when body is given) on PiFire's own API. PiFire answers 201 with JSON."""
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(PIFIRE + path, data=data, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def pifire_set(path):
    """A /api/set/... command. Returns None when PiFire took it, or PiFire's own error words."""
    out = pifire("/api/set/" + path)
    if out.get("result") == "OK":
        return None
    return str(out.get("message") or "PiFire refused it.")


class AugerClock:
    """Counts the seconds PiFire's auger motor is on, for pellet tracking in Smoke Book.

    Why: auger seconds x grams per second = pounds of pellets fed. That is smoother and truer than the level sensor,
    which reads one spot on a lumpy pile. PiFire only saves its own count when a mode ends, so this counts live.
    It looks about once a second, at slightly random times so it can't fall in step with PiFire's auger cycle
    (that would always catch the auger on, or always off). The total starts at 0 each time the link starts;
    `boot` tells Smoke Book it started again, so its running total never goes backwards.
    """

    def __init__(self):
        self.total = 0.0
        self.boot = "%d" % time.time()
        self.lock = threading.Lock()
        self.last = None          # (time, auger on?) from the last look

    def look(self, now=None):
        now = time.time() if now is None else now
        try:
            on = bool(((pifire("/api/current", timeout=3).get("status") or {}).get("outpins") or {}).get("auger"))
        except Exception:
            self.last = None      # PiFire did not answer: don't count the gap either way
            return
        with self.lock:
            if self.last and self.last[1]:
                # Count the time since the last look if the auger was on then. Cap it, so a stalled look can't add minutes.
                self.total += min(now - self.last[0], 3 * AUGER_EVERY)
            self.last = (now, on)

    def seconds(self):
        with self.lock:
            return round(self.total, 1)

    def run(self):
        while True:
            self.look()
            time.sleep(AUGER_EVERY * random.uniform(0.6, 1.4))


AUGER = AugerClock()


class Grill:
    """What PiFire says right now, in the shape Smoke Book wants."""

    def __init__(self):
        self.settings = {}
        self.settings_at = 0
        self.pellets = None
        self.pellets_at = 0
        self.last_temp = None      # last grill probe reading above zero, for the error words

    def refresh_settings(self, now):
        if now - self.settings_at < 600 and self.settings:
            return
        try:
            self.settings = pifire("/api/settings").get("settings", {})
            self.settings_at = now
        except Exception:
            pass

    def refresh_pellets(self, now):
        # Only when a real level sensor is fitted. PiFire's "prototype" one makes numbers up.
        if (self.settings.get("modules", {}).get("dist") or "none") in ("none", "prototype"):
            self.pellets = None
            return
        if now - self.pellets_at < 60:
            return
        try:
            level = pifire("/api/hopper").get("hopper_level")
            self.pellets = level if isinstance(level, (int, float)) else None
            self.pellets_at = now
        except Exception:
            pass

    def read(self):
        """Returns (mode, state) where state is the dict sent as `grill`, plus probes and units."""
        now = time.time()
        self.refresh_settings(now)
        self.refresh_pellets(now)
        cur = pifire("/api/current")
        temps, st = cur.get("current") or {}, cur.get("status") or {}
        units = st.get("units") or self.settings.get("globals", {}).get("units") or "F"
        mode = st.get("mode") or "Stop"
        probes, ch = [], 1
        primary = None
        for label, value in (temps.get("P") or {}).items():
            if primary is None:
                primary = value
            probes.append({"channel": ch, "name": label, "value": value if value else None})
            ch += 1
        for label, value in (temps.get("F") or {}).items():
            # PiFire shows 0 for a food probe that is not plugged in.
            probes.append({"channel": ch, "name": label, "value": value if value else None})
            ch += 1
        probes = [p for p in probes[:8] if p["value"] is not None]
        if primary:
            self.last_temp = primary
        psp = temps.get("PSP") or 0
        max_temp = self.settings.get("safety", {}).get("maxtemp")
        error = None
        if st.get("critical_error"):
            error = "PiFire reports a critical error. Check the Pi."
        elif mode == "Error":
            # PiFire does not say why. Its two causes are a reading over safety.maxtemp, and a fire that did not
            # light or went out. PiFire zeroes its readings on Error, so go by the last reading seen before it.
            if max_temp and self.last_temp and self.last_temp >= max_temp - 60:
                error = "too hot: last read %s, max %s" % (round(self.last_temp), max_temp)
            else:
                error = "the fire did not light or went out" + (", last read %s" % round(self.last_temp) if self.last_temp else "")
        start, length = st.get("start_time") or 0, st.get("start_duration") or 0
        left = max(0, round(start + length - now)) if mode in ("Startup", "Reignite") and start else None
        out = st.get("outpins") or {}
        state = {
            "controller": "pifire", "can_control": ALLOW_CONTROL, "agent": VERSION,
            "mode": mode, "setpoint": psp if mode == "Hold" and psp else None,
            "pellets": self.pellets, "smoke_plus": bool(st.get("s_plus")), "p_mode": st.get("p_mode"),
            "lid_open": bool(st.get("lid_open_detected")),
            "outputs": {"fan": bool(out.get("fan")), "auger": bool(out.get("auger")), "igniter": bool(out.get("igniter"))},
            "error": error, "grill_temp": primary if primary else None, "max_temp": max_temp,
            "startup_left": left, "version": str(self.settings.get("versions", {}).get("server") or "")[:24] or None,
            # Pellet tracking: auger seconds since the link started, and PiFire's own grams-per-second setting.
            "auger_s": AUGER.seconds(), "auger_boot": AUGER.boot,
            "auger_gps": self.settings.get("globals", {}).get("augerrate"),
        }
        return mode, state, probes, units, st.get("name") or "PiFire"


# ---------- doing what Smoke Book asked ----------
def to_pifire_units(temp_f, units):
    return round((temp_f - 32) * 5 / 9, 1) if str(units).upper().startswith("C") else int(round(temp_f))


def to_f(temp, units):
    if temp is None:
        return None
    return round(temp * 9 / 5 + 32) if str(units).upper().startswith("C") else temp


def wait_for(grill, test):
    """Reads PiFire until test(mode, state) is true or time runs out. Returns True when it showed."""
    end = time.time() + CONFIRM_FOR
    while True:
        try:
            mode, state, _, _, _ = grill.read()
            if test(mode, state):
                return True
        except Exception:
            pass
        if time.time() >= end:
            return False
        time.sleep(min(1.0, max(0.05, CONFIRM_FOR / 12)))


def run_command(cmd, grill, memory):
    """Does one change. Returns the result dict Smoke Book expects: {id, ok, error?, deferred?}."""
    res = {"id": cmd.get("id"), "ok": False}
    if not ALLOW_CONTROL:
        res["error"] = "This grill's link is set to read only (ALLOW_CONTROL=no on the Pi)."
        return res
    try:
        mode, state, _, units, _ = grill.read()
    except Exception as e:
        res["error"] = "PiFire is not answering on the Pi (%s)." % e
        return res
    action = cmd.get("action")
    temp = cmd.get("temp")
    where = mode + (" %s°" % state["setpoint"] if state.get("setpoint") else "")
    off = "The grill is not running (%s)." % where
    try:
        if action == "set_temp":
            if mode in ("Smoke", "Hold"):
                want = to_pifire_units(temp, units)
                err = pifire_set("mode/hold/%s" % want)
                if err:
                    res["error"] = err
                elif wait_for(grill, lambda m, s: m == "Hold" and s.get("setpoint") == want):
                    res["ok"] = True
                else:
                    res["error"] = "PiFire took the command but still shows %s." % describe(grill)
            elif mode in ("Startup", "Reignite", "Prime"):
                # Switching to Hold now would cut the ignition short. Apply it when PiFire finishes lighting.
                memory.set_after_start(temp)
                res["ok"], res["deferred"] = True, True
            elif mode == "Recipe":
                res["error"] = "PiFire is running one of its own recipes. Stop that first."
            else:
                # Hold on a grill that is off would feed pellets with no fire. That is a start, and a start is asked for on its own.
                res["error"] = off + " Start it first."
        elif action == "start":
            if mode not in ("Stop", "Monitor"):
                res["error"] = "The grill is not off (%s)." % where + (" Stop it first to clear the error." if mode == "Error" else "")
            else:
                memory.set_after_start(temp)
                err = pifire_set("mode/startup")
                if err:
                    memory.set_after_start(None)
                    res["error"] = err
                elif wait_for(grill, lambda m, s: m in ("Startup", "Prime", "Smoke", "Hold")):
                    res["ok"] = True
                else:
                    memory.set_after_start(None)
                    res["error"] = "PiFire took the command but still shows %s." % describe(grill)
        elif action == "smoke":
            if mode in ("Smoke", "Hold"):
                err = pifire_set("mode/smoke")
                res["ok"] = not err and wait_for(grill, lambda m, s: m == "Smoke")
                if not res["ok"]:
                    res["error"] = err or "PiFire took the command but still shows %s." % describe(grill)
            elif mode in ("Startup", "Reignite"):
                memory.set_after_start(None)   # PiFire's own default after startup is used
                res["ok"], res["deferred"] = True, True
            else:
                res["error"] = off
        elif action == "shutdown":
            if mode in ("Stop", "Shutdown"):
                res["error"] = "The grill is already %s." % ("off" if mode == "Stop" else "shutting down")
            else:
                memory.set_after_start(None)
                err = pifire_set("mode/shutdown")
                res["ok"] = not err and wait_for(grill, lambda m, s: m in ("Shutdown", "Stop"))
                if not res["ok"]:
                    res["error"] = err or "PiFire took the command but still shows %s." % describe(grill)
        elif action == "stop":
            memory.set_after_start(None)
            err = pifire_set("mode/stop")
            res["ok"] = not err and wait_for(grill, lambda m, s: m == "Stop")
            if not res["ok"]:
                res["error"] = err or "PiFire took the command but still shows %s." % describe(grill)
        elif action == "relight":
            if mode not in ("Smoke", "Hold", "Error"):
                res["error"] = "Relight is for a fire that went out while cooking. The grill shows %s." % where
            else:
                # PiFire's relight ends in Smoke. Remember the set temperature so the grill goes back to it.
                memory.set_after_start(to_f(state.get("setpoint"), units))
                err = pifire_set("mode/reignite")
                res["ok"] = not err and wait_for(grill, lambda m, s: m == "Reignite")
                if not res["ok"]:
                    memory.set_after_start(None)
                    res["error"] = err or "PiFire took the command but still shows %s." % describe(grill)
        elif action == "prime":
            if mode != "Stop":
                res["error"] = "Priming is only for a grill that is off. It shows %s." % where
            else:
                err = pifire_set("mode/prime/%d" % int(cmd.get("grams") or 0))
                res["ok"] = not err
                if err:
                    res["error"] = err
        elif action == "smoke_plus":
            on = bool(cmd.get("on"))
            err = pifire_set("splus/%s" % ("true" if on else "false"))
            res["ok"] = not err and wait_for(grill, lambda m, s: s.get("smoke_plus") == on)
            if not res["ok"]:
                res["error"] = err or "PiFire did not show Smoke Plus %s." % ("on" if on else "off")
        elif action == "pi_off":
            # Same as the knob's Power Menu > Shutdown, which PiFire only offers with the grill off.
            if mode in RUNNING or mode == "Shutdown":
                res["error"] = "The fire is still on (%s). Shut the grill down first, then turn off the Pi." % where
            else:
                BACKUP.run(time.time(), force=True)     # last settings out before the card goes quiet
                out = pifire("/api/cmd/shutdown")
                res["ok"] = out.get("result") == "OK"
                if res["ok"]:
                    res["note"] = "The Pi turns off in a few seconds"
                else:
                    res["error"] = str(out.get("message") or "PiFire refused it.")
        elif action == "p_mode":
            err = pifire_set("pmode/%d" % int(cmd.get("value")))
            res["ok"] = not err
            if err:
                res["error"] = err
        else:
            res["error"] = "This link does not know \"%s\". Update smokebook_pifire.py on the Pi." % action
    except Exception as e:
        res["ok"] = False
        res["error"] = "PiFire did not answer while changing it (%s). Check the grill." % e
    log("CHANGE", action, json.dumps({k: v for k, v in cmd.items() if k not in ("id", "action")}), "->",
        "done" if res["ok"] else res.get("error"))
    return res


def describe(grill):
    try:
        mode, state, _, _, _ = grill.read()
        return mode + (" %s°" % state["setpoint"] if state.get("setpoint") else "")
    except Exception:
        return "nothing (no answer)"


class Memory:
    """The one thing kept between runs: a temperature to go to once PiFire finishes lighting."""

    def __init__(self):
        self.after_start = None
        self.after_start_at = 0
        try:
            with open(STATE_FILE) as f:
                d = json.load(f)
            if d.get("after_start") and time.time() - d.get("at", 0) < AFTER_START_MAX:
                self.after_start, self.after_start_at = d["after_start"], d["at"]
        except Exception:
            pass

    def set_after_start(self, temp_f):
        self.after_start = temp_f or None
        self.after_start_at = time.time() if temp_f else 0
        try:
            with open(STATE_FILE, "w") as f:
                json.dump({"after_start": self.after_start, "at": self.after_start_at}, f)
        except Exception:
            pass

    def follow_up(self, mode, units):
        """Called on every look at PiFire. Applies the remembered temperature when lighting is done."""
        if not self.after_start:
            return
        if mode in ("Stop", "Shutdown", "Error", "Monitor", "Manual") or time.time() - self.after_start_at > AFTER_START_MAX:
            self.set_after_start(None)
        elif mode in ("Smoke", "Hold"):
            want = to_pifire_units(self.after_start, units)
            err = pifire_set("mode/hold/%s" % want)
            log("AFTER STARTUP: set", want, "->", err or "done")
            self.set_after_start(None)


# ---------- Card backup (cloud/src/pibackup.js) ----------
# What only this card has, apart from what the card image already holds. restore-settings.sh puts the first two back;
# the setup/ files are for reading when rebuilding by hand.
BACKUP_FILES = [
    ("settings.json", lambda: PIFIRE_DIR + "/settings.json"),
    ("pelletdb.json", lambda: PIFIRE_DIR + "/pelletdb.json"),
    ("setup/config.txt", lambda: "/boot/firmware/config.txt"),
    ("setup/watchdog.conf", lambda: "/etc/systemd/system.conf.d/watchdog.conf"),
]


def gather_backup():
    """The files to keep, as text. A file that cannot be read is left out (and named in the log)."""
    files, missing = {}, []
    for name, where in BACKUP_FILES:
        try:
            with open(where(), encoding="utf-8") as f:
                files[name] = f.read()
        except Exception:
            missing.append(name)
    if "settings.json" not in files:
        # Not readable from here: ask PiFire for it instead.
        try:
            files["settings.json"] = json.dumps(pifire("/api/settings")["settings"], indent=2, sort_keys=True)
            missing.remove("settings.json")
        except Exception:
            pass
    # Which Python packages PiFire's venv had (the hand-installed drivers are the hard part of a rebuild).
    pkgs = sorted(os.path.basename(d)[:-len(".dist-info")] for d in glob.glob(PIFIRE_DIR + "/.venv/lib/python3*/site-packages/*.dist-info"))
    if pkgs:
        files["setup/python-packages.txt"] = "\n".join(pkgs) + "\n"
    version = None
    try:
        version = json.loads(files["settings.json"]).get("versions", {}).get("server")
    except Exception:
        pass
    return files, missing, version


class Backup:
    def __init__(self):
        self.looked = 0
        self.sent = 0
        self.hash = None

    def due(self, now):
        return now - self.looked >= BACKUP_LOOK

    def run(self, now, force=False):
        """Look, and send when changed (or once a day). Never raises: a backup must not stop the grill link."""
        self.looked = now
        try:
            files, missing, version = gather_backup()
            if "settings.json" not in files:
                log("BACKUP: cannot read PiFire's settings.json, nothing sent.")
                return
            h = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
            changed = h != self.hash
            if not force and not (changed and now - self.sent >= BACKUP_GAP) and now - self.sent < BACKUP_DAILY:
                return
            body = {"files": files, "info": {"pifire": version, "link": VERSION, "host": socket.gethostname(), "reason": "changed" if changed else "daily"}}
            answer = smokebook(body, timeout=30, path="/backup")
            self.sent, self.hash = now, h
            log("BACKUP:", "saved" if answer.get("stored") else "unchanged, checked", "(" + ", ".join(sorted(files)) + ")",
                ("missing: " + ", ".join(missing)) if missing else "")
        except Exception as e:
            log("BACKUP: could not send:", e)


BACKUP = Backup()


# ---------- Smoke Book ----------
def smokebook(body=None, timeout=15, path=""):
    """POST a reading (or a backup, path="/backup"), or GET the waiting changes when body is None."""
    url = ADDRESS + path if body is not None else ADDRESS + "/commands"
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers={"content-type": "application/json", "user-agent": "smokebook-pifire/" + VERSION})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def main():
    if not ADDRESS:
        # No address: a dry run that only shows what PiFire says. Safe to try first.
        log("SMOKEBOOK_ADDRESS is not set. Reading PiFire at", PIFIRE, "and printing only.")
    else:
        log("Smoke Book link for PiFire, version", VERSION, "| PiFire at", PIFIRE, "| control", "on" if ALLOW_CONTROL else "off (read only)")
    grill, memory, backup = Grill(), Memory(), BACKUP
    threading.Thread(target=AUGER.run, daemon=True).start()
    last_send = last_ask = 0
    last_key = None
    results = []          # reports Smoke Book has not confirmed receiving yet
    down_since = None
    while True:
        now = time.time()
        commands = []
        try:
            mode, state, probes, units, name = grill.read()
            if down_since:
                log("PiFire is answering again.")
            down_since = None
            memory.follow_up(mode, units)
            state["after_start"] = to_pifire_units(memory.after_start, units) if memory.after_start else None
        except Exception as e:
            if not down_since:
                down_since = now
                log("PiFire is not answering:", e)
            # Say so once it has been quiet for a while (a PiFire restart is shorter than that).
            mode, probes, units, name = "No answer", [], "F", "PiFire"
            state = {"controller": "pifire", "can_control": False, "agent": VERSION, "mode": mode,
                     "error": "PiFire is not answering on the Pi"} if now - down_since > DOWN_AFTER else None
        if not ADDRESS:
            if state:
                log(mode, json.dumps(state), json.dumps(probes))
            time.sleep(LOOK_EVERY)
            continue
        key = state and (state["mode"], state.get("setpoint"), state.get("smoke_plus"), state.get("error"), state.get("after_start"))
        changed = state is not None and key != last_key
        every = SEND_RUNNING if mode in RUNNING or mode == "Shutdown" else SEND_IDLE
        try:
            if state is not None and (changed or results or now - last_send >= every):
                body = {"name": name, "units": units, "probes": probes, "grill": state}
                if results:
                    body["command_results"] = results
                answer = smokebook(body)
                if answer.get("skipped"):
                    # Sent too soon after the last one. Nothing was saved; try again on the next look.
                    time.sleep(LOOK_EVERY)
                    continue
                last_send = last_ask = now
                last_key = key
                if answer.get("results_ok"):
                    results = []
                commands = answer.get("commands") or []
            elif now - last_ask >= ASK_EVERY:
                last_ask = now
                commands = smokebook().get("commands") or []
        except urllib.error.HTTPError as e:
            log("Smoke Book answered", e.code, "- check SMOKEBOOK_ADDRESS." if e.code == 404 else "")
        except Exception as e:
            # No internet, or Smoke Book is down. PiFire carries on with its last setting; so do we.
            log("Could not reach Smoke Book:", e)
        if backup.due(now) and not commands:
            backup.run(now)
        if commands:
            for cmd in commands:
                results.append(run_command(cmd, grill, memory))
            continue          # report right away
        time.sleep(LOOK_EVERY)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
