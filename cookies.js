// Who knows you: the cookie jars of this PC's browsers (Chrome, Edge, Brave and Firefox, every
// profile) and of CYBERDECK's own session, read locally. Nothing is sent anywhere.
//
// Only each cookie's domain, name and dates are read; values (and their encrypted copies) are
// never selected. Chrome, Edge and Brave lock their jar while running, so it can't be read then:
// the last summary read from each jar is kept in the app's data folder (cookie-scan/) and used until
// the next successful read. Delete that folder to forget them. Reading a jar means copying it
// (the browser locks the original); the copy goes in cookie-scan/tmp/ and is deleted as soon as
// it's read, and any copy a crash left behind is deleted at the next start. Firefox doesn't lock
// its jar, so it can be read while running: its write-ahead log (cookies.sqlite-wal, where the
// newest changes wait) is copied along with it, so the read includes them.
//
// Summary per source: for every registrable domain, how many cookies it holds, how many are
// long-lived identifiers (persistent for 30+ days), when the oldest was set and when one was
// last used; and for well-known tracking-code cookies that a site sets on its own domain on a
// company's behalf (Google Analytics' _ga, Meta Pixel's _fbp, …), the sites they sit on.
// Live: cookies set while CYBERDECK loads a page are tied to that page's site.
const fs = require('fs');
const os = require('os');
const path = require('path');

