# Thermometers and grills Smoke Book can read

Open **Thermometers** on the site (the button next to Cook history, or `/thermometers`) to see what is connected and to add one. This file is the full reference behind that page.

**Tested** means it runs on the owner's own hardware. **Ready** means a documented way exists but nobody here has run it. **Needs a helper** means something at home has to pass the readings along.

| Brand / device | How | Status | Notes |
|---|---|---|---|
| ThermoWorks Signals, BlueDOT | ThermoWorks Cloud API key (`TW_API_KEY`) | **Tested** | A key with Devices left empty covers every thermometer on the account. BlueDOT only reports while the ThermoWorks phone app is open near it. |
| ThermoWorks, one computer | Chrome extension in `extension/` | **Tested** | Backup. Reads the ThermoWorks web page. That computer must stay awake. |
| ThermoWorks Smoke, RFX, Node | Same cloud key, if the device shows in ThermoWorks Cloud | Ready | Smoke needs the Smoke Gateway. |
| PiFire | Sends to a Smoke Book address | Ready | Grill temp, probes, set temp, mode, pellet level. See [PiFire](#pifire). |
| Bluetooth: Combustion, Inkbird IBT-2X/4XS/6XS, ThermoPro TempSpike, MEATER | A Bluetooth-to-Wi-Fi helper at home sends to a Smoke Book address | Needs a helper | See [Bluetooth thermometers](#bluetooth-thermometers). |
| Anything else | Sends to a Smoke Book address | Ready | See [The address](#the-address). |
| FireBoard | FireBoard Cloud API | Not built yet | See [FireBoard](#fireboard). |
| MEATER (cloud) | MEATER Cloud REST API | Not built yet | See [MEATER](#meater). |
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
import json, time, urllib.request

ADDRESS = "PASTE-YOUR-SMOKE-BOOK-ADDRESS-HERE"
PIFIRE = "http://localhost"   # PiFire's own web address on the Pi

def get(path):
    with urllib.request.urlopen(PIFIRE + path, timeout=10) as r:
        return json.load(r)

while True:
    try:
        d = get("/api/get/current")
        cur = d.get("data", d)          # newer versions wrap the answer in "data"
        cur = cur.get("current", cur)
        probes = [{"channel": 1, "name": name, "value": temp} for name, temp in cur.get("P", {}).items()][:1]
        for i, (name, temp) in enumerate(cur.get("F", {}).items()):
            probes.append({"channel": i + 2, "name": name, "value": temp})
        grill = {"setpoint": cur.get("PSP") or None}
        try: grill["mode"] = get("/api/get/mode")["data"]["mode"]
        except Exception: pass
        try: grill["pellets"] = get("/api/get/hopper")["data"]["hopper"]
        except Exception: pass
        body = json.dumps({"name": "PiFire", "probes": probes, "grill": grill}).encode()
        req = urllib.request.Request(ADDRESS, data=body, headers={"content-type": "application/json", "user-agent": "smokebook-pifire"})
        urllib.request.urlopen(req, timeout=15).read()
    except Exception as e:
        print("Smoke Book push failed:", e)
    time.sleep(60)
```

What you get: the grill probe and food probes as a thermometer, the set temperature logged on its own every time it changes, the mode, and the pellet level (PiFire supports a VL53L0X sensor in the hopper).

Not built yet: controlling the grill from Smoke Book or Claude. The plan is for this same script to pick up commands on its once-a-minute call, limited to safe settings and logged in the cook.

Hardware notes: PiFire drops into older pellet grills with AC parts (auger, fan, igniter) and a PT1000 grill probe. Newer Wi-Fi grills with DC parts need part swaps. See https://docs.pifire.io/hardware.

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

## FireBoard

Documented cloud API: https://docs.fireboard.io/app/api.html. Sign-in returns a token; `devices/<UUID>/temps.json` gives live temperatures and sessions give chart data, including fan drive. Limit: 17 calls per 5 minutes per IP address, and every call needs a `User-Agent`. A direct connection (like ThermoWorks, with a `FIREBOARD_TOKEN` secret) is a small job. It is not built because there is no FireBoard here to test with.

## MEATER

Beta cloud API: https://github.com/apption-labs/meater-cloud-public-rest-api. Email and password return a token; `GET /devices` gives internal and ambient temperature (Celsius), target, and time remaining. Recommended 2 calls a minute, maximum 60. The MEATER app or Block must be online and connected to MEATER Cloud. MEATER does not support the API. A direct connection is a small job, not built because there is no MEATER here to test with.

## Traeger WiFIRE

There is no official Traeger API. A community Home Assistant add-on (https://github.com/sebirdman/hass_traeger) signs in to Traeger's cloud and reads grill temperature, set temperature, probe, state and timers, and can set the temperature. It can stop working whenever Traeger changes something. Pellet sensors are built in on Ironwood, Timberline, Silverton 810 and Woodridge Pro, and an add-on for Pro 575/780 and others (https://support.traeger.com/hc/en-us/articles/4407213241883). Not built or tested here. If you run that add-on, send its sensors to a Smoke Book address with the Home Assistant recipe above, including a `grill` block.
