// Builds src/skyline.json: the top sites (Tranco ranking) with their owners (DuckDuckGo
// Tracker Radar entity map), and every owner's domains, for the skyline and owner labels.
//
//   node tools/skyline.mjs [data/tranco-<id>-top<N>.csv] [data/tracker-radar-entity_map.json]
//
// Output (licensed CC BY-NC-SA 4.0, as the Tracker Radar data it contains):
//   sites:    [domain, owner index or -1] in rank order (rank = position + 1)
//   owners:   [name, tower id or null, "domain domain …"]   (only owners with a ranked
//             site or at least two domains)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CORPS, networkOwner } from '../src/corps.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const trancoFile = process.argv[2] || path.join(dataDir, fs.readdirSync(dataDir).filter((f) => /^tranco-.*\.csv$/.test(f)).sort().pop());
const entityFile = process.argv[3] || path.join(dataDir, 'tracker-radar-entity_map.json');

const entities = JSON.parse(fs.readFileSync(entityFile, 'utf8'));
const corpDomain = new Map();
for (const c of CORPS) for (const d of c.domains) corpDomain.set(d, c.id);

// Corrections where the entity map's names are out of date and would match the wrong tower:
// Yahoo was sold by Verizon in 2021 (the map still calls it "Verizon Media"), Adevinta is no
// longer eBay's (it keeps "eBay Classifieds" among its aliases), and the Marxist Internet
// Archive is not the Internet Archive.
const OVERRIDES = {
  'Yahoo Inc.': { name: 'Yahoo', tower: null },
  'Adevinta ASA': { tower: null },
  'Marxist Internet Archive': { tower: null },
};

// owner → tower: the same owner-name rules as the networks, tried on every name the owner goes by
const towerOf = (key, e) => {
  if (OVERRIDES[key] && 'tower' in OVERRIDES[key]) return OVERRIDES[key].tower;
  for (const name of [key, e.displayName, ...(e.aliases || [])]) {
    const c = name && networkOwner(name);
    if (c) return c.id;
  }
  return null;
};

const domainOwner = new Map(); // domain → entity key
for (const [key, e] of Object.entries(entities)) for (const d of e.properties || []) domainOwner.set(d, key);

const ranked = fs
  .readFileSync(trancoFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => l.split(',')[1].trim().toLowerCase());

const keep = new Map(); // entity key → output index
const owners = [];
const ownerIndex = (key) => {
  if (!keep.has(key)) {
    const e = entities[key];
    keep.set(key, owners.length);
    owners.push([OVERRIDES[key]?.name || e.displayName || key, towerOf(key, e), (e.properties || []).join(' ')]);
  }
  return keep.get(key);
};
const sites = ranked.map((d) => {
  const key = domainOwner.get(d);
  return [d, key ? ownerIndex(key) : -1];
});
for (const [key, e] of Object.entries(entities)) if ((e.properties || []).length >= 2) ownerIndex(key);

const id = (path.basename(trancoFile).match(/tranco-([A-Z0-9]+)/) || [])[1] || '?';
const out = {
  source: {
    ranking: `Tranco list ${id} (https://tranco-list.eu/list/${id}), top ${ranked.length}`,
    owners: 'DuckDuckGo Tracker Radar entity map (https://github.com/duckduckgo/tracker-radar), CC BY-NC-SA 4.0',
  },
  sites,
  owners,
};
fs.writeFileSync(path.join(root, 'src', 'skyline.json'), JSON.stringify(out));

// report: towers matched, biggest owners among the ranked sites
const perTower = {};
const perOwner = {};
for (const [d, o] of sites) {
  const t = o >= 0 ? owners[o][1] : corpDomain.get(d);
  if (t) perTower[t] = (perTower[t] || 0) + 1;
  else if (o >= 0) perOwner[owners[o][0]] = (perOwner[owners[o][0]] || 0) + 1;
}
const top = (m, n) => Object.entries(m).sort((p, q) => q[1] - p[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(', ');
console.log(`${sites.length} sites · ${sites.filter((s) => s[1] >= 0).length} with a known owner · ${owners.length} owners kept · ${(fs.statSync(path.join(root, 'src', 'skyline.json')).size / 1e6).toFixed(2)} MB`);
console.log('ranked sites per tower:', top(perTower, 40));
console.log('biggest other owners:', top(perOwner, 30));
console.log('owners matched to towers:', owners.filter((o) => o[1]).map((o) => `${o[0]}→${o[1]}`).join(' | '));
