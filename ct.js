// New certificates: the public Certificate Transparency logs, where every publicly trusted
// TLS certificate is recorded the moment it is issued (browsers refuse certificates that are
// not). Each one is a site proving who it is: a new site, a new subdomain or, most often, a
// renewal; the logs cannot tell which.
//
// Reads Let's Encrypt's Sycamore log, which takes certificates from every authority. Logs are
// sharded by expiry date, so the shard is the one that holds certificates expiring ~60 days
// from now, where ordinary certificates issued today land (looked up in Chrome's log list each
// time the feed starts). That shard grows by ~250 certificates a second, too much to fetch
// whole (~145 KB/s), so it is sampled: every 12 s the newest complete tile (256 entries, the
// last second or so of issuance) is fetched and its certificates are spread over the next
// 12 s. About 12 KB/s (tiles are gzipped); the reported rate is the whole log's.
//
// Every second it reports the certificates due for display: names (SAN DNS entries), issuing
// authority and time. A certificate for bare IP addresses is looked up in the iptoasn table to
// find the network that owns the address. Duplicates (a precertificate and its final
// certificate) are dropped by issuer + serial number.
const { X509Certificate } = require('crypto');
const fs = require('fs');
const path = require('path');
const asn = require('./asn');

const LOG_LIST = 'https://www.gstatic.com/ct/log_list/v3/log_list.json';
const OPERATOR = /let's encrypt/i;
const LOG_NAME = /sycamore/i;
const AHEAD = 60; // days: pick the shard holding certificates that expire this far from now
const HEADERS = { 'user-agent': 'cyberdeck' };
const POLL = 12; // seconds between samples

let enabled = false;
let send = null;
let timer = null;
let polling = false;
let status = 'off';
let log = null; // { name, url }
let lastPoll = 0;
let lastTile = -1;
let lastSize = 0; // the log's size at the previous poll, for its growth rate
let lastSizeAt = 0;
let logRate = 0; // entries a second, whole log
let bytes = 0; // since start
let fails = 0;
const totals = { certs: 0, dupes: 0, names: 0, sampled: 0 };
const queue = []; // { at (ms, when to show), t, names, ... } in show order
const seen = new Map(); // issuer|serial → t, for deduplication

// tile index → path: 1234567 → x001/x234/567
function tilePath(n) {
  const s = String(n);
  const g = s.padStart(3 * Math.ceil(s.length / 3), '0').match(/.../g);
  return g.map((x, i) => (i < g.length - 1 ? 'x' : '') + x).join('/');
}

// TileLeaf entries (static-ct-api): timestamp, type, then the certificate (x509) or the
// precertificate (after the TBS certificate and extensions), then the chain fingerprints.
function parseTile(buf) {
  const out = [];
  let o = 0;
  while (o + 10 <= buf.length) {
    const t = Number(buf.readBigUInt64BE(o));
    const type = buf.readUInt16BE(o + 8);
    o += 10;
    let der;
    if (type === 0) {
      const l = buf.readUIntBE(o, 3);
      der = buf.subarray(o + 3, o + 3 + l);
      o += 3 + l;
      o += 2 + buf.readUInt16BE(o); // extensions
      o += 2 + buf.readUInt16BE(o); // chain
    } else {
      o += 32; // issuer key hash
      o += 3 + buf.readUIntBE(o, 3); // TBS certificate
      o += 2 + buf.readUInt16BE(o); // extensions
      const l = buf.readUIntBE(o, 3);
      der = buf.subarray(o + 3, o + 3 + l);
      o += 3 + l;
      o += 2 + buf.readUInt16BE(o); // chain
    }
    out.push({ t, pre: type === 1, der });
  }
  return out;
}

function toCert(e) {
  let c;
  try {
    c = new X509Certificate(e.der);
  } catch {
    return null;
  }
  const key = c.issuer + '|' + c.serialNumber;
  if (seen.has(key)) {
    totals.dupes++;
    return null;
  }
  seen.set(key, e.t);
  const san = c.subjectAltName || '';
  const names = [];
  const ipList = [];
  for (const part of san.split(', ')) {
    if (part.startsWith('DNS:')) names.push(part.slice(4).toLowerCase());
    else if (part.startsWith('IP Address:')) ipList.push(part.slice(11));
  }
  const ips = ipList.length;
  // an address-only certificate: which network owns the address
  let net = null;
  if (!names.length && ips) {
    const as = asn.lookup(ipList[0]);
    if (as) net = { asn: as.asn, tower: towerOf.get(as.asn) || null, label: `${as.name.includes(' - ') ? as.name.split(' - ').pop() : as.org} (AS${as.asn})` };
  }
  if (!names.length && !ips) {
    const cn = /(?:^|\n)CN=([^\n]+)/.exec(c.subject);
    if (cn) names.push(cn[1].toLowerCase());
  }
  const o = /(?:^|\n)O=([^\n]+)/.exec(c.issuer);
  const cn = /(?:^|\n)CN=([^\n]+)/.exec(c.issuer);
  return { t: e.t, names: names.slice(0, 8), count: names.length, ips, ip: ipList[0] || null, net, ca: (o ? o[1] : cn ? cn[1] : 'unknown').replace(/\\,/g, ','), pre: e.pre };
}