const LOCAL = process.env.LOCALAPPDATA || '';
const ROAMING = process.env.APPDATA || '';
const BROWSERS = [
  { name: 'Chrome', dir: path.join(LOCAL, 'Google', 'Chrome', 'User Data') },
  { name: 'Edge', dir: path.join(LOCAL, 'Microsoft', 'Edge', 'User Data') },
  { name: 'Brave', dir: path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data') },
];
// Firefox's folders: the usual install, and the Microsoft Store one (which keeps it in its package)
function firefoxRoots() {
  const roots = [path.join(ROAMING, 'Mozilla', 'Firefox')];
  try {
    const pk = path.join(LOCAL, 'Packages');
    for (const p of fs.readdirSync(pk)) if (/^Mozilla\.Firefox_/i.test(p)) roots.push(path.join(pk, p, 'LocalCache', 'Roaming', 'Mozilla', 'Firefox'));
  } catch {}
  return roots;
}
// Firefox's profiles under one root: { dir, name }. Each folder in Profiles/, and every profile
// profiles.ini lists, which can be anywhere (one made at a custom path, or moved); only its
// profile names and paths are read.
function firefoxProfiles(root) {
  const out = [];
  try {
    let cur = null;
    for (const line of fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8').split(/\r?\n/)) {
      const sec = line.match(/^\s*\[(.*)\]\s*$/);
      if (sec) {
        cur = /^Profile\d+$/i.test(sec[1]) ? {} : null;
        if (cur) out.push(cur);
        continue;
      }
      const kv = cur && line.match(/^\s*(Name|Path|IsRelative)\s*=\s*(.*?)\s*$/i);
      if (kv) cur[kv[1].toLowerCase()] = kv[2];
    }
  } catch {} // no profiles.ini: the Profiles folder alone
  const listed = out
    .filter((p) => p.path)
    .map((p) => ({ dir: p.isrelative === '0' ? path.resolve(p.path) : path.resolve(root, p.path), name: p.name || '' }));
  let folders = [];
  try {
    folders = fs.readdirSync(path.join(root, 'Profiles')).map((f) => ({ dir: path.join(root, 'Profiles', f), name: '' }));
  } catch {}
  const seen = new Set();
  return [...listed, ...folders].filter((p) => {
    const k = p.dir.toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
}
// tracking-code cookies set on the visited site's own domain, by the company whose code it is
const PIXELS = [
  [/^_ga(_|$)/, 'Google Analytics'],
  [/^_gid$/, 'Google Analytics'],
  [/^_gcl_(au|aw|dc)$/, 'Google Ads'],
  [/^_fb[pc]$/, 'Meta Pixel'],
  [/^_uet(vid|sid)$/, 'Microsoft Advertising'],
  [/^_cl(ck|sk)$/, 'Microsoft Clarity'],
  [/^_ttp$/, 'TikTok Pixel'],
  [/^_rdt_uuid$/, 'Reddit Pixel'],
  [/^_pin_unauth$/, 'Pinterest Tag'],
  [/^_scid$/, 'Snap Pixel'],
  [/^_hjSessionUser_/, 'Hotjar'],
  [/^ajs_anonymous_id$/, 'Segment'],
];
const ID_DAYS = 30;
const SLD = /\.(co|com|net|org|gov|edu|ac|ne|or|go)\.[a-z]{2}$/;
const reg = (host) => {
  const h = String(host || '').replace(/^\./, '').toLowerCase();
  if (/^[\d.]+$/.test(h) || h.includes(':')) return h;
  return h.split('.').slice(SLD.test(h) ? -3 : -2).join('.');
};
const pixelOf = (name) => PIXELS.find(([re]) => re.test(name))?.[1] || null;

let cacheDir = null;
let tmpDir = null; // the jar copies, only while each is read
let send = null;
let ses = null;
let sources = []; // { key, browser, profile, status, at, cookies, domains, pixels }
const seen = new Map(); // live: cookie domain → Set(site it was set on)
let currentSite = () => null;
let enabled = false; // the boot screen's COOKIE JARS switch

// one jar's rows → { cookies, domains: { d: [n, ids, oldest, last] }, pixels: { name: [sites] } }
function summarise(rows) {
  const domains = {};
  const pixels = {};
  for (const r of rows) {
    const d = reg(r.host);
    if (!d) continue;
    const e = (domains[d] ||= [0, 0, Infinity, 0]);
    e[0]++;
    if (r.e > 0 && r.e - r.c >= ID_DAYS * 86400) e[1]++;
    if (r.c > 0) e[2] = Math.min(e[2], r.c);
    e[3] = Math.max(e[3], r.a || 0);
    const p = pixelOf(r.name);
    if (p) (pixels[p] ||= new Set()).add(d);
  }
  for (const d in domains) if (domains[d][2] === Infinity) domains[d][2] = 0;
  for (const p in pixels) pixels[p] = [...pixels[p]].sort();
  return { cookies: rows.length, domains, pixels };
}

// copy a jar (and, for Firefox, its write-ahead log) into tmpDir, read it with `sql`, delete the copies
function readCopy(file, sql, withWal) {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = path.join(tmpDir, `cyberdeck-jar-${process.pid}-${Date.now()}.db`);
  try {
    fs.copyFileSync(file, tmp); // throws while the browser holds the jar
    // the log holds the newest changes; the copy is opened writable so SQLite can apply them
    if (withWal && fs.existsSync(file + '-wal')) fs.copyFileSync(file + '-wal', tmp + '-wal');
    const db = new DatabaseSync(tmp, { readOnly: !withWal });
    const rows = db.prepare(sql).all();
    db.close();
    return rows;
  } finally {
    for (const f of [tmp, tmp + '-wal', tmp + '-shm', tmp + '-journal']) fs.rmSync(f, { force: true });
  }
}

// Chromium: dates are microseconds since 1601; as seconds since 1970 (0 for a session cookie's expiry)
const readJar = (file) =>
  readCopy(
    file,
    `SELECT host_key AS host, name,
       creation_utc / 1000000 - 11644473600 AS c,
       last_access_utc / 1000000 - 11644473600 AS a,
       CASE WHEN expires_utc > 0 THEN expires_utc / 1000000 - 11644473600 ELSE 0 END AS e
     FROM cookies`,
    false
  );

// Firefox: created and last used are microseconds since 1970; expiry is seconds (milliseconds in
// newer versions, told apart by size)
const readFirefoxJar = (file) =>
  readCopy(
    file,
    `SELECT host, name,
       creationTime / 1000000 AS c,
       lastAccessed / 1000000 AS a,
       CASE WHEN expiry > 100000000000 THEN expiry / 1000 WHEN expiry > 0 THEN expiry ELSE 0 END AS e
     FROM moz_cookies`,
    true
  );

// delete jar copies a crash or a killed process left behind (here, and in the system temp folder
// where older versions put them); a copy younger than a minute may still be being read
function sweepJarCopies() {
  for (const dir of [tmpDir, os.tmpdir()]) {
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => /^cyberdeck-jar-.*\.db(-journal|-wal|-shm)?$/.test(f));
    } catch {}
    for (const f of files) {
      try {
        const p = path.join(dir, f);
        if (Date.now() - fs.statSync(p).mtimeMs > 60000) fs.rmSync(p, { force: true });
      } catch {}
    }
  }
}

function cacheFile(key) {
  return path.join(cacheDir, key.replace(/[^\w.-]+/g, '_') + '.json');
}

// every jar on this PC: { key, browser, profile, file, read }
function findJars() {
  const jars = [];
  for (const b of BROWSERS) {
    let profiles = [];
    try {
      profiles = fs.readdirSync(b.dir).filter((p) => p === 'Default' || /^Profile \d+$/.test(p));
    } catch {
      continue; // not installed
    }
    for (const profile of profiles) {
      const file = [path.join(b.dir, profile, 'Network', 'Cookies'), path.join(b.dir, profile, 'Cookies')].find((f) => fs.existsSync(f));
      if (file) jars.push({ key: `${b.name} ${profile}`, browser: b.name, profile, file, read: readJar });
    }
  }
  // a Firefox profile goes by its name in profiles.ini, else by its folder's, which is
  // "<random>.<name>" (e.g. "x1y2z3.default-release")
  for (const root of firefoxRoots()) {
    for (const { dir, name } of firefoxProfiles(root)) {
      const file = path.join(dir, 'cookies.sqlite');
      if (!fs.existsSync(file)) continue;
      const folder = path.basename(dir);
      let profile = name || folder.replace(/^[^.]*\./, '') || folder;
      if (jars.some((j) => j.key === `Firefox ${profile}`)) profile = folder;
      if (jars.some((j) => j.key === `Firefox ${profile}`)) profile = dir;
      jars.push({ key: `Firefox ${profile}`, browser: 'Firefox', profile, file, read: readFirefoxJar });
    }
  }
  return jars;
}

function scanBrowsers() {
  const out = [];
  for (const { key, browser, profile, file, read } of findJars()) {
    try {
      const s = { key, browser, profile, status: 'read', at: Date.now(), ...summarise(read(file)) };
      fs.writeFileSync(cacheFile(key), JSON.stringify(s));
      out.push(s);
    } catch (e) {
      let old = null;
      try {
        old = JSON.parse(fs.readFileSync(cacheFile(key), 'utf8'));
      } catch {}
      const locked = /EBUSY|EPERM|being used|resource busy/i.test(e.message);
      if (!locked) console.log('[cookies]', key, e.message);
      out.push(old ? { ...old, status: locked ? 'locked, earlier read' : 'unreadable, earlier read' } : { key, browser, profile, status: locked ? 'locked (close it and press K)' : 'unreadable', at: 0, cookies: 0, domains: {}, pixels: {} });
    }
  }
  return out;
}

async function scanOwn() {
  const list = await ses.cookies.get({});
  const now = Date.now() / 1000;
  // Electron doesn't expose creation or last-use dates: an identifier is one with 30+ days left
  const s = summarise(list.map((c) => ({ host: c.domain, name: c.name, c: now, a: 0, e: c.expirationDate || 0 })));
  for (const d in s.domains) s.domains[d][2] = 0; // unknown
  return { key: 'CYBERDECK', browser: 'CYBERDECK', profile: '', status: 'read', at: Date.now(), ...s };
}

async function scan() {
  prepare();
  sources = scanBrowsers();
  try {
    sources.push(await scanOwn());
  } catch (e) {
    console.log('[cookies] own jar', e.message);
  }
  report();
  return sources.map(({ key, status, cookies, at }) => ({ key, status, cookies, at }));
}

function report() {
  send &&
    send({
      sources: sources.map(({ key, browser, status, cookies, at, domains, pixels }) => ({ key, browser, status, cookies, at, domains, pixels })),
      seen: Object.fromEntries([...seen].map(([d, s]) => [d, [...s]])),
    });
}

// live: a cookie CYBERDECK's browser receives belongs to the page being loaded
let liveTimer = null;
function watch() {
  ses.cookies.on('changed', (_e, cookie, cause, removed) => {
    if (removed || !enabled) return;
    const site = currentSite();
    const d = reg(cookie.domain);
    if (!site || !d || reg(site) === d) return;
    const s = seen.get(d) || seen.set(d, new Set()).get(d);
    if (s.has(reg(site))) return;
    s.add(reg(site));
    clearTimeout(liveTimer);
    liveTimer = setTimeout(report, 1500);
  });
}

function start({ session, dataDir, onReport, siteNow }) {
  ses = session;
  send = onReport;
  currentSite = siteNow;
  cacheDir = path.join(dataDir, 'cookie-scan');
  tmpDir = path.join(cacheDir, 'tmp');
  watch();
}

// its folders, and tidying up old jar copies: only once a scan is run (after JACK IN, switch on)
let prepared = false;
function prepare() {
  if (prepared) return;
  prepared = true;
  fs.mkdirSync(tmpDir, { recursive: true });
  sweepJarCopies();
}

function setEnabled(on) {
  enabled = !!on;
}

// switched off: drop what was read from the jars from the city (the summaries on disk stay)
function clear() {
  sources = [];
  seen.clear();
  report();
}

// forget: delete the summaries kept on disk too; returns how many were deleted
function forget() {
  let n = 0;
  try {
    for (const f of fs.readdirSync(cacheDir)) {
      if (!f.endsWith('.json')) continue;
      fs.rmSync(path.join(cacheDir, f), { force: true });
      n++;
    }
  } catch {}
  sweepJarCopies();
  clear();
  return n;
}

module.exports = { start, scan, summarise, reg, setEnabled, clear, forget };
