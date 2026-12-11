// Builds globe/satellites.json, the communication satellites the globe view draws, from CelesTrak's
// GP orbital elements in data/satellites/<group>.csv (one CSV per group, downloaded once from
// https://celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=csv; CelesTrak asks for no
// more than one download per update, every 2 hours). The globe moves each satellite along its
// orbit from these elements (src/globe-fx.js): a snapshot, so the farther from its epoch, the
// further a low satellite drifts from where it really is.
//
//   node tools/satellites.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GROUPS = [
  { file: 'starlink', id: 'starlink', name: 'STARLINK', operator: 'SpaceX', color: '#d8f6ff' },
  { file: 'oneweb', id: 'oneweb', name: 'ONEWEB', operator: 'Eutelsat OneWeb', color: '#ff8a3d' },
  { file: 'kuiper', id: 'kuiper', name: 'KUIPER', operator: 'Amazon', color: '#4f8bff' },
  { file: 'iridium-NEXT', id: 'iridium', name: 'IRIDIUM', operator: 'Iridium', color: '#ff4fd8' },
  { file: 'geo', id: 'geo', name: 'GEOSTATIONARY', operator: 'various', color: '#f2f2a0' },
];

// a CSV line (CelesTrak's names may be quoted)
function cells(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === ',' && !q) out.push(cur), (cur = '');
    else cur += ch;
  }
  out.push(cur);
  return out;
}
const round = (v, d) => +(+v).toFixed(d);

const sats = [];
const groups = [];
let newest = 0;
const seen = new Set();
for (const [gi, g] of GROUPS.entries()) {
  const file = path.join(root, 'data', 'satellites', `${g.file}.csv`);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  const head = cells(lines[0]);
  const col = (k) => {
    const i = head.indexOf(k);
    if (i < 0) throw new Error(`${g.file}.csv has no ${k} column`);
    return i;
  };
  const c = Object.fromEntries(['OBJECT_NAME', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'NORAD_CAT_ID', 'MEAN_MOTION_DOT', 'OBJECT_ID'].map((k) => [k, col(k)]));
  let n = 0;
  for (const line of lines.slice(1)) {
    const r = cells(line);
    const norad = +r[c.NORAD_CAT_ID];
    if (seen.has(norad)) continue; // a satellite in two groups is drawn once, in the first
    const mm = +r[c.MEAN_MOTION];
    if (!(mm > 0)) continue;
    seen.add(norad);
    const epoch = Date.parse(r[c.EPOCH] + 'Z');
    newest = Math.max(newest, epoch);
    sats.push([
      gi,
      r[c.OBJECT_NAME].trim(),
      norad,
      r[c.OBJECT_ID],
      epoch,
      round(mm, 8), // revolutions a day
      round(r[c.ECCENTRICITY], 7),
      round(r[c.INCLINATION], 4), // degrees
      round(r[c.RA_OF_ASC_NODE], 4),
      round(r[c.ARG_OF_PERICENTER], 4),
      round(r[c.MEAN_ANOMALY], 4),
      +(+r[c.MEAN_MOTION_DOT]).toPrecision(5), // half the first derivative of the mean motion, revolutions a day²
    ]);
    n++;
  }
  groups.push({ id: g.id, name: g.name, operator: g.operator, color: g.color, count: n });
  console.log(`${g.name}: ${n}`);
}
const out = {
  source: 'CelesTrak GP data (celestrak.org), from Space-Track',
  snapshot: new Date(newest).toISOString().slice(0, 10),
  fields: ['group', 'name', 'norad', 'intlDesignator', 'epochMs', 'meanMotionRevPerDay', 'eccentricity', 'inclinationDeg', 'raanDeg', 'argPerigeeDeg', 'meanAnomalyDeg', 'meanMotionDot'],
  groups,
  sats,
};
const dest = path.join(root, 'globe', 'satellites.json');
fs.writeFileSync(dest, JSON.stringify(out));
console.log(`${sats.length} satellites, elements up to ${out.snapshot} → globe/satellites.json (${(fs.statSync(dest).size / 1e6).toFixed(2)} MB)`);