// switched off: whatever is downloading stops (the controller stays aborted until it's back on)
let stop = new AbortController();
async function get(url) {
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.any([AbortSignal.timeout(20000), stop.signal]) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const len = +r.headers.get('content-length') || 0;
  const body = Buffer.from(await r.arrayBuffer());
  bytes += len || body.length; // bytes on the wire (gzipped when the server compresses)
  return body;
}

// The Sycamore shard for certificates expiring AHEAD days from now, from Chrome's log list.
async function pickLog() {
  const list = JSON.parse((await get(LOG_LIST)).toString());
  const when = Date.now() + AHEAD * 864e5;
  for (const op of list.operators) {
    if (!OPERATOR.test(op.name)) continue;
    for (const l of [...(op.tiled_logs || []), ...(op.logs || [])]) {
      const ti = l.temporal_interval;
      const state = Object.keys(l.state || {})[0];
      const url = l.monitoring_url;
      if (!url || !LOG_NAME.test(l.description) || !ti || !['usable', 'qualified'].includes(state)) continue;
      if (Date.parse(ti.start_inclusive) <= when && when < Date.parse(ti.end_exclusive)) return { name: l.description, url: url.endsWith('/') ? url : url + '/' };
    }
  }
  throw new Error('no current Sycamore shard in the log list');
}

async function poll() {
  if (polling || !enabled) return;
  polling = true;
  lastPoll = Date.now();
  try {
    if (!log) log = await pickLog();
    const size = +(await get(log.url + 'checkpoint')).toString().split('\n')[1];
    const now = Date.now();
    if (lastSize && size > lastSize) {
      const r = (size - lastSize) / ((now - lastSizeAt) / 1000);
      logRate = logRate ? logRate * 0.6 + r * 0.4 : r;
    }
    lastSize = size;
    lastSizeAt = now;
    const tile = Math.floor(size / 256) - 1; // the newest complete tile
    if (!enabled) return void (polling = false);
    if (tile > lastTile) {
      lastTile = tile;
      const certs = parseTile(await get(log.url + 'tile/data/' + tilePath(tile)))
        .map(toCert)
        .filter(Boolean)
        .sort((a, b) => a.t - b.t);
      totals.sampled += 256;
      // spread the sample over the time until the next one
      const start = Math.max(now, queue.length ? queue[queue.length - 1].at : 0);
      certs.forEach((c, i) => queue.push({ ...c, at: start + (i * POLL * 1000) / certs.length }));
      totals.certs += certs.length;
    }
    fails = 0;
    status = 'live';
  } catch (e) {
    if (!enabled) return void (polling = false); // stopped by the switch, not a failure
    console.log('[ct]', e.message);
    fails++;
    status = 'retrying';
    if (fails >= 3) log = null; // look the shard up again
  }
  polling = false;
  if (queue.length > 3000) queue.splice(0, queue.length - 3000);
}

// asn → tower id, for address-only certificates
let towerOf = new Map();
function loadTowers() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'src', 'towerasns.json'), 'utf8'));
    towerOf = new Map(Object.entries(j.towers).flatMap(([id, list]) => list.map((a) => [a, id])));
  } catch (e) {
    console.log('[ct] no tower networks:', e.message);
  }
}

function report(due) {
  send &&
    send({
      status,
      log: log?.name || '',
      logRate: Math.round(logRate), // certificates a second, whole log
      sample: logRate ? Math.max(1, Math.round((logRate * POLL) / 256)) : 0, // 1 in N shown
      rate: due.length,
      totals,
      bytes,
      certs: due.map(({ t, names, count, ips, ip, net, ca, pre }) => ({ t, names, count, ips, ip, net, ca, pre })),
    });
}

function tick() {
  if (!enabled) return;
  const now = Date.now();
  // sample every 12 s; back off to a few minutes while the log keeps failing
  if (now - lastPoll > (fails ? Math.min(240, POLL * 2 ** fails) : POLL) * 1000) poll();
  const due = [];
  while (queue.length && queue[0].at <= now) due.push(queue.shift());
  for (const c of due) totals.names += c.count;
  for (const [k, t] of seen) {
    if (now - t < 15 * 60 * 1000) break; // insertion order ≈ time order
    seen.delete(k);
  }
  report(due);
}

function setEnabled(on) {
  enabled = on;
  if (on) {
    if (stop.signal.aborted) stop = new AbortController();
    if (status === 'off') status = 'connecting';
    lastPoll = 0;
  } else {
    stop.abort();
    status = 'off';
    queue.length = 0;
    log = null; // look the shard up again next time
    lastTile = -1;
    lastSize = 0;
    report([]);
  }
}

function start(onReport) {
  send = onReport;
  loadTowers();
  if (!timer) timer = setInterval(tick, 1000);
}

module.exports = { start, setEnabled, isEnabled: () => enabled, parseTile, tilePath };
