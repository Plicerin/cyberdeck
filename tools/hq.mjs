// The downtown companies' head offices, for the globe view: src/hq.json (bundled into the app).
//
//   node tools/hq.mjs --fetch   one query to Wikidata (headquarters location, P159) → data/hq/wikidata.json
//   node tools/hq.mjs           packs data/hq/wikidata.json → src/hq.json
//
// Companies are found by their official website (P856), in its usual spellings. Where the site the
// city uses for a company is a product's (facebook.com for Meta, tiktok.com for ByteDance…), SITES
// gives the company's own. The place is the headquarters statement's own coordinates if it has
// them, else the coordinates of the place it names (usually the city). Wikidata is CC0.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CORPS } from '../src/corps.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(root, 'data', 'hq', 'wikidata.json');
const OUT = path.join(root, 'src', 'hq.json');

// the company's own site, where the city's is a product's or a page's
const SITES = {
  google: ['abc.xyz', 'google.com'],
  meta: ['meta.com', 'about.meta.com', 'facebook.com'],
  bytedance: ['bytedance.com'],
  xai: ['x.ai'],
  comcast: ['comcastcorporation.com', 'corporate.comcast.com', 'comcast.com'],
  valve: ['valvesoftware.com'],
  wikimedia: ['wikimediafoundation.org'],
  wbd: ['wbd.com'],
  kuaishou: ['kuaishou.com', 'ir.kuaishou.com'],
  exxon: ['exxonmobil.com', 'corporate.exxonmobil.com'],
  pg: ['pg.com', 'us.pg.com'],
  grubhub: ['grubhub.com'],
  archive: ['archive.org'],
  itch: ['itch.io', 'itchcorp.com'],
  jpmorgan: ['jpmorganchase.com'],
  berkshire: ['berkshirehathaway.com'],
  mozilla: ['mozilla.org', 'foundation.mozilla.org'],
  zoom: ['zoom.com', 'zoom.us'],
  aramco: ['aramco.com', 'saudiaramco.com'],
  visa: ['visa.com', 'usa.visa.com', 'corporate.visa.com'],
  netflix: ['netflix.com', 'about.netflix.com'],
};
const hostOf = (u) => new URL(u).hostname.replace(/^www\./, '');
const domainsFor = (c) => SITES[c.id] || [hostOf(c.site)];
const variants = (d) => ['http', 'https'].flatMap((s) => ['', 'www.'].flatMap((w) => ['', '/'].map((t) => `${s}://${w}${d}${t}`)));

