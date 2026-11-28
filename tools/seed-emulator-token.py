#!/usr/bin/env python3
"""Emulator only: copy $AMP_PUCK_TOKEN into the emulator's plugin secureStorage.

The pebble tool's phone simulator keeps Pebble.secureStorage as plain JSON at
~/.local/share/pebble-sdk/<sdk>/<platform>/plugin-secure-storage/<uuid>.json.
On a real phone the token is entered on the plugin's settings page instead.
Never prints the token. Usage: AMP_PUCK_TOKEN=... python3 -I tools/seed-emulator-token.py [--remove]
"""
import json
import os
import sys

UUID = "ca09a474-73e1-4b70-81b5-bdf26e63bd74"
KEY = "ampToken"
path = os.path.expanduser(
    "~/.local/share/pebble-sdk/%s/emery/plugin-secure-storage/%s.json"
    % (os.environ.get("PEBBLE_SDK_VERSION", "4.44"), UUID))

values = {}
if os.path.exists(path):
    with open(path) as f:
        values = json.load(f)

if "--remove" in sys.argv:
    values.pop(KEY, None)
    print("token removed")
else:
    token = os.environ.get("AMP_PUCK_TOKEN", "").strip()
    if not token:
        sys.exit("AMP_PUCK_TOKEN is not set")
    values[KEY] = token
    print("token stored (%d chars)" % len(token))

os.makedirs(os.path.dirname(path), exist_ok=True)
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    json.dump(values, f)
