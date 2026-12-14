#!/usr/bin/env bash
# Rebuilds the self-hosted brand fonts (github.com/HexGuard-Security/hwdojo-brand: Archivo and
# IBM Plex Mono) from the upstream files in github.com/google/fonts:
#   apps/site/scripts/subset-fonts.sh <Archivo[wdth,wght].ttf> <dir with IBMPlexMono-{Regular,Medium,SemiBold}.ttf>
# Needs fontTools with brotli (pip install fonttools brotli).
# Archivo (OFL 1.1, no Reserved Font Name) is cut to the axes the site uses (weight 400-800,
# width 75-100) and subset to Latin, keeping hinting and all layout features.
# IBM Plex Mono's licence reserves the name "Plex", so it is only converted to WOFF2, never subset.
# Also writes static TTFs for the build-time social previews (src/og-fonts): the preview renderer
# (satori) needs static TTF or OTF, not WOFF2 and not variable fonts.
set -euo pipefail
site="$(cd "$(dirname "$0")/.." && pwd)"
out="$site/public/fonts"
og="$site/src/og-fonts"
unicodes="U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+2009,U+200B,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2032-2033,U+2039-203A,U+20AC,U+20B9,U+2122,U+2190-2193,U+2212,U+2248,U+2260,U+2264-2265,U+2713,U+00B5,U+03A9,U+2126"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

python3 -m fontTools.varLib.instancer "${1:?Archivo variable font}" wght=400:800 wdth=75:100 -o "$tmp/archivo.ttf" -q
python3 -m fontTools.subset "$tmp/archivo.ttf" --unicodes="$unicodes" --layout-features='*' --flavor=woff2 --output-file="$out/archivo.woff2"

for w in Regular Medium SemiBold; do
  python3 -c "import sys; from fontTools.ttLib import TTFont; f = TTFont(sys.argv[1]); f.flavor = 'woff2'; f.save(sys.argv[2])" \
    "${2:?IBM Plex Mono folder}/IBMPlexMono-$w.ttf" "$out/ibm-plex-mono-$w.woff2"
done

mkdir -p "$og"
for spec in 400:100:Regular 800:75:Display; do
  IFS=: read -r wght wdth name <<<"$spec"
  python3 -m fontTools.varLib.instancer "$1" "wght=$wght" "wdth=$wdth" --static -o "$tmp/$name.ttf" -q
  python3 -m fontTools.subset "$tmp/$name.ttf" --unicodes="$unicodes" --layout-features='kern,liga' --output-file="$og/archivo-$name.ttf"
done
cp "$2/IBMPlexMono-Medium.ttf" "$og/"
cp "$out/OFL-archivo.txt" "$out/OFL-ibm-plex-mono.txt" "$og/"
ls -l "$out"/*.woff2 "$og"/*.ttf
