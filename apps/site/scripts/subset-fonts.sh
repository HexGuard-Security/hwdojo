#!/usr/bin/env bash
# Rebuilds the self-hosted font subsets (spec #95) from the upstream variable fonts:
#   apps/site/scripts/subset-fonts.sh <AtkinsonHyperlegibleNext[wght].ttf> <AtkinsonHyperlegibleMono[wght].ttf>
# Upstream: github.com/googlefonts/atkinson-hyperlegible-next and …-next-mono (OFL 1.1, no Reserved
# Font Name, so the family names stay). Needs fontTools with brotli (pip install fonttools brotli).
# Keeps hinting and all layout features: stripping them made small text render unevenly.
# Also writes static Regular and Bold TTFs for the build-time social previews (src/og-fonts): the
# preview renderer (satori) needs static TTF or OTF, not WOFF2 and not variable fonts.
set -euo pipefail
out="$(cd "$(dirname "$0")/.." && pwd)/public/fonts"
unicodes="U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+2009,U+200B,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2032-2033,U+2039-203A,U+20AC,U+20B9,U+2122,U+2190-2193,U+2212,U+2248,U+2260,U+2264-2265,U+2713,U+00B5,U+03A9,U+2126"
python3 -m fontTools.subset "${1:?text font}" --unicodes="$unicodes" --layout-features='*' --flavor=woff2 --output-file="$out/hwdojo-text.woff2"
python3 -m fontTools.subset "${2:?mono font}" --unicodes="$unicodes" --layout-features='*' --flavor=woff2 --output-file="$out/hwdojo-mono.woff2"
og="$(cd "$(dirname "$0")/.." && pwd)/src/og-fonts"
mkdir -p "$og"
for w in 400:Regular 700:Bold; do
  tmp="$(mktemp --suffix=.ttf)"
  python3 -m fontTools.varLib.instancer "$1" "wght=${w%%:*}" --static -o "$tmp"
  python3 -m fontTools.subset "$tmp" --unicodes="$unicodes" --layout-features='kern,liga' --output-file="$og/hwdojo-text-${w##*:}.ttf"
  rm -f "$tmp"
done
cp "$out/OFL-atkinson-hyperlegible-next.txt" "$og/"
ls -l "$out"/*.woff2 "$og"/*.ttf
