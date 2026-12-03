#!/usr/bin/env python3
"""A pretend PiFire for tests and for trying the link with no grill.

Answers the same addresses, with the same shapes and the same 201 status, as the real PiFire API
(nebhead/PiFire: blueprints/api/routes.py, common/common.py process_command, control.py), for the parts
the Smoke Book link uses:

    GET  /api/current                 temperatures + status
    GET  /api/hopper                  pellet level
    GET  /api/settings                settings (safety, startup, modules, versions, globals)
    GET  /api/set/mode/<mode>         startup, smoke, shutdown, stop, reignite, monitor, error
    GET  /api/set/mode/hold/<temp>
    GET  /api/set/mode/prime/<grams>[/<next>]
    GET  /api/set/psp/<temp>
    GET  /api/set/splus/<true|false>
    GET  /api/set/pmode/<0-9>
    GET  /api/cmd/shutdown            powers the Pi off (here: stops answering)

and behaves like the controller: Startup runs for a while and then goes to the "after startup" mode,
Shutdown runs and then goes to Stop, the grill temperature drifts toward the fire it has, and a reading
over safety.maxtemp trips Error with everything off.

Test hooks (not part of PiFire):
    GET  /mock            the whole pretend grill as JSON
    POST /mock            {"temp":562} force the grill probe; {"press":"hold","value":250} or
                          {"press":"startup"|"shutdown"|"stop"|"smoke"} = someone at the grill's own buttons;
                          {"pellets":18}; {"down":true} = PiFire stops answering

Run:  python3 mock_pifire.py [port]     (default 8000; times are shortened with MOCK_SPEED, default 1)
"""
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SPEED = float(os.environ.get("MOCK_SPEED", "1"))     # 60 = one pretend minute a second
MODES = {"startup": "Startup", "smoke": "Smoke", "shutdown": "Shutdown", "stop": "Stop", "reignite": "Reignite",
         "monitor": "Monitor", "error": "Error", "prime": "Prime", "hold": "Hold", "manual": "Manual"}


class Grill:
    def __init__(self):
        self.lock = threading.RLock()
        self.mode = "Stop"
        self.next_mode = "Stop"
        self.psp = 0
        self.temp = 62.0
        self.forced = None
        self.food = {"Probe1": 0, "Probe2": 0}
        self.s_plus = False
        self.p_mode = 2
        self.pellets = 74
        self.mode_since = time.time()
        self.prime_len = 0
        self.down = False
        self.calls = []                     # every /api/set path taken, for the tests
        self.settings = {
            "globals": {"units": "F", "grill_name": "Mock Tailgater", "augerrate": 0.3},
            "safety": {"minstartuptemp": 75, "maxstartuptemp": 100, "maxtemp": 550, "reigniteretries": 1, "startup_check": True},
            "startup": {"duration": 240, "prime_on_startup": 0, "startup_exit_temp": 0,
                        "start_to_mode": {"after_startup_mode": "Smoke", "primary_setpoint": 165}},
            "shutdown": {"shutdown_duration": 240},
            "cycle_data": {"PMode": 2},
            "modules": {"grillplat": "raspberry_pi_all", "display": "ili9341", "dist": "vl53l0x"},
            "versions": {"server": "1.10.0", "build": 0},
        }

    def set_mode(self, mode, psp=None):
        with self.lock:
            self.mode = mode
            self.mode_since = time.time()
            if mode == "Hold":
                self.psp = psp
            elif mode != "Reignite":
                self.psp = 0
            if mode == "Startup":
                self.next_mode = self.settings["startup"]["start_to_mode"]["after_startup_mode"]
            if mode in ("Stop", "Error"):
                self.next_mode = "Stop"

    def step(self):
        """One second of pretend grill."""
        with self.lock:
            age = (time.time() - self.mode_since) * SPEED
            m = self.mode
            if m == "Startup" and age >= self.settings["startup"]["duration"]:
                self.set_mode(self.next_mode, self.settings["startup"]["start_to_mode"]["primary_setpoint"])
            elif m == "Reignite" and age >= self.settings["startup"]["duration"]:
                self.set_mode("Smoke")       # control.py: reignitelaststate defaults to Smoke
            elif m == "Shutdown" and age >= self.settings["shutdown"]["shutdown_duration"]:
                self.set_mode("Stop")
            elif m == "Prime" and age >= self.prime_len:
                self.set_mode(self.next_mode if self.next_mode in ("Startup", "Monitor") else "Stop")
            target = {"Startup": 140, "Reignite": 140, "Smoke": 185, "Hold": self.psp or 62}.get(self.mode, 62)
            self.temp += (target - self.temp) * min(1, 0.02 * SPEED)
            if self.forced is not None:
                self.temp = self.forced
            if self.temp > self.settings["safety"]["maxtemp"] and self.mode != "Error":
                self.set_mode("Error")       # control.py: Max Temp Safety Control

    def current(self):
        with self.lock:
            stopped = self.mode in ("Stop", "Error")
            fire = self.mode in ("Startup", "Reignite", "Smoke", "Hold")
            return {
                "current": {"P": {"Grill": 0 if stopped else round(self.temp)}, "F": dict(self.food), "PSP": self.psp,
                            "NT": {"Grill": 0, "Probe1": 0, "Probe2": 0}, "AUX": {}, "TS": int(time.time() * 1000)},
                "notify_data": [],
                "status": {
                    "mode": self.mode, "display_mode": "Stop" if stopped else self.mode, "status": "active" if not stopped else "inactive",
                    "s_plus": self.s_plus, "units": self.settings["globals"]["units"], "name": self.settings["globals"]["grill_name"],
                    "start_time": self.mode_since if self.mode in ("Startup", "Reignite") else 0,
                    "start_duration": self.settings["startup"]["duration"] / SPEED,
                    "shutdown_duration": self.settings["shutdown"]["shutdown_duration"], "prime_duration": 0, "prime_amount": 0,
                    "lid_open_detected": False, "lid_open_endtime": 0, "p_mode": self.p_mode if fire else 0,
                    "outpins": {"auger": fire, "fan": fire or self.mode == "Shutdown", "igniter": self.mode in ("Startup", "Reignite"), "power": not stopped},
                    "startup_timestamp": 0, "ui_hash": 1, "probe_status": {}, "critical_error": False,
                },
            }

    def command(self, args):
        """process_command(action='set', ...) from common/common.py."""
        ok, err = {"result": "OK", "message": "Command was accepted successfully.", "data": {}}, lambda m: {"result": "ERROR", "message": m, "data": {}}
        a = args + [None] * (4 - len(args))
        num = lambda v: v is not None and v.replace(".", "", 1).isdigit()
        self.calls.append("/".join(args))
        if a[0] == "psp":
            if not num(a[1]):
                return err("Primary set point should be an integer or float in degrees F")
            self.set_mode("Hold", int(float(a[1])))
            return ok
        if a[0] == "mode":
            if a[1] in ("startup", "smoke", "shutdown", "stop", "reignite", "monitor", "error", "manual"):
                self.set_mode(MODES[a[1]])
                return ok
            if a[1] == "prime":
                if a[2] is None:
                    return err("Prime amount not specified.")
                if not a[2].isdigit():
                    return err("Prime amount should be an integer in grams.")
                self.next_mode = MODES[a[3]] if a[3] in ("startup", "monitor") else "Stop"
                self.prime_len = int(a[2]) / self.settings["globals"]["augerrate"]
                self.set_mode("Prime")
                return ok
            if a[1] == "hold":
                if a[2] is None:
                    return err("Set Mode hold with None failed [no hold temp specified].")
                if not num(a[2]):
                    return err("Set Mode hold with %s failed [not a number]." % a[2])
                self.set_mode("Hold", int(float(a[2])))
                return ok
            return err("Get API Argument: %s not recognized." % a[2])
        if a[0] == "splus":
            self.s_plus = a[1] == "true"
            return ok
        if a[0] == "pmode":
            if a[1] is None or not a[1].isdigit():
                return err("Set PMode invalid value.")
            if not 0 <= int(a[1]) < 10:
                return err("Set PMode out of range(0-9): %s" % a[1])
            self.p_mode = int(a[1])
            self.settings["cycle_data"]["PMode"] = int(a[1])
            return ok
        return err("Set API Argument: [%s] not recognized." % a[0])


