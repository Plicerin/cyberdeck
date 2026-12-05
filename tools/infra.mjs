// Builds src/infra.json: the physical internet under and over the city.
//
//   Exchanges (IXPs): CAIDA's IXP dataset (data/ixps/, from PeeringDB, Hurricane Electric and
//   PCH), with each exchange's member networks matched to the towers through
//   src/towerasns.json. An exchange without its own coordinates is placed at the median of
//   its data centres. The biggest exchanges that at least 3 towers belong to are kept.
//
//   Undersea cables: TeleGeography's Submarine Cable Map (data/cables/): routes, landing
//   points, and each cable's owners, length and ready-for-service year. Owners are matched to
//   towers by exact owner name (CABLE_OWNERS).
//
//   node tools/infra.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (...p) => path.join(root, ...p);
const jsonl = (f) =>
  fs
    .readFileSync(P('data', 'ixps', f), 'utf8')
    .split('\n')
    .filter((l) => l && l[0] !== '#')
    .map((l) => JSON.parse(l));
const MAX_IX = 36;
const MIN_TOWERS = 3;
// cable owner names (as the cable map spells them) that are towers
const CABLE_OWNERS = { Google: 'google', Meta: 'meta', 'AT&T': 'att', Verizon: 'verizon', Microsoft: 'microsoft', 'Amazon Web Services': 'amazon' };
const cableOwner = (o) => CABLE_OWNERS[o] || null;

// ---------------- exchanges
const towerOf = new Map();
for (const [id, list] of Object.entries(JSON.parse(fs.readFileSync(P('src', 'towerasns.json'), 'utf8')).towers)) for (const a of list) towerOf.set(a, id);
const ixs = jsonl('ixs_202611.jsonl');
const fac = new Map(jsonl('facilities_202611.jsonl').map((f) => [f.fac_id, f]));
const facOf = new Map();
for (const r of jsonl('ix-facilities_202611.jsonl')) (facOf.get(r.ix_id) || facOf.set(r.ix_id, []).get(r.ix_id)).push(fac.get(r.fac_id));
const members = new Map();
for (const r of jsonl('ix-asns_202611.jsonl')) (members.get(r.ix_id) || members.set(r.ix_id, new Set()).get(r.ix_id)).add(r.asn);
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
let list = [];
for (const x of ixs) {
  const asns = members.get(x.ix_id) || new Set();
  const towers = [...new Set([...asns].map((a) => towerOf.get(a)).filter(Boolean))].sort();
  let lat = x.latitude;
  let lon = x.longitude;
  let city = x.city;
  if (lat == null) {
    const fs_ = (facOf.get(x.ix_id) || []).filter((f) => f && f.latitude != null);
    if (fs_.length) {
      lat = median(fs_.map((f) => f.latitude));
      lon = median(fs_.map((f) => f.longitude));
      // named after its data centre nearest that point
      const near = fs_.filter((f) => f.city).sort((a, b) => Math.hypot(a.latitude - lat, a.longitude - lon) - Math.hypot(b.latitude - lat, b.longitude - lon))[0];
      if (near) city = near.city;
    }
  }
  if (lat == null || towers.length < MIN_TOWERS) continue;
  list.push({ id: x.ix_id, name: x.name.replace(/\s+/g, ' ').trim(), city: city || '', country: x.country || '', lat: +lat.toFixed(3), lon: +lon.toFixed(3), members: asns.size, towers, url: x.url || '' });
}
list.sort((a, b) => b.members - a.members);
// how many exchanges (all of them, not only the ones drawn) each tower's networks are in
const towerIx = {};
for (const x of ixs) for (const t of new Set([...(members.get(x.ix_id) || [])].map((a) => towerOf.get(a)).filter(Boolean))) towerIx[t] = (towerIx[t] || 0) + 1;
// the same exchange listed twice (e.g. "SIX" and "Seattle Internet Exchange"): same place, same towers
const keep = [];
for (const x of list) {
  const twin = keep.find((k) => Math.hypot(k.lat - x.lat, k.lon - x.lon) < 0.3 && x.towers.filter((t) => k.towers.includes(t)).length / Math.max(x.towers.length, k.towers.length) > 0.75);
  if (twin) {
    console.log(`  twin: ${x.name} (${x.members}) ≈ ${twin.name} (${twin.members})`);
    continue;
  }
  keep.push(x);
  if (keep.length >= MAX_IX) break;
}

// ---------------- cables
const geo = JSON.parse(fs.readFileSync(P('data', 'cables', 'cable-geo.json'), 'utf8'));
const lands = JSON.parse(fs.readFileSync(P('data', 'cables', 'landing-point-geo.json'), 'utf8'));
// Douglas–Peucker in degrees, then rounded to 0.01°
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let worst = 0;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    const d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / L;
    if (d > worst) (worst = d), (at = i);
  }
  if (worst <= tol) return [a, b];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}
const round = (p) => [+p[0].toFixed(2), +p[1].toFixed(2)];
const cables = new Map();
let points = 0;
for (const f of geo.features) {
  const id = f.properties.id;
  let c = cables.get(id);
  if (!c) {
    let info = {};
    try {
      info = JSON.parse(fs.readFileSync(P('data', 'cables', 'cable', id + '.json'), 'utf8'));
    } catch {}
    const owners = (info.owners || '').split(',').map((s) => s.trim()).filter(Boolean);
    const towers = [...new Set(owners.map(cableOwner).filter(Boolean))];
    c = { id, name: f.properties.name, len: info.length || '', rfs: info.rfs_year || null, planned: !!(info.is_planned ?? (info.rfs_year && info.rfs_year > 2026)), owners: owners.length, towers, ownerList: (info.owners || '').trim(), lines: [] };
    cables.set(id, c);
  }
  const multi = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
  for (const line of multi) {
    const s = simplify(line, 0.12).map(round);
    if (s.length >= 2) {
      c.lines.push(s);
      points += s.length;
    }
  }
}
const landings = lands.features.map((f) => round(f.geometry.coordinates));

const out = {
  source: {
    exchanges: 'CAIDA IXPs dataset 2026-11 (from PeeringDB, Hurricane Electric, PCH), https://catalog.caida.org/dataset/ixps, CAIDA Acceptable Use Agreement',
    cables: 'TeleGeography Submarine Cable Map, https://www.submarinecablemap.com',
  },
  exchanges: keep,
  towerIx,
  cables: [...cables.values()],
  landings,
};
fs.writeFileSync(P('src', 'infra.json'), JSON.stringify(out));
console.log(`exchanges: ${keep.length} of ${list.length} with ${MIN_TOWERS}+ towers`);
for (const x of keep) console.log(`  ${x.members} ${x.name} · ${x.city} ${x.country} · ${x.lat},${x.lon} · ${x.towers.length} towers`);
const owned = out.cables.filter((c) => c.towers.length);
console.log(`cables: ${out.cables.length}, ${points} points, ${landings.length} landing points, ${owned.length} owned by towers`);
const per = {};
for (const c of owned) for (const t of c.towers) per[t] = (per[t] || 0) + 1;
console.log('  ', Object.entries(per).sort((a, b) => b[1] - a[1]).map((e) => e.join(':')).join(' '));
console.log(`wrote src/infra.json (${(fs.statSync(P('src', 'infra.json')).size / 1024).toFixed(0)} KB)`);
