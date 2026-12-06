/**
 * Builds apps/site/src/data/world-map.json for the admin Overview's map (#282): every country
 * from Natural Earth 1:110m (world-atlas), projected once with Equal Earth into a 960-wide SVG
 * view box, keyed by the ISO 3166-1 alpha-2 code Cloudflare sends as CF-IPCountry. Antarctica is
 * left out. The page draws these paths as they are, with no map library at runtime.
 *
 * Run from a scratch directory with the generator's packages:
 *   npm install world-atlas@2.0.2 topojson-client@3.1.0 d3-geo@3.1.1 i18n-iso-countries@7.14.0
 *   node <repo>/ops/world-map/build.mjs <repo>/apps/site/src/data/world-map.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { geoEqualEarth, geoPath } from 'd3-geo';
import countries from 'i18n-iso-countries';
import { feature } from 'topojson-client';

const require = createRequire(`${process.cwd()}/`);
const topo = JSON.parse(readFileSync(require.resolve('world-atlas/countries-110m.json'), 'utf8'));
const all = feature(topo, topo.objects.countries).features.filter((f) => f.id !== '010');
const W = 960;
const H = 470;
const projection = geoEqualEarth().fitExtent([[4, 4], [W - 4, H - 4]], { type: 'FeatureCollection', features: all });
const path = geoPath(projection);
// One decimal is plenty at this size, and keeps the file small.
const round = (d) => d.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10));

const out = [];
for (const f of all) {
  // Kosovo and Northern Cyprus have no numeric code in the atlas; Kosovo is XK to Cloudflare.
  const code = f.id ? countries.numericToAlpha2(f.id) : f.properties.name === 'Kosovo' ? 'XK' : null;
  const d = path(f);
  if (!code || !d) continue;
  out.push({ id: code, d: round(d) });
}
out.sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(process.argv[2], `${JSON.stringify({ width: W, height: H, countries: out })}\n`);
console.log(`${out.length} countries, ${Math.round(JSON.stringify(out).length / 1024)} KB`);
