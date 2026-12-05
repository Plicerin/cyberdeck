// Live routing: the internet's real-time BGP updates from RIPE NCC's RIS Live service
// (https://ris-live.ripe.net), as seen by one route collector.
//
// Subscribes to (a) every route announcement whose origin is one of the towers' own networks
// (src/towerasns.json) and (b) every withdrawal. A withdrawal carries no AS path, so its prefix
// is looked up in the iptoasn table to find the network that normally announces it.
//
// Every second it reports per-tower counts, a few recent updates, the overall rate and any
// withdrawal bursts: a network losing many prefixes, each withdrawn by several of the
// collector's peers, within a minute, far above its usual rate. A burst can be an outage, a
// maintenance window or a routing change; RIS cannot tell which, so it is called a burst.
//
// About 20–25 KB/s from one collector (the full feed from all collectors is ~1.9 MB/s).
const fs = require('fs');
const path = require('path');
const asn = require('./asn');

const URL = 'wss://ris-live.ripe.net/v1/ws/?client=cyberdeck';
const HOST = 'rrc00'; // RIPE's multihop collector, peers all over the world
const WINDOW = 60; // seconds of withdrawals kept for burst detection
const WIDE = 3; // a prefix counts as widely withdrawn when this many peers withdraw it
const WARMUP = 120; // seconds before bursts are judged (the baseline needs data)
const COOLDOWN = 300; // seconds between alerts for the same network

let towerOf = new Map(); // asn → tower id
let ws = null;
let enabled = false;
let send = null;
let timer = null;
let retry = 0;
let reconnectTimer = null;
let connectedAt = 0;
let status = 'off';
const totals = { msgs: 0, ann: 0, wd: 0 };
let second = { msgs: 0, ann: 0, wd: 0, towers: {} };
const recent = {}; // tower id → last few updates
const windows = new Map(); // network key → { prefixes: Map(prefix → Map(peer → t)), base, last, label, tower }
const alerts = [];

function loadTowers() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'src', 'towerasns.json'), 'utf8'));
    towerOf = new Map();
    for (const [id, list] of Object.entries(j.towers)) for (const a of list) towerOf.set(a, id);
  } catch (e) {
    console.log('[ris] no tower network list', e.message);
  }
}

const now = () => Date.now() / 1000;
const bump = (id, k, n) => {
  const t = (second.towers[id] ||= { ann: 0, wd: 0 });
  t[k] += n;
};
const remember = (id, u) => {
  const l = (recent[id] ||= []);
  l.unshift(u);
  if (l.length > 6) l.length = 6;
};

function onMessage(d) {
  totals.msgs++;
  second.msgs++;
  const p = d.path || [];
  let origin = p[p.length - 1];
  if (Array.isArray(origin)) origin = origin[0]; // AS_SET
  const t = now();
  for (const a of d.announcements || []) {
    const n = a.prefixes.length;
    totals.ann += n;
    second.ann += n;
    const id = towerOf.get(origin);
    if (!id) continue;
    bump(id, 'ann', n);
    remember(id, { t: d.timestamp, kind: 'A', prefix: a.prefixes[0], more: n - 1, path: p.join(' '), peer: d.peer_asn });
  }
  for (const prefix of d.withdrawals || []) {
    totals.wd++;
    second.wd++;
    const as = asn.lookup(prefix.split('/')[0]);
    if (!as) continue;
    const id = towerOf.get(as.asn);
    if (id) {
      bump(id, 'wd', 1);
      remember(id, { t: d.timestamp, kind: 'W', prefix, peer: d.peer_asn, asn: as.asn });
    }
    const key = id || 'AS' + as.asn;
    let w = windows.get(key);
    if (!w) windows.set(key, (w = { prefixes: new Map(), base: 0, last: -1e9, label: id ? null : `${as.name.includes(' - ') ? as.name.split(' - ').pop() : as.org} (AS${as.asn})`, tower: id || null, asn: as.asn }));
    let peers = w.prefixes.get(prefix);
    if (!peers) w.prefixes.set(prefix, (peers = new Map()));
    peers.set(d.peer, t);
  }
}

// once a second: prune the windows, update each network's baseline, raise burst alerts
function judge() {
  const t = now();
  const out = [];
  for (const [key, w] of windows) {
    let wide = 0;
    for (const [prefix, peers] of w.prefixes) {
      for (const [peer, at] of peers) if (t - at > WINDOW) peers.delete(peer);
      if (!peers.size) w.prefixes.delete(prefix);
      else if (peers.size >= WIDE) wide++;
    }
    // baseline: average of the widely-withdrawn count (over about 10 minutes)
    const min = w.tower ? 10 : 25;
    const hot = t - connectedAt > WARMUP && wide >= Math.max(min, 4 * w.base) && t - w.last > COOLDOWN;
    // a running mean at first, so a busy network's usual level is known by the end of warm-up
    w.n = (w.n || 0) + 1;
    w.base += (wide - w.base) / Math.min(600, w.n);
    if (hot) {
      w.last = t;
      const a = { t, key, tower: w.tower, label: w.label, asn: w.asn, prefixes: wide, total: w.prefixes.size, base: +w.base.toFixed(1) };
      alerts.unshift(a);
      if (alerts.length > 30) alerts.length = 30;
      out.push(a);
    }
    if (!w.prefixes.size && w.base < 0.05 && !w.tower) windows.delete(key);
  }
  return out;
}

function tick() {
  const fresh = status === 'live' ? judge() : [];
  if (send)
    send({
      status,
      host: HOST,
      rate: { msgs: second.msgs, ann: second.ann, wd: second.wd },
      totals,
      towers: second.towers,
      recent,
      alerts: fresh,
      // towers currently in a burst window (alerted in the last 2 minutes)
      hot: alerts.filter((a) => now() - a.t < 120 && a.tower).map((a) => a.tower),
    });
  second = { msgs: 0, ann: 0, wd: 0, towers: {} };
}

function connect() {
  clearTimeout(reconnectTimer);
  if (!enabled) return;
  status = 'connecting';
  const sock = new WebSocket(URL);
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    retry = 0;
    status = 'live';
    connectedAt = now();
    const sub = (data) => sock.send(JSON.stringify({ type: 'ris_subscribe', data: { type: 'UPDATE', host: HOST, ...data } }));
    for (const a of towerOf.keys()) sub({ require: 'announcements', path: `${a}$` });
    sub({ require: 'withdrawals' });
  };
  sock.onmessage = (m) => {
    if (ws !== sock) return;
    let j;
    try {
      j = JSON.parse(m.data);
    } catch {
      return;
    }
    if (j.type === 'ris_message') onMessage(j.data);
    else if (j.type === 'ris_error') console.log('[ris] error', JSON.stringify(j.data).slice(0, 200));
  };
  sock.onerror = () => {};
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    if (!enabled) return;
    status = 'reconnecting';
    retry = Math.min(retry + 1, 6);
    reconnectTimer = setTimeout(connect, 2000 * 2 ** retry); // 4 s … 2 min
  };
}

function setEnabled(on) {
  enabled = on;
  if (on) {
    if (!ws) connect();
  } else {
    clearTimeout(reconnectTimer);
    if (ws) {
      const s = ws;
      ws = null;
      s.close();
    }
    status = 'off';
  }
}

function start(onReport) {
  send = onReport;
  loadTowers();
  if (!timer) timer = setInterval(tick, 1000);
}

module.exports = { start, setEnabled, alerts: () => alerts, isEnabled: () => enabled };
