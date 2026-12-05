// IP address → the network (autonomous system) that announces it, and that network's owner.
// Source: data/ip2asn-combined.tsv.gz from https://iptoasn.com (start, end, AS number,
// country, owner text). Loaded once; every lookup happens on this PC.
const fs = require('fs');
const zlib = require('zlib');

let v4start = null; // Uint32Array, sorted
let v4end = null;
let v4info = null; // Int32Array → index into infos
// IPv6: only the top 64 bits are kept; routed prefixes are never longer than /64
let v6start = null; // BigUint64Array, sorted
let v6end = null;
let v6info = null;
const infos = []; // [asn, country, owner text]
const cache = new Map();
let loaded = false;

function ip4(s) {
  const p = s.split('.');
  if (p.length !== 4) return null;
  return ((+p[0] << 24) >>> 0) + (+p[1] << 16) + (+p[2] << 8) + +p[3];
}
function ip6(s) {
  s = s.replace(/%.*$/, '').toLowerCase();
  const m = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const v = ip4(m[1]);
    s = s.slice(0, -m[1].length) + (v >>> 16).toString(16) + ':' + (v & 0xffff).toString(16);
  }
  const [a, b] = s.split('::');
  const A = a ? a.split(':') : [];
  const B = b === undefined ? null : b ? b.split(':') : [];
  const parts = B ? [...A, ...new Array(Math.max(0, 8 - A.length - B.length)).fill('0'), ...B] : A;
  let v = 0n;
  for (const h of parts) v = (v << 16n) + BigInt(parseInt(h || '0', 16) || 0);
  return v;
}

// "CLOUDFLARENET - Cloudflare, Inc." → handle CLOUDFLARENET, org "Cloudflare, Inc."
function parseOwner(text) {
  const m = text.match(/^(\S+)\s+(?:-\s+)?(.*)$/);
  return m ? { handle: m[1], org: m[2] || m[1] } : { handle: text, org: text };
}

function load(file) {
  return new Promise((resolve) => {
    fs.readFile(file, (err, gz) => {
      if (err) {
        console.log('[asn] no table at', file);
        return resolve(false);
      }
      zlib.gunzip(gz, (err2, buf) => {
        if (err2) {
          console.log('[asn] could not read', file, err2.message);
          return resolve(false);
        }
        const keyIndex = new Map();
        const s4 = [];
        const e4 = [];
        const i4 = [];
        const rows6 = [];
        for (const line of buf.toString('utf8').split('\n')) {
          const p = line.split('\t');
          if (p.length < 5 || p[2] === '0') continue;
          const key = p[2] + '\t' + p[4];
          let i = keyIndex.get(key);
          if (i === undefined) {
            i = infos.length;
            infos.push([+p[2], p[3], p[4]]);
            keyIndex.set(key, i);
          }
          if (p[0].includes(':')) rows6.push([ip6(p[0]) >> 64n, ip6(p[1]) >> 64n, i]);
          else {
            s4.push(ip4(p[0]));
            e4.push(ip4(p[1]));
            i4.push(i);
          }
        }
        const order = s4.map((_, k) => k).sort((a, b) => s4[a] - s4[b]);
        v4start = Uint32Array.from(order, (k) => s4[k]);
        v4end = Uint32Array.from(order, (k) => e4[k]);
        v4info = Int32Array.from(order, (k) => i4[k]);
        rows6.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        v6start = BigUint64Array.from(rows6, (r) => r[0]);
        v6end = BigUint64Array.from(rows6, (r) => r[1]);
        v6info = Int32Array.from(rows6, (r) => r[2]);
        loaded = true;
        console.log(`[asn] ${v4start.length} IPv4 + ${v6start.length} IPv6 ranges, ${infos.length} networks`);
        resolve(true);
      });
    });
  });
}

function lookup(ip) {
  if (!loaded || !ip) return null;
  if (cache.has(ip)) return cache.get(ip);
  let info = null;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const v4 = mapped ? mapped[1] : /^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip : null;
  if (v4) {
    const x = ip4(v4);
    let lo = 0;
    let hi = v4start.length - 1;
    let k = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (v4start[mid] <= x) (k = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    if (k >= 0 && x <= v4end[k]) info = infos[v4info[k]];
  } else if (ip.includes(':')) {
    const x = ip6(ip) >> 64n;
    let lo = 0;
    let hi = v6start.length - 1;
    let k = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (v6start[mid] <= x) (k = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    if (k >= 0 && x <= v6end[k]) info = infos[v6info[k]];
  }
  const out = info && { asn: info[0], cc: info[1], name: info[2], ...parseOwner(info[2]) };
  cache.set(ip, out);
  return out;
}

module.exports = { load, lookup, isLoaded: () => loaded };
