// IP address → the place it is in: city, region, country and coordinates. Source: DB-IP's free
// "IP to City Lite" table (https://db-ip.com, CC BY 4.0), indexed by `node tools/geo.mjs` into
// data/geo/. Loaded once; every lookup happens on this PC.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'data', 'geo');
let v4s, v4e, v4c, v6s, v6e, v6c, names, lineAt;
let loaded = false;
const cache = new Map();

function load() {
  if (loaded) return true;
  try {
    const buf = fs.readFileSync(path.join(DIR, 'city-index.bin'));
    if (buf.toString('latin1', 0, 4) !== 'GEO1') throw new Error('bad index');
    // use the file's bytes in place (a big read is never pooled, so it starts 8-byte aligned)
    const ab = buf.byteOffset % 8 ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) : buf.buffer;
    const base = buf.byteOffset % 8 ? 0 : buf.byteOffset;
    const n4 = buf.readUInt32LE(4);
    const n6 = buf.readUInt32LE(8);
    const o4 = base + 16;
    const o6 = base + ((16 + n4 * 12 + 7) & ~7);
    v4s = new Uint32Array(ab, o4, n4);
    v4e = new Uint32Array(ab, o4 + n4 * 4, n4);
    v4c = new Uint32Array(ab, o4 + n4 * 8, n4);
    v6s = new BigUint64Array(ab, o6, n6);
    v6e = new BigUint64Array(ab, o6 + n6 * 8, n6);
    v6c = new Uint32Array(ab, o6 + n6 * 16, n6);
    // places stay one string; a line is split only when looked up
    names = fs.readFileSync(path.join(DIR, 'cities.tsv'), 'utf8');
    const at = [0];
    for (let i = names.indexOf('\n'); i >= 0; i = names.indexOf('\n', i + 1)) at.push(i + 1);
    lineAt = Uint32Array.from(at);
    loaded = true;
  } catch (e) {
    console.log('[geo] city index not loaded (run node tools/geo.mjs):', e.message);
  }
  return loaded;
}

function find(starts, ends, x) {
  let lo = 0;
  let hi = starts.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= x) (k = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return k >= 0 && x <= ends[k] ? k : -1;
}
function ip6top(s) {
  let [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const parts = tail !== undefined ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  let x = 0n;
  for (let i = 0; i < 4; i++) x = (x << 16n) | BigInt(parseInt(parts[i] || '0', 16));
  return x;
}

// → { city, region, cc, lat, lon } or null
function lookup(ip) {
  if (!ip || !load()) return null;
  ip = ip.replace(/^\[|\]$/g, '');
  if (cache.has(ip)) return cache.get(ip);
  let c = -1;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const v4 = mapped ? mapped[1] : /^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip : null;
  if (v4) {
    const k = find(v4s, v4e, v4.split('.').reduce((a, b) => a * 256 + +b, 0));
    if (k >= 0) c = v4c[k];
  } else if (ip.includes(':')) {
    const k = find(v6s, v6e, ip6top(ip));
    if (k >= 0) c = v6c[k];
  }
  const p = c >= 0 ? names.slice(lineAt[c], lineAt[c + 1] - 1).split('\t') : null;
  const out = p && { city: p[0], region: p[1], cc: p[2], lat: +p[3], lon: +p[4] };
  cache.set(ip, out);
  return out;
}

module.exports = { load, lookup, isLoaded: () => loaded };
