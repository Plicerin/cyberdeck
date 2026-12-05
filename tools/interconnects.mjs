// Builds src/interconnects.json: which towers' networks connect to each other directly,
// from CAIDA's AS Relationships dataset (serial-2) and the IP table's network owners.
//
//   node tools/interconnects.mjs [data/<yyyymmdd>.as-rel2.txt.bz2]
//
// Each line of the CAIDA file is "<as1>|<as2>|<rel>|<source>": rel 0 = the two networks
// peer (exchange each other's traffic), rel -1 = as1 is as2's provider (sells it transit).
// Needs `bzip2` on PATH (Git for Windows ships one) or Python.
import fs from 'fs';
import zlib from 'zlib';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { networkOwner } from '../src/corps.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const relFile =
  process.argv[2] ||
  path.join(root, 'data', fs.readdirSync(path.join(root, 'data')).filter((f) => f.endsWith('.as-rel2.txt.bz2')).sort().pop());

// AS number → tower id, from the owner text of every network in the IP table
const asCorp = new Map();
const table = zlib.gunzipSync(fs.readFileSync(path.join(root, 'data', 'ip2asn-combined.tsv.gz'))).toString('utf8');
for (const line of table.split('\n')) {
  const p = line.split('\t');
  if (p.length < 5 || p[2] === '0' || asCorp.has(+p[2])) continue;
  const c = networkOwner(p[4]);
  asCorp.set(+p[2], c ? c.id : null);
}

let text;
try {
  text = execFileSync('bzip2', ['-dc', relFile], { maxBuffer: 1 << 28 }).toString('utf8');
} catch {
  text = execFileSync('python', ['-c', 'import bz2,sys; sys.stdout.buffer.write(bz2.open(sys.argv[1]).read())', relFile], { maxBuffer: 1 << 28 }).toString('utf8');
}

// tower pair → { peer: n, transit: n (a sells to b), transitBack: n (b sells to a) }
const pairs = new Map();
let lines = 0;
for (const line of text.split('\n')) {
  if (!line || line[0] === '#') continue;
  lines++;
  const [x, y, rel] = line.split('|');
  const a = asCorp.get(+x);
  const b = asCorp.get(+y);
  if (!a || !b || a === b) continue;
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const key = lo + '|' + hi;
  const e = pairs.get(key) || { a: lo, b: hi, peer: 0, aSellsB: 0, bSellsA: 0 };
  if (rel === '0') e.peer++;
  else if (a === lo) e.aSellsB++;
  else e.bSellsA++;
  pairs.set(key, e);
}

const date = (path.basename(relFile).match(/^(\d{4})(\d{2})(\d{2})/) || []).slice(1).join('-');
const out = {
  source: `CAIDA AS Relationships Dataset (serial-2), ${date}, https://www.caida.org/catalog/datasets/as-relationships/`,
  // [a, b, peer links, links where a is b's provider, links where b is a's provider]
  links: [...pairs.values()].sort((p, q) => (p.a + p.b < q.a + q.b ? -1 : 1)).map((e) => [e.a, e.b, e.peer, e.aSellsB, e.bSellsA]),
};
fs.writeFileSync(path.join(root, 'src', 'interconnects.json'), JSON.stringify(out, null, 0).replace(/\],\[/g, '],\n['));
const towers = new Set(out.links.flatMap((l) => [l[0], l[1]]));
console.log(`${lines} AS links read · ${out.links.length} tower pairs · ${towers.size} towers involved`);
