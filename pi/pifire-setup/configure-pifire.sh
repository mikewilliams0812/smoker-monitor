#!/bin/bash
# Smoke Book: configure stock PiFire v1.10.10 for Mike's hand-wired Tailgater build, with no web UI.
# Run ON the Pi:  bash configure-pifire.sh wizard   (first: runs PiFire's setup wizard headless, then reboot)
#                 bash configure-pifire.sh probes   (second, after the reboot: probe settings)
# Hardware (see PiFire build guide): PCB v3.01a pin profile, Active Low relays, PiFire only (no OEM board),
# Waveshare 2" ST7789 240x320 + KY-040 knob (CLK16 SW21 DT20), ADS1115 at 0x48,
# grill RTD on ADC0 with a 1k divider, 2 meat-probe jacks on ADC1/ADC2 with 10k (ThermoWorks Pro probes), ADC3 unused,
# pellet sensor (VL53L0X) added after first fire, so distance = none for now.
set -e
cd /usr/local/bin/pifire
PIFIRE=http://127.0.0.1
PY=$(python3 -c "import json;print(json.load(open('settings.json'))['globals'].get('python_exec','python3'))" 2>/dev/null || echo python3)

case "$1" in
wizard)
  # GET stores the wizard's working copy (probe map etc.) in redis; POST finish runs wizard.py in the background.
  curl -fsS -o /dev/null "$PIFIRE/wizard/"
  curl -fsS -o /dev/null -X POST "$PIFIRE/wizard/finish" \
    --data-urlencode grillplatformSelect=pcb_3.01a \
    --data-urlencode grillplatform_current=pcb_3.01a \
    --data-urlencode grillplatform_system_type=raspberry_pi_all \
    --data-urlencode grillplatform_standalone=True \
    --data-urlencode grillplatform_triggerlevel=LOW \
    --data-urlencode grillplatform_dc_fan=False \
    --data-urlencode grillplatform_output_auger=14 \
    --data-urlencode grillplatform_output_dc_fan=None \
    --data-urlencode grillplatform_output_fan=15 \
    --data-urlencode grillplatform_output_igniter=18 \
    --data-urlencode grillplatform_output_power=4 \
    --data-urlencode grillplatform_output_pwm=None \
    --data-urlencode grillplatform_input_selector=17 \
    --data-urlencode grillplatform_input_shutdown=None \
    --data-urlencode grillplatform_device_display_dc=24 \
    --data-urlencode grillplatform_device_display_led=5 \
    --data-urlencode grillplatform_device_display_rst=25 \
    --data-urlencode grillplatform_device_distance_echo=27 \
    --data-urlencode grillplatform_device_distance_trig=23 \
    --data-urlencode grillplatform_device_input_down_dt=20 \
    --data-urlencode grillplatform_device_input_enter_sw=21 \
    --data-urlencode grillplatform_device_input_up_clk=16 \
    --data-urlencode grillplatform_system_1wire=None \
    --data-urlencode grillplatform_system_spi0_ce0=8 \
    --data-urlencode grillplatform_system_spi0_ce1=7 \
    --data-urlencode grillplatform_real_hw=True \
    --data-urlencode displaySelect=st7789_240x320e \
    --data-urlencode display_config_rotation=0 \
    --data-urlencode display_config_spi_device=0 \
    --data-urlencode distanceSelect=none \
    --data-urlencode probes_units=F
  echo "Wizard started. Progress:"
  for i in $(seq 1 120); do
    S=$(curl -fsS "$PIFIRE/wizard/installstatus" || echo '{}')
    echo "$S" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('percent'),d.get('status'))" 2>/dev/null || echo "$S"
    echo "$S" | grep -q '"percent": *100' && break
    sleep 10
  done
  echo "Wizard finished. Reboot now: sudo reboot. Then: bash configure-pifire.sh probes"
  ;;
probes)
  sudo supervisorctl stop control webapp || true
  sudo -u "$(stat -c %U settings.json)" $PY - <<'PYEOF'
from common.common import read_settings, write_settings
s = read_settings()
pm = s['probe_settings']['probe_map']
profiles = s['probe_settings']['probe_profiles']
dev = pm['probe_devices'][0]
assert dev['module'].startswith('ads1115'), dev
dev['config']['ADC0_rd'] = '1000'      # grill RTD divider is 1k (wiring review problem 1)
dev['config']['ADC1_rd'] = '10000'
dev['config']['ADC2_rd'] = '10000'
dev['config']['voltage_ref'] = '3.30'  # replace with the measured 3.3V rail at the bench test
for p in pm['probe_info']:
    if p['port'] == 'ADC0':
        p.update(type='Primary', name='Grill', label='Grill', enabled=True)
    elif p['port'] in ('ADC1', 'ADC2'):
        n = p['port'][-1]
        p.update(type='Food', name=f'P{n}', label=f'P{n}', enabled=True, profile=profiles['TWPS00'])
    else:
        p['enabled'] = False            # ADC3 not wired
s['safety']['reigniteretries'] = 1      # Mike's choice
s['globals']['grill_name'] = 'Tailgater'
write_settings(s)
print('probe map:', [(p['port'], p['name'], p['enabled'], p['profile'].get('name')) for p in pm['probe_info']])
print('ADS1115 config:', dev['config'])
PYEOF
  sudo supervisorctl start control webapp
  sleep 8
  curl -fsS "$PIFIRE/api/current" | head -c 600; echo
  ;;
*) echo "usage: $0 wizard|probes"; exit 1 ;;
esac
