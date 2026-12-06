#!/usr/bin/env bash
# Build the installable extension zip into dist/.
set -euo pipefail

cd "$(dirname "$0")/.."

mkdir -p dist
gnome-extensions pack src \
    --extra-source=lib \
    --schema=schemas/org.gnome.shell.extensions.wallspace.gschema.xml \
    --out-dir=dist \
    --force

echo "Built: $(ls dist/*.shell-extension.zip)"
