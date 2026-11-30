# Thermometers and grills Smoke Book can read

Open **Thermometers** on the site (the button next to Cook history, or `/thermometers`) to see what is connected and to add one. This file is the full reference behind that page.

**Tested** means it runs on the owner's own hardware. **Ready** means a documented way exists but nobody here has run it. **Needs a helper** means something at home has to pass the readings along.

| Brand / device | How | Status | Notes |
|---|---|---|---|
| ThermoWorks Signals, BlueDOT | ThermoWorks Cloud API key (`TW_API_KEY`) | **Tested** | A key with Devices left empty covers every thermometer on the account. BlueDOT only reports while the ThermoWorks phone app is open near it. |
| ThermoWorks, one computer | Chrome extension in `extension/` | **Tested** | Backup. Reads the ThermoWorks web page. That computer must stay awake. |
| ThermoWorks Smoke, RFX, Node | Same cloud key, if the device shows in ThermoWorks Cloud | Ready | Smoke needs the Smoke Gateway. |
| Green Mountain Grills (Wi-Fi models) | A small helper on the home Wi-Fi asks the grill and sends to a Smoke Book address | Needs a helper. Reading **tested** on one grill (2017 Daniel Boone Wi-Fi) | Grill temp, food probe, set temp, on/off. See [Green Mountain Grills](#green-mountain-grills). |
| PiFire | Sends to a Smoke Book address | Ready. Changing the set temp built, not tried | Grill temp, probes, set temp, mode, pellet level. See [PiFire](#pifire). |
| Bluetooth: Combustion, Inkbird IBT-2X/4XS/6XS, ThermoPro TempSpike, MEATER | A Bluetooth-to-Wi-Fi helper at home sends to a Smoke Book address | Needs a helper | See [Bluetooth thermometers](#bluetooth-thermometers). |
| Anything else | Sends to a Smoke Book address | Ready | See [The address](#the-address). |
| FireBoard | Sign in on the Thermometers page (the Connect box) | Ready | Every FireBoard on the account, with channel names. See [FireBoard](#fireboard). |
| MEATER (cloud) | Sign in on the Thermometers page (the Connect box) | Ready | Works while the MEATER app or Block is online. See [MEATER](#meater). |
| Traeger WiFIRE | Unofficial Traeger cloud route | Not built yet | See [Traeger WiFIRE](#traeger-wifire). |
| Inkbird IBBQ-4T (Wi-Fi) | Tuya cloud, community workaround only | Hard | No official route. |
| Typhur Sync | None | Not possible | Typhur said in January 2026 it has no plans to open device data and had a community reader taken down. |
| Chef iQ, Meatstick, ThermoMaven, Weber Connect | None found | Not possible / unknown | No public API found. |

## The address

A thermometer that is not ThermoWorks sends its own readings to a private address.

1. On the Thermometers page, open the brand, type a name and tap **Create address**.
2. Copy the address. It looks like `https://YOUR-SITE/ingest/…` and is shown once. Treat it like a password. Only a scrambled copy is kept, so a lost address is replaced, not recovered: remove it and create a new one.
3. Send readings to it with `POST`, as JSON, every 30 to 60 seconds. (More often than every 5 seconds is ignored.)

```json
{
  "name": "PiFire",
  "units": "F",
  "probes": [
    {"channel": 1, "name": "Grill", "value": 231.5},
    {"channel": 2, "name": "Probe 1", "value": 148}
  ],
  "battery": 80,
  "grill": {"setpoint": 225, "mode": "Hold", "pellets": 62}
}
```

- `probes` is the only part that is needed. It can also be a short map: `{"probes": {"1": 231.5, "2": 148}}`.
- Channels are 1 to 8. Channel 1 is treated as the pit when this is the only thermometer. The dashboard shows channels 1 to 4 for now.
- `units` is `F` (default) or `C`.
- `time` (ISO text or milliseconds) is optional. Without it, the reading is stamped when it arrives.
- `device` is optional. Use it when one address carries more than one device (up to 4).
- `grill` is optional: `setpoint` (logged as a smoker setting when it changes), `mode` (text) and `pellets` (0 to 100 percent).

The new thermometer shows under Connected within a minute, gets its own tab on the dashboard, and its probes can be given to pieces like any other. Claude sees it through `get_status` (`thermometers` and `grill`).

Quick test from a computer:

```
curl -X POST YOUR-ADDRESS -H "content-type: application/json" -d '{"probes":{"1":231.5,"2":150}}'
```

## PiFire

[PiFire](https://docs.pifire.io/) is an open-source pellet grill controller on a Raspberry Pi. It runs on the home network and has no login, so it should not be opened to the internet. Instead, the Pi sends its readings out.

**Not yet tested on a real PiFire.** The script follows the PiFire API as documented at https://docs.pifire.io/advanced. Check the field names against your PiFire version the first time.

Save as `/home/pi/smokebook_push.py`, put your address in, and run it with `python3 smokebook_push.py` (or as a service):

```python
#!/usr/bin/env python3
# Sends PiFire readings to Smoke Book once a minute. Uses only the Python standard library.
# It only reads unless ALLOW_CHANGES is True; then it also applies a new set temp asked for in Smoke Book.
import json, time, urllib.request

ADDRESS = "PASTE-YOUR-SMOKE-BOOK-ADDRESS-HERE"
PIFIRE = "http://localhost"   # PiFire's own web address on the Pi
ALLOW_CHANGES = False         # True lets Smoke Book (and Claude) change PiFire's set temp. Read "Changing the set temp" first.

def get(path):
    with urllib.request.urlopen(PIFIRE + path, timeout=10) as r:
        return json.load(r)

def send(body):
    req = urllib.request.Request(ADDRESS, data=json.dumps(body).encode(),
          headers={"content-type": "application/json", "user-agent": "smokebook-pifire"})
    with urllib.request.urlopen(req, timeout=15) as r:
        try: return json.load(r)
        except Exception: return {}

def reading():
    d = get("/api/get/current")
    cur = d.get("data", d)          # newer versions wrap the answer in "data"
    cur = cur.get("current", cur)
    probes = [{"channel": 1, "name": name, "value": temp} for name, temp in cur.get("P", {}).items()][:1]
    for i, (name, temp) in enumerate(cur.get("F", {}).items()):
        probes.append({"channel": i + 2, "name": name, "value": temp})
    grill = {"setpoint": cur.get("PSP") or None, "can_set": ALLOW_CHANGES}
    try: grill["mode"] = get("/api/get/mode")["data"]["mode"]
    except Exception: pass
    try: grill["pellets"] = get("/api/get/hopper")["data"]["hopper"]
    except Exception: pass
    units = "F"
    try: units = get("/api/get/status")["data"].get("units") or "F"   # a PiFire set to °C sends °C
    except Exception: pass
    return {"name": "PiFire", "units": units, "probes": probes, "grill": grill}

def change(command):
    # Asks PiFire for the new set temp, reads it back, and reports what happened.
    result = {"id": command["id"], "ok": False}
    try:
        status = get("/api/get/status")["data"]
        before = status.get("mode")
        want = command["setpoint"]                 # Smoke Book sends °F
        if status.get("units") == "C":
            want = round((want - 32) * 5 / 9, 1)
        answer = get("/api/set/psp/%s" % want)    # PiFire also switches to Hold mode (see below)
        if answer.get("result") != "OK":
            result["error"] = "PiFire said: %s" % answer.get("message", "no reason given")
        else:
            time.sleep(6)
            body = reading()
            got, mode = body["grill"]["setpoint"], body["grill"].get("mode")
            result["ok"] = got is not None and abs(float(got) - float(want)) < 1
            if not result["ok"]:
                result["error"] = "PiFire still says %s." % got
            elif before and mode and before != mode:
                result["note"] = "PiFire went from %s to %s mode" % (before, mode)  # added to the cook-log line
    except Exception as e:
        result["error"] = "No answer from PiFire after the change: %s" % e
    print(time.strftime("%H:%M:%S"), "CHANGE to", command["setpoint"], "->", "confirmed" if result["ok"] else result.get("error"))
    try: body = reading()
    except Exception: body = {"name": "PiFire", "grill": {"can_set": ALLOW_CHANGES}}
    body["command_result"] = result
    send(body)

while True:
    try:
        answer = send(reading())
        if ALLOW_CHANGES and answer.get("command"):
            change(answer["command"])
    except Exception as e:
        print("Smoke Book push failed:", e)
    time.sleep(60)
```

What you get: the grill probe and food probes as a thermometer, the set temperature logged on its own every time it changes, the mode, and the pellet level (PiFire supports a VL53L0X sensor in the hopper).

### Changing the set temp (PiFire)

With `ALLOW_CHANGES = True`, the set temp can be changed from Smoke Book the same way as a Green Mountain grill: the **Change it** box on the Thermometers page, the **Change grill temp** tile on the phone, or by asking Claude. **Not yet tried on a real PiFire.** It uses PiFire's own `/api/set/psp/<temp>` (checked against PiFire's source, `common/common.py`, on 2026-11-30).

Know this before turning it on: in PiFire, setting a temp **also puts the grill in Hold mode**, whatever mode it was in. From Smoke, Startup or Monitor it goes straight to Hold. From Stop it goes to Hold without a startup. So in Monitor mode (the original controller still runs the fire), leave `ALLOW_CHANGES = False`. Smoke Book adds no limits of its own: the cook decides. When the mode changed, the result says so in the cook log.

Hardware notes: PiFire drops into older pellet grills with AC parts (auger, fan, igniter) and a PT1000 grill probe. Newer Wi-Fi grills with DC parts need part swaps. See https://docs.pifire.io/hardware.

## Green Mountain Grills

Green Mountain Wi-Fi grills (Daniel Boone, Jim Bowie, Davy Crockett / Trek and the Prime models) answer simple questions on the home network. Hobbyists worked the messages out; Green Mountain does not publish or support them. Nothing goes through Green Mountain's servers.

**Reading is tested on one grill, through a full fire: start-up, running, cool-down and off.** What is known, and how sure it is:

| | |
|---|---|
| Tested here (2026-11-27) | Daniel Boone Wi-Fi, 110V "Choice" generation, label `DBWF`, built 07/2017, firmware 7.0 (the app shows "v7.0 DB APIv6"). Grill temp, food probe and set temp matched the Green Mountain app to the degree at three moments of a real fire (153/163 at set 150, 166/178 and 199/221 at set 200), and on/off, start-up, running and cool-down all read correctly. The Green Mountain app stayed connected and working throughout. |
| Seen once | The low-pellet warning: with an empty hopper the warning number was 128, and it cleared after pellets went in. The script shows it in the mode text. |
| Not checked | The numbers are the same ones the Green Mountain app shows. Whether those include the app's calibration offset was not compared against a separate thermometer. |
| Confirmed by others | Daniel Boone Prime (2021, and a second one on firmware 1.2) and Jim Bowie Prime. |
| Built, not yet tried on a real grill | Changing the grill's set temp from Smoke Book or Claude. See [Changing the set temp](#changing-the-set-temp). The message (`UT225!`) comes from the other projects; it has not been sent to the tested grill yet. |

What the grill needs:

- It must be joined to the **home Wi-Fi** ("WiFi mode" in the Green Mountain app). A grill that has only ever been used on its own `GMG_…` network has to be moved over first: join the grill's network, then Settings, **WiFi Mode**. It does not answer in **Server mode** (the one for use away from home).
- Very old firmware has no WiFi mode. Update the grill in the Green Mountain app first (Settings, **Grill Update Software**, with the grill within about 20 feet of the router).
- A fixed address. Give the grill a reserved address in the router (often called a DHCP reservation) and put it in `GRILL_IP`. On the tested grill the network-wide search got no answer, and the router's device list showed an old address; the grill only answered when asked at its real one. Without `GRILL_IP` the script falls back to asking every address on the home network, which is slower.
- A weak Wi-Fi signal at the grill drops answers. In the test fire about 1 in 9 questions went unanswered, and a few answers arrived cut short or stuck together. The script checks each answer and asks again.

The helper is any computer in the house that stays on during cooks: a Raspberry Pi left plugged in is the tidy choice, a laptop works. A Cloudflare site cannot reach into a home network, so something inside the house has to do the asking.

Save as `gmg_push.py`. Run `python3 gmg_push.py` with `ADDRESS` left empty first: that is the test, it only prints what the grill says and sends nothing. If readings print, create an address on the Thermometers page, put it in, and run it again.

```python
#!/usr/bin/env python3
# Asks a Green Mountain Wi-Fi grill for its readings once a minute and sends them to Smoke Book.
# It only reads unless ALLOW_CHANGES is True; then it also applies a new set temp asked for in Smoke Book.
# Uses only the Python standard library.
import json, socket, time, urllib.request

ADDRESS = ""     # your Smoke Book address. Leave empty to only test and print.
GRILL_IP = ""    # the grill's reserved address (like 192.168.1.50). Empty = search for it.
ALLOW_CHANGES = False   # True lets Smoke Book (and Claude) change this grill's set temp
PORT = 8080
POWER = {0: "Off", 1: "On", 2: "Cooling down", 3: "Cold smoke"}
FIRE = {2: "Starting up", 3: "Running", 4: "Cooling down", 5: "Stopped (fire failed)"}

def status(ip, tries=4):
    for _ in range(tries):                # a weak signal drops or cuts short some answers
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(3)
        try:
            s.sendto(b"UR001!", (ip, PORT))
            b = s.recvfrom(1024)[0]
            if b[:2] == b"UR" and len(b) >= 34:
                return b
        except OSError:
            pass
        finally:
            s.close()
    raise TimeoutError("no usable answer from " + ip)

def find_grill():
    # Asks every address on this computer's network (x.x.x.1 to x.x.x.254) for its grill id.
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    probe.connect(("192.0.2.1", 9))       # sends nothing; only finds this computer's own address
    base = probe.getsockname()[0].rsplit(".", 1)[0]
    probe.close()
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(4)
    try:
        for n in range(1, 255):
            try: s.sendto(b"UL!", ("%s.%d" % (base, n), PORT))
            except OSError: pass
        while True:
            answer, sender = s.recvfrom(1024)
            if answer[:3] == b"GMG":
                print("Found the grill at", sender[0], "- put this in GRILL_IP")
                return sender[0]
    finally:
        s.close()

def two(b, i):                            # two bytes, low one first
    return b[i] + b[i + 1] * 256

def send(body):
    req = urllib.request.Request(ADDRESS, data=json.dumps(body).encode(),
          headers={"content-type": "application/json", "user-agent": "smokebook-gmg"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)

def reading(b):
    grill, probe, setpoint, power = two(b, 2), two(b, 4), two(b, 6), b[30]
    mode = FIRE.get(b[32]) or POWER.get(power, str(power))
    if b[24] & 128:                       # seen with an empty hopper
        mode += ", LOW PELLETS"
    probes = [{"channel": 1, "name": "Grill", "value": grill}]
    if 0 < probe < 600:                   # an unplugged probe reads 0 or nonsense
        probes.append({"channel": 2, "name": "Food probe", "value": probe})
    body = {"name": "Green Mountain", "units": "F", "probes": probes,
            "grill": {"setpoint": setpoint if power == 1 else None, "mode": mode, "can_set": ALLOW_CHANGES}}
    return body, power, "grill %s probe %s set %s state %s" % (grill, probe, setpoint, mode)

def change(ip, command):
    # Sends the new set temp, then asks the grill what it is set to now and reports that back.
    want = int(round(command["setpoint"]))
    result = {"id": command["id"], "ok": False}
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        for _ in range(2):                # sent twice: a weak signal drops some messages
            s.sendto(b"UT%03d!" % want, (ip, PORT))
            time.sleep(1)
        s.close()
        time.sleep(5)
        b = status(ip)
        got = two(b, 6)
        result["ok"] = got == want
        if not result["ok"]:
            result["error"] = "The grill still says %s." % got
    except Exception as e:
        b, result["error"] = None, "No answer from the grill after the change: %s" % e
    print(time.strftime("%H:%M:%S"), "CHANGE to", want, "->", "confirmed" if result["ok"] else result["error"])
    body = reading(b)[0] if b else {"grill": {"can_set": ALLOW_CHANGES}}
    body["command_result"] = result
    send(body)

ip = GRILL_IP
while True:
    try:
        if not ip:
            ip = find_grill()
        b = status(ip)
        body, power, words = reading(b)
        print(time.strftime("%H:%M:%S"), words, "| raw", b.hex())
        if ADDRESS and power != 0:        # nothing is sent while the grill is off
            answer = send(body)
            if ALLOW_CHANGES and answer.get("command"):
                change(ip, answer["command"])
    except Exception as e:
        print("No answer or send failed:", e)
        if not GRILL_IP:
            ip = ""                       # look for the grill again next time
    time.sleep(60)
```

Reading the test:

- Lines with sensible numbers that match the Green Mountain app: it works.
- "No answer" every time: check the grill is in WiFi mode (not Server mode) and that the computer is on the same Wi-Fi (not a guest network). Then find the grill's real address. The router's list can be out of date; switching the grill off and on and watching which device drops and returns, or `arp -a` after a ping of the network, finds it.
- Numbers that make no sense: this generation lays its answer out differently. Send the `raw` text to whoever maintains your Smoke Book.

### Changing the set temp

With `ALLOW_CHANGES = True` in the script, the grill's set temp can be changed from Smoke Book: the **Change it** box on the Thermometers page, the **Change grill temp** tile on the phone, or by asking Claude (`change_grill_temp`).

How it travels: Smoke Book cannot reach into a house, so the change waits until the script next sends a reading (once a minute) and rides back on the answer. The script sends it to the grill, asks the grill what it is now set to, and reports that. So a change takes up to about a minute, and Smoke Book then says "The grill confirmed 250°" or what went wrong.

- Smoke Book sets no limits on the temperature or on when. The cook decides. The grill itself only accepts what its own controller allows.
- It changes the set temp only. It does not switch the grill on or off.
- A change the script does not pick up within 5 minutes is dropped, so nothing lands late and by surprise.
- Every change is written into the cook log with who asked ("on the site" or "by Claude").
- While the grill is off the script sends nothing, so a change cannot reach it.
- The script is the switch. With `ALLOW_CHANGES = False` it only reads, whatever is asked on the site.

**Not yet tried on a real grill.** The first time, stand at the grill, change it by 5 or 10 degrees, and check the grill's screen against what Smoke Book says.

What the answer looks like on the tested grill (55 bytes, grill off, 43° outside):

```
55522b002700960006021b3c1919000000000000ffffffff00000000000000000100000000001e00df4442303153554630372e30001477
```

| Bytes | Meaning | Status |
|---|---|---|
| 0–1 | `UR` | |
| 2–3 | Grill temp (low byte first) | Matched the app through a fire |
| 4–5 | Food probe | Matched the app through a fire |
| 6–7 | Set temp | Matched the app (150, 200) |
| 8 | API version (6) | Matches "APIv6" in the app |
| 24 | Warnings. 128 = low pellets | 128 seen once with an empty hopper; other values not seen |
| 30 | Power: 0 off, 1 on, 2 fan only (cooling down). 3 cold smoke per other projects | 0, 1 and 2 seen |
| 32 | Fire state: 1 off, 2 starting up, 3 running, 4 cooling down, 5 stopped after a failed start | All seen. 5 showed briefly, with power 0, after a start with no pellets |
| 33 | Progress through start-up or cool-down: 25, 50, 75, then 100 once running | Seen |
| 41–51 | Firmware text (`DB01SUF07.0`) | |

Timings from that fire (60° outside): start-up to "running" at 150° took about 10 minutes; 150° to 200° took about 10 more; cool-down ran about 10 minutes before the grill switched itself off.

The other answers: `UL!` returns `GMG` plus the serial number, `UN!` returns the firmware (`UNDB01SUF0_7.0`). On weak Wi-Fi two answers sometimes arrive stuck together in one message; the status answer is always the first 55 bytes.

Where the messages come from: [brandenc40/green-mountain-grill](https://github.com/brandenc40/green-mountain-grill), [y3klab/gmg-local](https://github.com/y3klab/gmg-local), [Aenima4six2/gmg](https://github.com/Aenima4six2/gmg) and the [Home Assistant thread](https://community.home-assistant.io/t/green-mountain-grill/149007).

**If the grill never answers,** two other routes:

- A separate thermometer (ThermoWorks Signals, or anything in the table above) clipped in the grill. Smoke Book then works as it does on any grill, without the set temp.
- PiFire in place of the Green Mountain board. The 110V "Choice" grills use a 110V auger motor (Green Mountain part P-1041, "110V only"), which is the kind of grill PiFire is made for. Not confirmed: whether the fan and igniter are also 110V and whether the grill probe is the PT1000 type PiFire expects. Green Mountain is not on PiFire's tested list. Prime grills run on 12V and would need part swaps. This is a rebuild with mains wiring, so it is the last resort.

## Bluetooth thermometers

Bluetooth reaches about a room. Smoke Book runs on the internet, so something near the grill has to hear the thermometer and pass readings along over Wi-Fi. **None of this is tested here yet.**

| Way | What you need | Good for |
|---|---|---|
| 1. Bluetooth-to-Wi-Fi module (ESPHome Bluetooth proxy) | A plain ESP32 board (about $10), USB cable and charger, and Home Assistant running in the house | Inkbird, ThermoPro, Combustion. The grill is far from the house computer. |
| 2. Home Assistant's own Bluetooth | A Home Assistant box within Bluetooth range of the grill (a Raspberry Pi has Bluetooth built in; others take a USB adapter) | Same brands, grill close to the box. |
| 3. The brand's own bridge | MEATER Block or a spare phone running the MEATER app; ThermoWorks phone app (BlueDOT) or Smoke Gateway (Smoke) | MEATER and ThermoWorks. |

### 1. The module

1. Buy a plain ESP32 board. The easy installer supports the plain ESP32 only, not C3 or S3 versions.
2. Plug it into a computer and open https://esphome.io/projects/ in Chrome, Edge or Firefox on a desktop. Choose **Bluetooth Proxy**, install, and give it your Wi-Fi.
3. Move it to a USB charger near the grill. Home Assistant discovers it; accept it.
4. Add the thermometer in Home Assistant: [Inkbird](https://www.home-assistant.io/integrations/inkbird/) IBT-2X/4XS/6XS, [ThermoPro TempSpike](https://www.home-assistant.io/integrations/thermopro) TP960/TP962/TP970, or [Combustion](https://github.com/legrego/homeassistant-combustion) (community add-on).
5. On the Thermometers page, open **Bluetooth thermometers**, create an address and copy it.
6. Add the `rest_command` and automation from [Home Assistant](#home-assistant) with that address.

The module does nothing by itself: it only relays Bluetooth to Home Assistant. Inkbird's page says most of its devices need active scans, which the proxy supports. The Combustion add-on's page does not mention proxies, so that pairing is the least certain; it does read through Combustion's own Booster or Display.

### 2. Home Assistant's own Bluetooth

Same as steps 4 to 6, with no module. Works when the box is within range of the grill.

### 3. The brand's own bridge

- **MEATER:** the Block, or a phone running the MEATER app near the grill, sends to MEATER Cloud. Home Assistant's [MEATER integration](https://www.home-assistant.io/integrations/meater/) reads MEATER Cloud (not Bluetooth), then steps 5 and 6. A direct MEATER Cloud connection is described under [MEATER](#meater) and is not built.
- **ThermoWorks:** BlueDOT goes through the ThermoWorks phone app; Smoke goes through the Smoke Gateway. Both arrive through the ThermoWorks Cloud key, no address needed.
- **Combustion:** the Booster and Display repeat Bluetooth only. Use way 1 or 2.

### What does not work

- An iPhone as the helper from the Smoke Book page: Safari gives web pages no Bluetooth access.
- A module that posts straight to a Smoke Book address with no Home Assistant: possible with custom ESP32 firmware per brand, not built.

## Home Assistant

Home Assistant reads Bluetooth thermometers that have no cloud of their own: [Combustion](https://github.com/legrego/homeassistant-combustion) (community add-on), [Inkbird](https://www.home-assistant.io/integrations/inkbird/) IBT-2X/4XS/6XS and [ThermoPro TempSpike](https://www.home-assistant.io/integrations/thermopro) TP960/TP962/TP970. It reads MEATER through MEATER Cloud. How to get Bluetooth to it is under [Bluetooth thermometers](#bluetooth-thermometers). **Untested here.**

In `configuration.yaml` (change the sensor names to yours):

```yaml
rest_command:
  smoke_book_push:
    url: "PASTE-YOUR-SMOKE-BOOK-ADDRESS-HERE"
    method: POST
    content_type: "application/json"
    payload: >
      {"name": "Combustion", "units": "F",
       "probes": {"1": {{ states('sensor.probe_ambient') | float(0) }},
                  "2": {{ states('sensor.probe_core') | float(0) }}}}
```

And an automation that runs it every minute:

```yaml
automation:
  - alias: "Send thermometer to Smoke Book"
    trigger:
      - platform: time_pattern
        minutes: "/1"
    action:
      - service: rest_command.smoke_book_push
```

## The Connect box

Brands with their own cloud account are connected on the Thermometers page: open the brand, type a name, the account email and password, and tap **Connect**. No trip to Cloudflare and no Claude.

- **One-time setup.** In Cloudflare, add a secret named `VAULT_KEY` to the Worker (any random phrase, 16 characters or more). It is the lock for saved sign-ins. Until it is set, the page shows these steps instead of the form.
- **What is kept.** The password is used for one sign-in and thrown away. The sign-in token the brand hands back is stored encrypted (AES-GCM, key from `VAULT_KEY`) in the `connections` table. It is never sent to a browser, the log or Claude. The email is not stored.
- **Changing `VAULT_KEY`** makes saved sign-ins unreadable. Remove each account and connect again.
- **Reading.** Once a minute. After any failure a connection rests for five minutes. The account shows under **Accounts** with when it was last checked, or what went wrong in plain words.
- **Removing** an account deletes its token and its thermometers. A thermometer used by a piece in the running cook must be moved first.
- Up to 4 accounts. Each carries up to 4 devices.
- If `ADMIN_PIN` is set, connecting and removing ask for the PIN, like every other change.

## FireBoard

Documented cloud API: https://docs.fireboard.io/app/api.html. Connected through [the Connect box](#the-connect-box). **Not yet tested on a real FireBoard.**

- Sign-in: `POST https://fireboard.io/api/rest-auth/login/` returns a token. Reading: `GET https://fireboard.io/api/v1/devices.json` once a minute.
- Each FireBoard is its own thermometer. Channel numbers and labels come across. Channels set to Celsius are converted.
- FireBoard only lists readings under a minute old, so a FireBoard that is off simply goes Idle.
- Limit: 17 calls per 5 minutes per IP address, and every call needs a `User-Agent`. One call a minute stays under it. Cloudflare shares addresses between sites, so if FireBoard ever blocks a shared address the account will show "asked Smoke Book to slow down"; it tries again on its own.
- The field names inside `latest_temps` (`channel`, `temp`, `degreetype`) are not written down in FireBoard's guide. They follow what the API returns in community projects. Check them on the first real connection.
- Not read yet: fan drive, sessions.

## MEATER

Beta cloud API: https://github.com/apption-labs/meater-cloud-public-rest-api. Connected through [the Connect box](#the-connect-box). **Not yet tested on a real MEATER.** MEATER does not support the API.

- Sign-in: `POST https://public-api.cloud.meater.com/v1/login` returns a token that does not expire but can be reset. Reading: `GET /v1/devices` once a minute (MEATER recommends at most 2 a minute).
- Each probe is its own thermometer: channel 1 is ambient, channel 2 is the meat. Celsius is converted. A probe is named after its MEATER cook when one is set up.
- A probe only reports while the MEATER app or a MEATER Block is connected to it and to MEATER Cloud, and only after it has finished one cook on MEATER Cloud. A probe not updated in 5 minutes is left out, so it goes Idle here instead of showing an old number.
- Not read yet: MEATER's own target and time remaining.

## Traeger WiFIRE

There is no official Traeger API. A community Home Assistant add-on (https://github.com/sebirdman/hass_traeger) signs in to Traeger's cloud and reads grill temperature, set temperature, probe, state and timers, and can set the temperature. It can stop working whenever Traeger changes something. Pellet sensors are built in on Ironwood, Timberline, Silverton 810 and Woodridge Pro, and an add-on for Pro 575/780 and others (https://support.traeger.com/hc/en-us/articles/4407213241883). Not built or tested here. If you run that add-on, send its sensors to a Smoke Book address with the Home Assistant recipe above, including a `grill` block.
