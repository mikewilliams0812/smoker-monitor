# Smoke Book link for PiFire

Runs on the grill's Raspberry Pi, next to [PiFire](https://github.com/nebhead/PiFire). It lets Smoke Book and Claude see and run the grill. PiFire stays stock and stays in charge of the fire.

```
PiFire (on the Pi)  <-->  smokebook_pifire.py (on the Pi)  -->  your Smoke Book site
```

The link only calls out. PiFire has no password, so never open PiFire itself to the internet.

## Install

1. Install PiFire and finish its setup wizard. Built and tested against PiFire **v1.10.10** (commit `ce7c6cb`, June 8, 2026). To stay on that version: `cd /usr/local/bin/pifire && sudo git fetch --depth 1 origin tag v1.10.10 && sudo git checkout v1.10.10`, then reboot.
2. In Smoke Book: Thermometers, Add a thermometer, PiFire grill controller, Create address. Copy the address. It is a password.
3. On the Pi:
   ```
   git clone --depth 1 https://github.com/mikewilliams0812/smoker-monitor
   bash smoker-monitor/pi/install.sh
   ```
   Paste the address when asked. It does not show, and it is saved where only root can read it.
4. The grill shows in Smoke Book within a minute, with a Smoker control section.

Watch it: `journalctl -u smokebook-pifire -f`
Read only: set `ALLOW_CONTROL=no` in `/etc/smokebook-pifire.env`, then `sudo systemctl restart smokebook-pifire`.
Update: `git -C smoker-monitor pull && bash smoker-monitor/pi/install.sh` (press Enter to keep the address).

## What it does

| When | What |
|---|---|
| Every 5 seconds | Reads PiFire on the Pi. |
| Every 15 seconds | Asks Smoke Book for changes. |
| About every second | Looks at the auger pin and counts the seconds it is on (pellet tracking). |
| Every minute (fire on), every 2 minutes (off) | Sends readings, mode, set temperature, pellets, auger seconds. |
| Right away | Sends a change made on the grill's own screen and buttons. |
| Every 10 minutes | Looks at PiFire's settings and pellet list. Sends them when changed (at most every 30 minutes) and once a day. |

A change from Smoke Book or Claude is done on PiFire, read back to check, and reported. Each one that lands is a note in the cook log.

## What it will not do

- Turn off the Pi while a fire is on. Shut the grill down first. ("Turn off the Pi" on the panel is the same as the knob's Power Menu > Shutdown, and sends a last card backup first.)
- Set a temperature on a grill that is off. That would feed pellets with no fire. Start it instead.
- Cut ignition short. A temperature asked for during startup is applied when startup finishes.
- Act on anything late. Smoke Book drops a change the Pi did not pick up within 5 minutes.

If the Pi loses Wi-Fi, or Smoke Book is down, PiFire keeps its last setting. The grill's own screen and buttons always work.

## Card backup

Turning the grill off at its switch is fine, but now and then it can corrupt the memory card. So:

- **Once, after setup works:** make an image of the whole card (below). Keep it on your computer and in your cloud drive.
- **Every day after that, nothing to do:** the link sends PiFire's `settings.json` and `pelletdb.json` (plus a few small setup files) to Smoke Book when they change, at most every 30 minutes, and once a day either way. See them on Smokers > Upkeep > Card backup. The last 10 different ones are kept.

Make the image (Mac):
1. Grill: Shut down, wait for Off. Then Turn off the Pi (the panel, or the knob's Power Menu > Shutdown). Wait 30 seconds, then the switch.
2. Card into the Mac.
3. `brew install --cask applepi-baker`, open ApplePi-Baker, pick the card, Backup, with Shrink on and a .zip file.
4. Copy the .zip to your cloud drive.

Make a new image after big changes (a PiFire update, new drivers). Settings changes don't need one.

### If the memory card dies

1. Flash the image to a card with Raspberry Pi Imager (Use custom).
2. Card into the Pi, turn the grill on.
3. On the Pi:
   ```
   git -C ~/smoker-monitor pull && bash ~/smoker-monitor/pi/restore-settings.sh
   ```
   It uses the address already on the Pi, pulls the newest backup, and puts it back. Old files are kept as `*.before-restore`.

No image at all? Start over with `pi/pifire-setup/` (the steps used on the first Pi), then `install.sh`, then `restore-settings.sh`.

## Grill screen in Smoke Book colors (optional)

The grill's own 2 inch screen and knob can look like Smoke Book. Only the look changes; the knob does the same things.

```
bash ~/smoker-monitor/pi/screen/install-screen.sh          # turn on (grill must be off)
bash ~/smoker-monitor/pi/screen/install-screen.sh off      # back to PiFire's look
```

Made for the Waveshare 2 inch ST7789 with the KY-040 knob (PiFire's "ST7789 240x320 w/ Rotary Encoder"). Preview every screen with no Pi: `python3 pi/screen/render_test.py <PiFire folder> /tmp/screens`.

## Try it with no grill

```
python3 pi/mock_pifire.py 8000                               # a pretend PiFire
PIFIRE_URL=http://127.0.0.1:8000 python3 pi/smokebook_pifire.py   # no address: prints only
node pi/e2e.test.mjs                                         # the whole chain, checked
```

## Not yet tried on a real grill

Everything here follows PiFire's source and passes against the pretend PiFire. First time on the grill: stand at it, start it from Smoke Book, change the temperature by 10°, shut it down, and check the grill's screen against Smoke Book each time.
