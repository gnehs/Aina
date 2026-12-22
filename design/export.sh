#!/bin/sh
# Renders design/icon/2-sprout.icon into the images the web app and the server's own pages use.
# Needs macOS with Icon Composer in /Applications, and ImageMagick. Run it after changing the icon.
set -eu
cd "$(dirname "$0")/.."
tool='/Applications/Icon Composer.app/Contents/Executables/ictool'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

render() { # size, output
  "$tool" design/icon/2-sprout.icon --export-image --output-file "$tmp/out.png" \
    --platform iOS --rendition Default --width "$1" --height "$1" --scale 1 >/dev/null
  magick "$tmp/out.png" -strip -depth 8 "$2"
}

mkdir -p web/public
render 64 web/public/favicon.png
render 144 web/public/icon.png
render 144 server/src/adapters/icon.png
# iOS rounds the corners itself and paints transparent ones black, so this one is filled to the edge.
render 180 "$tmp/touch.png"
magick -size 180x180 'gradient:#95dc80-#3c8055' "$tmp/touch.png" -composite -alpha off -strip -depth 8 web/public/apple-touch-icon.png
