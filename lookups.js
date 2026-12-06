// Every program's lookups: the domain names programs on this PC asked Windows to resolve, and
// which program asked, read from Windows' DNS Client event log
// (Microsoft-Windows-DNS-Client/Operational). The log is off by default; turning it on takes
// one admin command (see README), after which any signed-in user can read it. Everything stays
// on this PC.
//
// Events used: 3006 "DNS query is called" and 3008 "DNS query is completed", logged in the
// process that asked (System/Execution ProcessID), with QueryName and, on 3008, QueryResults
// (the addresses it got back), so live connections can be named after what was looked up.
const { execFile } = require('child_process');
const path = require('path');

// commands by their full path in Windows' own folder, never looked up by name
const SYS32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');

const LOG = 'Microsoft-Windows-DNS-Client/Operational';
const POLL = 5000;
const FIRST = 3000; // events read on the first poll
const MAX_NAMES = 2500;
const MAX_IPS = 20000; // addresses remembered for naming connections, newest kept

let send = null;
let procName = () => null;
let allowed = () => true; // the boot screen's PROGRAM LOOKUPS switch
let status = 'starting';
let lastId = 0;
let events = 0;
let checked = 0;
let gen = 0; // bumped whenever the switch is off: a read that was under way is thrown away
let readOnce = false;
let skipToNow = false; // back on after being off: start from the newest event, skipping the gap
const MAX_IPS_PER_NAME = 64;
const names = new Map(); // name -> { name, count, pids: Map(pid -> n), ips: Set, last }
const pidNames = new Map(); // pid -> program name, kept after the program exits
let tasklistAt = 0;
const byIp = new Map(); // ip -> { name, t }: the latest name whose answer held it

const running = new Set(); // commands under way, ended when the app quits
function track(child) {
  running.add(child);
  child.on('exit', () => running.delete(child));
  return child;
}
function stop() {
  for (const c of running) c.kill();
}
function run(args) {
  return new Promise((resolve) => {
    track(execFile(path.join(SYS32, 'wevtutil.exe'), args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, out, errOut) => resolve({ err, out: String(out || ''), errOut: String(errOut || '') })));
  });
}

const xmlUnescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function parse(xml) {
  const out = [];
  for (const ev of xml.split('</Event>')) {
    const id = +(ev.match(/<EventID>(\d+)<\/EventID>/) || [])[1];
    if (id !== 3006 && id !== 3008) continue;
    const rec = +(ev.match(/<EventRecordID>(\d+)<\/EventRecordID>/) || [])[1];
    const pid = +(ev.match(/<Execution ProcessID=['"](\d+)/) || [])[1];
    const t = Date.parse((ev.match(/<TimeCreated SystemTime=['"]([^'"]+)/) || [])[1] || '') || Date.now();
    const data = {};
    for (const m of ev.matchAll(/<Data Name=['"](\w+)['"]>([^<]*)<\/Data>/g)) data[m[1]] = xmlUnescape(m[2]);
    const name = (data.QueryName || '').toLowerCase().replace(/\.$/, '');
    if (!name || !rec) continue;
    out.push({ id, rec, pid, t, name, results: data.QueryResults || '' });
  }
  return out.sort((a, b) => a.rec - b.rec);
}

function take(e) {
  lastId = Math.max(lastId, e.rec);
  // a name that isn't a domain (a bare machine name, a .local, a reverse lookup) isn't a building
  if (!e.name.includes('.') || /\.(local|lan|home|arpa|internal|localdomain)$/.test(e.name) || /^[\d.]+$/.test(e.name)) return;
  events++;
  let n = names.get(e.name);
  if (!n) {
    n = { name: e.name, count: 0, pids: new Map(), ips: new Set(), last: 0 };
    names.set(e.name, n);
  }
  if (e.id === 3006) {
    n.count++;
    n.pids.set(e.pid, (n.pids.get(e.pid) || 0) + 1);
    if (!pidNames.has(e.pid) && procName(e.pid)) pidNames.set(e.pid, procName(e.pid));
  }
  n.last = Math.max(n.last, e.t);
  for (const m of e.results.matchAll(/(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7})(?=;|$)/gi)) {
    if (n.ips.size < MAX_IPS_PER_NAME) n.ips.add(m[1]);
    byIp.delete(m[1]); // re-added as the newest
    byIp.set(m[1], { name: e.name, t: e.t });
    if (byIp.size > MAX_IPS) byIp.delete(byIp.keys().next().value);
  }
}

async function poll() {
  if (!allowed()) {
    status = 'switched off';
    return report();
  }
  if (status === 'switched off') checked = 0; // switched back on: check the log at once
  const g = gen;
  // whether the log is on: every minute while it is, every 30 s while it's off
  if (Date.now() - checked > (status === 'on' ? 60000 : 30000) || status === 'starting') {
    checked = Date.now();
    const gl = await run(['gl', LOG]);
    if (g !== gen) return;
    status = /enabled:\s*true/i.test(gl.out) ? 'on' : gl.out ? 'off' : 'unreadable';
  }
  if (status !== 'on') return report();
  if (skipToNow) {
    // only the newest event's number: what was looked up while the switch was off is never read
    const r = await run(['qe', LOG, '/q:*[System[(EventID=3006 or EventID=3008)]]', '/f:xml', '/rd:true', '/c:1']);
    if (g !== gen) return;
    if (r.err && !r.out) return report(); // couldn't read it: try again, never falling back to the old events
    lastId = parse(r.out)[0]?.rec || lastId; // an empty log has no gap to skip
    skipToNow = false;
    return report();
  }
  const args = lastId ? ['qe', LOG, `/q:*[System[(EventID=3006 or EventID=3008) and EventRecordID>${lastId}]]`, '/f:xml'] : ['qe', LOG, '/q:*[System[(EventID=3006 or EventID=3008)]]', '/f:xml', '/rd:true', `/c:${FIRST}`];
  const r = await run(args);
  if (g !== gen) return; // switched off while wevtutil ran
  readOnce = true;
  if (r.err && !r.out) {
    status = /access/i.test(r.errOut) ? 'unreadable' : status;
    console.log('[lookups]', r.errOut.trim().slice(0, 200));
    return report();
  }
  for (const e of parse(r.out)) take(e);
  await namePids();
  if (g !== gen) return;
  if (names.size > MAX_NAMES) {
    const old = [...names.values()].sort((a, b) => a.last - b.last).slice(0, names.size - MAX_NAMES);
    for (const n of old) names.delete(n.name);
  }
  report();
}

// programs that asked but aren't in the app's process list yet (it refreshes every 30 s)
async function namePids() {
  const missing = [...names.values()].some((n) => [...n.pids.keys()].some((p) => !pidNames.has(p)));
  if (!missing || Date.now() - tasklistAt < 5000) return;
  tasklistAt = Date.now();
  const out = await new Promise((resolve) => track(execFile(path.join(SYS32, 'tasklist.exe'), ['/fo', 'csv', '/nh'], { windowsHide: true }, (_e, o) => resolve(String(o || '')))));
  for (const line of out.split(/\r?\n/)) {
    const c = line.match(/"([^"]*)"/g);
    if (c && c.length > 1 && !pidNames.has(+c[1].slice(1, -1))) pidNames.set(+c[1].slice(1, -1), c[0].slice(1, -1).replace(/\.exe$/i, ''));
  }
}
function procsOf(n) {
  const out = {};
  for (const [pid, c] of n.pids) {
    const p = pidNames.get(pid) || `ended program (pid ${pid})`;
    out[p] = (out[p] || 0) + c;
  }
  return out;
}

function report() {
  send &&
    send({
      status,
      events,
      names: [...names.values()].map((n) => ({ name: n.name, count: n.count, procs: procsOf(n), ips: [...n.ips].slice(0, 8), last: n.last })),
    });
}

// the name a program looked up that answered with this address, if any
function nameFor(ip) {
  return byIp.get(String(ip).replace(/^::ffff:/i, ''))?.name || null;
}

// switched off: forget what was read; when it's back on, reading resumes from the newest event,
// so nothing looked up while it was off is read. (Only the very first read, after JACK IN, takes
// the newest events already in the log.)
function clear() {
  gen++;
  stop(); // a wevtutil or tasklist still running is ended
  names.clear();
  byIp.clear();
  if (readOnce) skipToNow = true;
  lastId = 0;
  events = 0;
}

function start({ onReport, procNameFor, enabled }) {
  send = onReport;
  procName = procNameFor;
  if (enabled) allowed = enabled;
  const loop = () => poll().catch((e) => console.log('[lookups]', e.message)).finally(() => setTimeout(loop, POLL));
  loop();
}

module.exports = { start, nameFor, parse, clear, stop };
