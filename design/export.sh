#!/bin/sh
# Renders design/icon/2-sprout.icon into the images the web app and the server's own pages use.
# Needs macOS with Icon Composer in /Applications, and ImageMagick. Run it after changing the icon.
set -eu
cd "$(dirname "$0")/.."
tool='/Applications/Icon Composer.app/Contents/Executables/ictool'
[ -x "$tool" ] || tool='/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

icon=design/icon/2-sprout.icon

render() { # size, output
  "$tool" "$icon" --export-image --output-file "$tmp/out.png" \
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

# For the installed app (web/public/manifest.webmanifest).
render 192 web/public/icon-192.png
render 512 web/public/icon-512.png
# Android cuts a shape of its own out of this one, as small as a circle over 80% of it. The leaves are drawn
# smaller to fit there, and the middle is cut out of a larger picture, so no rounded corner or rim is left.
icon="$tmp/maskable.icon"
cp -R design/icon/2-sprout.icon "$icon"
sed -i '' 's|<path |<path transform="translate(512 512) scale(0.61) translate(-512 -512)" |' "$icon"/Assets/*.svg
render 640 "$tmp/large.png"
magick "$tmp/large.png" -gravity center -crop 512x512+0+0 +repage -alpha off -strip -depth 8 web/public/icon-maskable-512.png
magick web/public/icon-maskable-512.png -resize 192x192 -strip -depth 8 web/public/icon-maskable-192.png
