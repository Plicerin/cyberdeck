// Builds the city-level IP location index used by geo.js from DB-IP's free "IP to City Lite"
// table (data/geo/dbip-city-lite-YYYY-MM.csv.gz, CC BY 4.0, https://db-ip.com).
//
//   node tools/geo.mjs
//
// Output (data/geo/):
//   cities.tsv      city <tab> region <tab> country <tab> lat <tab> lon, one place per line
//   city-index.bin  "GEO1", n4, n6, then (8-byte aligned) Uint32 v4 start/end/city,
//                   BigUint64 v6 start/end (top 64 bits)/Uint32 city
// Neighbouring ranges in the same place are merged.
import fs from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import path from 'node:path';

const dir = path.join(import.meta.dirname, '..', 'data', 'geo');
const src = fs.readdirSync(dir).filter((f) => /^dbip-city-lite-.*\.csv\.gz$/.test(f)).sort().pop();
if (!src) throw new Error('no dbip-city-lite-*.csv.gz in data/geo');

const ip4 = (s) => s.split('.').reduce((a, b) => a * 256 + +b, 0);
function ip6top(s) {
  let [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const parts = tail !== undefined ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  let x = 0n;
  for (let i = 0; i < 4; i++) x = (x << 16n) | BigInt(parseInt(parts[i] || '0', 16));
  return x;
}
// a CSV line: quoted fields may hold commas
function fields(line) {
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

const cities = [];
const cityIdx = new Map();
const v4 = { s: [], e: [], c: [] };
const v6 = { s: [], e: [], c: [] };
const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, src)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
let rows = 0;
for await (const line of rl) {
  const [a, b, , cc, region, city, lat, lon] = fields(line);
  rows++;
  if (cc === 'ZZ') continue;
  const key = `${city}|${region}|${cc}|${lat}|${lon}`;
  let c = cityIdx.get(key);
  if (c === undefined) {
    c = cities.length;
    cities.push([city, region, cc, +lat, +lon]);
    cityIdx.set(key, c);
  }
  if (a.includes(':')) {
    const s = ip6top(a);
    const e = ip6top(b);
    const n = v6.s.length;
    if (n && v6.c[n - 1] === c && v6.e[n - 1] + 1n >= s) v6.e[n - 1] = e > v6.e[n - 1] ? e : v6.e[n - 1];
    else if (n && v6.e[n - 1] >= s) continue; // finer than /64: the first place wins
    else v6.s.push(s), v6.e.push(e), v6.c.push(c);
  } else {
    const s = ip4(a);
    const e = ip4(b);
    const n = v4.s.length;
    if (n && v4.c[n - 1] === c && v4.e[n - 1] + 1 === s) v4.e[n - 1] = e;
    else v4.s.push(s), v4.e.push(e), v4.c.push(c);
  }
}

const n4 = v4.s.length;
const n6 = v6.s.length;
const align = (x) => (x + 7) & ~7;
const o4 = 16;
const o6 = align(o4 + n4 * 12);
const total = o6 + n6 * 20;
const buf = Buffer.alloc(total);
buf.write('GEO1', 0);
buf.writeUInt32LE(n4, 4);
buf.writeUInt32LE(n6, 8);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + total);
new Uint32Array(ab, o4, n4).set(v4.s);
new Uint32Array(ab, o4 + n4 * 4, n4).set(v4.e);
new Uint32Array(ab, o4 + n4 * 8, n4).set(v4.c);
new BigUint64Array(ab, o6, n6).set(v6.s);
new BigUint64Array(ab, o6 + n6 * 8, n6).set(v6.e);
new Uint32Array(ab, o6 + n6 * 16, n6).set(v6.c);
fs.writeFileSync(path.join(dir, 'city-index.bin'), Buffer.from(ab));
fs.writeFileSync(path.join(dir, 'cities.tsv'), cities.map((c) => c.map((v) => String(v).replace(/[\t\n]/g, ' ')).join('\t')).join('\n') + '\n');
console.log(`${src}: ${rows} rows → ${n4} IPv4 + ${n6} IPv6 ranges, ${cities.length} places, ${(total / 1e6).toFixed(1)} MB index`);
