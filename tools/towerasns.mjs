// Builds src/towerasns.json: every autonomous system (network number) each tower's company
// owns, found by matching the owner names in the iptoasn table against the same NETWORKS
// rules the city uses for delivery lines. The live routing feed subscribes to these.
//
//   node tools/towerasns.mjs [data/ip2asn-combined.tsv.gz]
//
// Output: { source, towers: { towerId: [asn, …] } }
import fs from 'fs';
import zlib from 'zlib';
import path from 'path';
import { fileURLToPath } from 'url';
import { networkOwner } from '../src/corps.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] || path.join(root, 'data', 'ip2asn-combined.tsv.gz');

const owners = new Map(); // asn → owner text
for (const line of zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n')) {
  const p = line.split('\t');
  if (p.length < 5 || p[2] === '0') continue;
  owners.set(+p[2], p[4]);
}

const towers = {};
for (const [asn, text] of owners) {
  const c = networkOwner(text);
  if (c) (towers[c.id] ||= []).push(asn);
}
for (const id in towers) towers[id].sort((a, b) => a - b);

fs.writeFileSync(
  path.join(root, 'src', 'towerasns.json'),
  JSON.stringify({ source: 'iptoasn.com ip2asn-combined (AS owner names), matched with the NETWORKS rules in src/corps.js', towers }),
);
const total = Object.values(towers).reduce((n, l) => n + l.length, 0);
console.log(`${Object.keys(towers).length} towers, ${total} networks`);
console.log(
  Object.entries(towers)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([id, l]) => `${id} ${l.length}`)
    .join(', '),
);