if (process.argv.includes('--fetch')) {
  const values = [...new Set(CORPS.flatMap((c) => domainsFor(c).flatMap(variants)))].map((u) => `<${u}>`).join(' ');
  const query = `
SELECT ?item ?itemLabel ?links ?site ?hq ?hqLabel ?rank ?hqCoord ?qualCoord ?admLabel ?admCoord ?countryLabel WHERE {
  VALUES ?site { ${values} }
  ?item wdt:P856 ?site .
  OPTIONAL { ?item wikibase:sitelinks ?links }
  OPTIONAL {
    ?item p:P159 ?st . ?st ps:P159 ?hq . ?st wikibase:rank ?rank .
    FILTER NOT EXISTS { ?st pq:P582 [] }
    OPTIONAL { ?st pq:P625 ?qualCoord }
    OPTIONAL { ?hq wdt:P625 ?hqCoord }
    OPTIONAL { ?hq wdt:P131 ?adm . ?adm wdt:P625 ?admCoord }
    OPTIONAL { ?hq wdt:P17 ?country }
  }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;
  const res = await fetch('https://query.wikidata.org/sparql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/sparql-results+json',
      'User-Agent': 'CYBERDECK-build-tools/0.3 (https://github.com/Plicerin/cyberdeck)',
    },
    body: new URLSearchParams({ query }),
  });
  if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
  const json = await res.json();
  fs.mkdirSync(path.dirname(RAW), { recursive: true });
  fs.writeFileSync(RAW, JSON.stringify({ fetched: new Date().toISOString().slice(0, 10), query, results: json.results.bindings }, null, 1));
  console.log(`${json.results.bindings.length} rows → ${path.relative(root, RAW)}`);
  process.exit(0);
}

const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
const point = (wkt) => {
  const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(wkt || '');
  return m ? { lon: +m[1], lat: +m[2] } : null;
};
const v = (b, k) => b[k]?.value;
// a registered office in a tax haven isn't where a company is run (Tencent lists Grand Cayman as well as Shenzhen)
const OFFSHORE = /^(Cayman Islands|British Virgin Islands|Bermuda)$/;
// (a place can have more than one country: Grand Cayman is in both the Cayman Islands and the UK)
const offshore = new Set(raw.results.filter((b) => OFFSHORE.test(v(b, 'countryLabel') || '')).map((b) => v(b, 'hq')));
// items reviewed by hand that share a company's site but aren't the company
const REJECT = new Set([
  'Q47015540', // "MULLEOR", matched by kuaishou.com
  'Q112243311', // unnamed, in Luxembourg, matched by paypal.com (PayPal's European arm, not PayPal)
]);
const out = {};
const missing = [];
for (const c of CORPS) {
  const doms = domainsFor(c);
  // rows for this company's sites, the first listed domain first
  const rows = raw.results
    .filter((b) => doms.includes(hostOf(v(b, 'site'))))
    .sort((a, b) => doms.indexOf(hostOf(v(a, 'site'))) - doms.indexOf(hostOf(v(b, 'site'))));
  // a site is often shared by a company with its products and subsidiaries: the company is the best
  // known (the most Wikipedia articles) of those that give a headquarters, on its first listed site
  const where = (r) => (offshore.has(v(r, 'hq')) ? null : point(v(r, 'qualCoord')) || point(v(r, 'hqCoord')) || point(v(r, 'admCoord')));
  const qid = (r) => v(r, 'item').replace('http://www.wikidata.org/entity/', '');
  const placed = rows.filter((r) => where(r) && !REJECT.has(qid(r)));
  let best = null;
  for (const d of doms) {
    for (const r of placed) if (hostOf(v(r, 'site')) === d && (!best || +v(r, 'links') > +v(best, 'links'))) best = r;
    if (best) break;
  }
  const mine = best ? placed.filter((r) => v(r, 'item') === v(best, 'item')) : [];
  // its preferred headquarters if it marks one, at the building's own coordinates if given
  const score = (r) => (v(r, 'rank')?.endsWith('PreferredRank') ? 4 : 0) + (point(v(r, 'qualCoord')) ? 2 : 0) + (point(v(r, 'hqCoord')) ? 1 : 0);
  const b = mine.sort((x, y) => score(y) - score(x))[0];
  if (!b) {
    missing.push(`${c.id} (${!rows.length ? 'not found' : !rows.some((r) => v(r, 'hq') && !REJECT.has(qid(r))) ? 'no headquarters given' : 'no place for its headquarters'})`);
    continue;
  }
  const p = where(b);
  const hqLabel = v(b, 'hqLabel');
  out[c.id] = {
    lat: +p.lat.toFixed(4),
    lon: +p.lon.toFixed(4),
    // the place's name; a building without coordinates of its own is placed at its city
    place: point(v(b, 'qualCoord')) || point(v(b, 'hqCoord')) ? hqLabel : `${hqLabel}, ${v(b, 'admLabel')}`,
    country: v(b, 'countryLabel') || '',
    item: v(b, 'item').replace('http://www.wikidata.org/entity/', ''),
    itemName: v(b, 'itemLabel'),
    exact: !!point(v(b, 'qualCoord')), // the building's own coordinates, not just its city's
  };
}
fs.writeFileSync(OUT, JSON.stringify({ source: `Wikidata (CC0), headquarters location (P159), fetched ${raw.fetched}`, hq: out }, null, 1) + '\n');
console.log(`${Object.keys(out).length} of ${CORPS.length} head offices → ${path.relative(root, OUT)}`);
if (missing.length) console.log('missing:', missing.join(', '));
