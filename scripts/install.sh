#!/usr/bin/env bash
# Build the extension and install it for the current user.
set -euo pipefail

cd "$(dirname "$0")/.."

UUID="$(python3 -c 'import json; print(json.load(open("src/metadata.json"))["uuid"])')"

./scripts/pack.sh

echo "Installing $UUID..."
gnome-extensions install --force "dist/$UUID.shell-extension.zip"

echo "Enabling $UUID..."
gnome-extensions enable "$UUID" ||
    echo "GNOME Shell hasn't picked up the extension yet. Log out and back in, then run: gnome-extensions enable $UUID"

echo "Done. On Wayland, log out and back in to load the new version."