GRILL = Grill()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, body, status=201):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        parts = [p for p in self.path.split("?")[0].split("/") if p]
        if parts == ["mock"]:
            with GRILL.lock:
                return self.send({"mode": GRILL.mode, "psp": GRILL.psp, "temp": round(GRILL.temp), "s_plus": GRILL.s_plus, "p_mode": GRILL.p_mode,
                                  "pellets": GRILL.pellets, "calls": GRILL.calls, "next_mode": GRILL.next_mode}, 200)
        if GRILL.down:
            return self.send({"error": "down"}, 502)
        if parts[:1] != ["api"]:
            return self.send({"Error": "not found"}, 404)
        if parts[1:] == ["current"]:
            return self.send(GRILL.current())
        if parts[1:] == ["hopper"]:
            return self.send({"hopper_level": GRILL.pellets, "hopper_pellets": "Mock Hickory"}, 200)
        if parts[1:] == ["settings"]:
            return self.send({"settings": GRILL.settings})
        if parts[1:] == ["cmd", "shutdown"]:
            # The real one powers the Pi off 3 seconds later. Here it just stops answering.
            with GRILL.lock:
                GRILL.calls.append("cmd/shutdown")
            threading.Timer(1.0, lambda: setattr(GRILL, "down", True)).start()
            return self.send({"result": "OK", "message": "Command was accepted successfully.", "data": {}})
        if len(parts) > 2 and parts[1] == "set":
            return self.send(GRILL.command(parts[2:]))
        return self.send({"Error": "Received GET request, without valid action"}, 404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
        if self.path.startswith("/mock"):
            with GRILL.lock:
                if "temp" in body:
                    GRILL.forced = body["temp"]
                if "pellets" in body:
                    GRILL.pellets = body["pellets"]
                if "down" in body:
                    GRILL.down = bool(body["down"])
                if "startup_seconds" in body:
                    GRILL.settings["startup"]["duration"] = body["startup_seconds"]
                if "shutdown_seconds" in body:
                    GRILL.settings["shutdown"]["shutdown_duration"] = body["shutdown_seconds"]
                if body.get("press") == "hold":
                    GRILL.set_mode("Hold", int(body["value"]))
                elif body.get("press") in MODES:
                    GRILL.set_mode(MODES[body["press"]])
                GRILL.step()
            return self.send({"ok": True}, 200)
        return self.send({"Error": "Received POST request no valid action."}, 404)


def ticker():
    while True:
        time.sleep(1 / max(1, min(SPEED, 20)))
        GRILL.step()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    threading.Thread(target=ticker, daemon=True).start()
    print("Pretend PiFire on http://127.0.0.1:%d  (state at /mock)" % port, flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
