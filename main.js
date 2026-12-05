// CYBERDECK — main process.
// A hidden "probe" window loads real web pages; an extraction script reads their
// structure, and the renderer turns that structure into a 3D data city.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns').promises;
const { execFile } = require('child_process');
const asn = require('./asn');

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const SHOT = process.argv.includes('--shot');
const START_URL = arg('url') || 'https://en.wikipedia.org/wiki/Johnny_Mnemonic_(film)';
const PARTITION = 'persist:cyberdeck';
// Test runs: `--user-data=<folder>` keeps everything the app stores (settings, switches, cookie-jar
// summaries, its browsing profile, logos) in that folder instead of the usual one.
if (arg('user-data')) app.setPath('userData', path.resolve(arg('user-data')));

// FORGET STORED DATA clears CYBERDECK's browsing profile at once, but Chromium keeps a few files
// that can't be cleared while the profile is open (its script cache, its list of servers). So
// forgetting also leaves this marker, and the whole profile folder is deleted here at the next
// start, before anything opens it.
const FORGET_MARK = path.join(app.getPath('userData'), 'forget-profile');
if (fs.existsSync(FORGET_MARK)) {
  try {
    fs.rmSync(path.join(app.getPath('userData'), 'Partitions', 'cyberdeck'), { recursive: true, force: true });
    fs.rmSync(FORGET_MARK, { force: true });
    console.log('[forget] browsing profile folder deleted');
  } catch (e) {
    console.log('[forget] profile folder not deleted:', e.message);
  }
}

// A server that asks for a client certificate (the ones Windows keeps for work, school or device
// sign-in) gets none. Electron would otherwise hand over the first one, without asking, both from
// the hidden page window and from the app's own image and logo downloads.
app.on('select-client-certificate', (e, _wc, _url, _list, cb) => {
  e.preventDefault();
  cb();
});

// Test runs: keep rendering even when the window is covered by other windows.
if (SHOT) {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
}

let win = null;
let probe = null;
let reqBatch = []; // browser requests (and their sizes) waiting to go to the renderer
// Who owns each server's network: looked up in the local IP table. Requests that finish
// before the table has loaded are looked up once it has.
let asnBacklog = [];
asn.load(path.join(__dirname, 'data', 'ip2asn-combined.tsv.gz')).then((ok) => {
  if (ok) for (const r of asnBacklog) {
    const as = asn.lookup(r.ip);
    if (as) reqBatch.push({ host: r.host, ip: r.ip, as, asOnly: true });
  }
  asnBacklog = null;
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// this PC, the home network, link-local, a VPN's carrier-grade range (100.64/10), private IPv6
const isPrivate = (ip) =>
  /^(10\.|127\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|fe80:|f[cd][0-9a-f]{2}:)/i.test(ip);
// keep a Map or Set to its newest `max` entries (both iterate oldest first)
function trimTo(m, max) {
  let extra = m.size - max;
  if (extra <= 0) return;
  for (const k of m.keys()) {
    if (extra-- <= 0) break;
    m.delete(k);
  }
}

// Live routing (RIPE RIS Live BGP updates); the renderer turns it on or off (B key).
const ris = require('./ris');
ris.start((report) => win && !win.isDestroyed() && win.webContents.send('net:routes', report));
ipcMain.on('routes:enable', (_e, on) => ris.setEnabled(!!on));
const ct = require('./ct');
ct.start((report) => win && !win.isDestroyed() && win.webContents.send('net:certs', report));
ipcMain.on('certs:enable', (_e, on) => ct.setEnabled(!!on));
const cookies = require('./cookies');
const geo = require('./geo'); // IP → city (DB-IP Lite), loaded on first use
const lookups = require('./lookups'); // every program's DNS lookups (Windows DNS Client log)
ipcMain.handle('cookies:scan', async () => {
  await switchesArrived;
  if (!SW.cookies) return [{ key: 'COOKIE JARS', status: 'switched off on the boot screen', cookies: 0 }];
  return cookies.scan();
});

// ---------------------------------------------------------------- switches
// What CYBERDECK may read on this PC and send out, chosen on the boot screen. Nothing here starts
// until the renderer sends them (when you click JACK IN), and each one is checked again every
// time it runs, so turning one off mid-session stops it at once.
const SW = { pc: false, lookups: false, cookies: false, rdns: false, traces: false, logos: false };
let switchesIn;
const switchesArrived = new Promise((r) => (switchesIn = r));
ipcMain.handle('deck:switches', (_e, s) => {
  if (!s || typeof s !== 'object') return SW;
  const was = { ...SW };
  for (const k of Object.keys(SW)) SW[k] = s[k] === true;
  // what was switched off is dropped from the city too
  if (was.pc && !SW.pc && win && !win.isDestroyed()) {
    win.webContents.send('net:connections', []);
    ifPrev = null;
  }
  if (was.cookies && !SW.cookies) cookies.clear();
  if (!SW.lookups) lookups.clear();
  if (!SW.rdns) rdnsCache.clear();
  if (!SW.pc) homeCfg = null;
  if (was.pc && !SW.pc) stopCommands('netstat');
  if (was.traces && !SW.traces) stopTraces(); // a tracert still running is stopped
  if (was.logos && !SW.logos) stopLogos(); // logo downloads under way are dropped
  if (!was.logos && SW.logos && logoStop.signal.aborted) logoStop = new AbortController();
  cookies.setEnabled(SW.cookies);
  switchesIn();
  return SW;
});

// ---------------------------------------------------------------- extraction
// Runs inside the loaded page. Must be self-contained.
function extract() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const baseHost = (h) => (h || '').replace(/^www\d?\./, '');
  const here = new URL(location.href);
  here.hash = '';
  const host = baseHost(location.hostname);

  // Unwrap search-engine redirect links (DuckDuckGo /l/?uddg=, Google /url?q=).
  const unwrap = (raw) => {
    try {
      const u = new URL(raw, location.href);
      if (u.pathname.startsWith('/l/') || u.pathname === '/url' || u.pathname.startsWith('/redirect')) {
        for (const k of ['uddg', 'url', 'q', 'u']) {
          const v = u.searchParams.get(k);
          if (v && /^https?:\/\//.test(v)) return new URL(v);
        }
      }
      return u;
    } catch {
      return null;
    }
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05;
  };
  const mainEl =
    document.querySelector('main, [role=main], article, #mw-content-text, #content') || document.body;

  // Headings and text blocks, in document order, so each block knows its section.
  const headings = [];
  const blocks = [];
  const seen = new Set();
  let section = -1;
  for (const el of document.body.querySelectorAll('h1,h2,h3,p,blockquote,pre,li,dd')) {
    if (el.closest('nav,footer,[role=navigation],[aria-hidden=true]')) continue;
    const isHeading = /^H[1-3]$/.test(el.tagName);
    if (!visible(el)) continue;
    const text = clean(el.innerText);
    if (!text) continue;
    if (isHeading) {
      if (text.length > 140 || headings.length >= 32) continue;
      headings.push({ level: +el.tagName[1], text });
      section = headings.length - 1;
      continue;
    }
    if (el.tagName === 'LI' && (text.length < 80 || el.querySelector('p,li'))) continue;
    if (el.tagName === 'P' && el.closest('li,blockquote')) continue;
    if (text.length < 50 || seen.has(text)) continue;
    seen.add(text);
    if (blocks.length < 90) blocks.push({ text: text.slice(0, 1400), section, tag: el.tagName.toLowerCase() });
  }

  // Links, deduplicated, scored so main-content links win.
  const linkMap = new Map();
  for (const a of document.querySelectorAll('a[href]')) {
    const u = unwrap(a.getAttribute('href'));
    if (!u || !/^https?:$/.test(u.protocol)) continue;
    u.hash = '';
    const href = u.href;
    if (href === here.href) continue;
    const text = clean(
      a.innerText || a.getAttribute('aria-label') || a.title || (a.querySelector('img') || {}).alt || ''
    ).slice(0, 90);
    const inMain = mainEl !== document.body && mainEl.contains(a);
    const inNav = !!a.closest('nav,footer,header,[role=navigation]');
    const vis = visible(a);
    const prev = linkMap.get(href);
    if (prev) {
      prev.count++;
      if (!prev.text && text) prev.text = text;
      prev.inMain = prev.inMain || inMain;
      prev.visible = prev.visible || vis;
      continue;
    }
    const lh = baseHost(u.hostname);
    linkMap.set(href, {
      href,
      text,
      host: lh,
      internal: lh === host || lh.endsWith('.' + host) || host.endsWith('.' + lh),
      inMain,
      inNav,
      visible: vis,
      count: 1,
      order: linkMap.size,
    });
  }
  const score = (l) =>
    (l.inMain ? 4 : 0) + (l.text ? 2 : 0) - (l.inNav ? 2 : 0) + Math.min(l.count, 3) * 0.3 - l.order / 2000;
  const links = [...linkMap.values()].filter((l) => l.visible || l.inMain).sort((a, b) => score(b) - score(a));
  const strip = ({ href, text, host, internal, inMain, count }) => ({ href, text, host, internal, inMain, count });

  // Images big enough to be content rather than chrome.
  const images = [];
  for (const img of document.images) {
    if (images.length >= 16) break;
    // Lazy images may never load in the hidden window: fall back to declared/layout size.
    const r = img.getBoundingClientRect();
    // Take width and height from the same source, or the ratio is wrong.
    const aw = +img.getAttribute('width') || 0;
    const ah = +img.getAttribute('height') || 0;
    const [w, h] =
      img.naturalWidth && img.naturalHeight ? [img.naturalWidth, img.naturalHeight]
      : aw && ah ? [aw, ah]
      : [Math.round(r.width), Math.round(r.height)];
    if (Math.min(w, h) < 80 || w * h < 12000 || !visible(img)) continue;
    const src = img.currentSrc || img.src || img.dataset.src || '';
    if (!/^https?:/.test(src) || images.some((i) => i.src === src)) continue;
    images.push({ src, alt: clean(img.alt).slice(0, 200), w, h });
  }

  // "ICE": every third-party host this page talked to.
  const ice = new Set();
  for (const e of performance.getEntriesByType('resource')) {
    try {
      const h = baseHost(new URL(e.name).hostname);
      if (h && h !== host && !h.endsWith('.' + host)) ice.add(h);
    } catch {}
  }

  return {
    url: location.href,
    host,
    title: clean(document.title) || host,
    description: clean(
      (document.querySelector('meta[name=description],meta[property="og:description"]') || {}).content || ''
    ).slice(0, 300),
    headings,
    blocks,
    internal: links.filter((l) => l.internal).slice(0, 96).map(strip),
    external: links.filter((l) => !l.internal).slice(0, 140).map(strip),
    images,
    ice: [...ice].slice(0, 48),
    stats: {
      textLength: (document.body.innerText || '').length,
      forms: document.forms.length,
      scripts: document.scripts.length,
      links: linkMap.size,
    },
  };
}

// ---------------------------------------------------------------- probe
function createProbe() {
  const win = (probe = new BrowserWindow({
    show: false,
    width: 1366,
    height: 900,
    webPreferences: {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      disableDialogs: true, // alert/confirm/prompt would block the page and freeze the jack
      preload: path.join(__dirname, 'probe-preload.js'), // turns print() off
    },
  }));
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  // a "leave this page?" handler must not keep a page loaded (or let it pose as the next one)
  wc.on('will-prevent-unload', (e) => e.preventDefault());
  win.on('closed', () => probe === win && (probe = null));
  watchProbeBytes(wc);
}

// Bytes on the wire for every request the page window makes: Chromium's own count
// (Network.loadingFinished encodedDataLength, headers included; 0 when served from cache).
// Security too: each host's TLS connection (protocol, cipher, key exchange, certificate), every
// response that came back unencrypted (http), and every request that failed or was blocked.
const secSeen = new Set(); // host|protocol|cipher|group|issuer|expiry already reported
function watchProbeBytes(wc) {
  const dbg = wc.debugger;
  try {
    dbg.attach('1.3');
  } catch (e) {
    return console.log('[bytes] debugger attach failed', e.message);
  }
  // requestId → { host, from }: `from` is the host of the page the request belongs to
  // (documentURL), so the renderer can draw which company's page sent the browser where.
  const hosts = new Map();
  const hostOf = (url) => {
    try {
      const u = new URL(url);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : null;
    } catch {
      return null;
    }
  };
  dbg.on('message', (_e, method, p) => {
    if (method === 'Network.requestWillBeSent') {
      const host = hostOf(p.request.url);
      if (!host) return;
      const from = hostOf(p.documentURL);
      // a redirect reuses the request id: log the hop that was answered with a redirect
      const prev = hosts.get(p.requestId);
      if (prev && p.redirectResponse) logRow(prev, { status: p.redirectResponse.status, bytes: 0, t: p.timestamp });
      let path = '';
      try {
        const u = new URL(p.request.url);
        path = (u.pathname + u.search).slice(0, 160);
      } catch {}
      trimTo(hosts, 5000); // requests that never finish (a socket held open) don't pile up
      hosts.set(p.requestId, { host, from, pageHttps: /^https:/.test(p.documentURL || ''), method: p.request.method, path, type: p.type || '', t0: p.timestamp, http: /^http:/.test(p.request.url) });
      if (from && from !== host) reqBatch.push({ flow: true, from, host });
    } else if (method === 'Network.loadingFinished') {
      const r = hosts.get(p.requestId);
      hosts.delete(p.requestId);
      if (r) logRow(r, { bytes: Math.round(p.encodedDataLength || 0), t: p.timestamp });
      if (r && p.encodedDataLength > 0) reqBatch.push({ host: r.host, from: r.from, bytes: Math.round(p.encodedDataLength), bytesOnly: true });
    } else if (method === 'Network.responseReceived') {
      const r = hosts.get(p.requestId);
      if (!r) return;
      const res = p.response;
      r.status = res.status;
      r.cached = !!(res.fromDiskCache || res.fromServiceWorker || res.fromPrefetchCache);
      // speed and distance: Chromium's timing of this response (ms), and where its server is
      const t = res.timing;
      if (t && !res.fromDiskCache && !res.fromServiceWorker && !res.fromPrefetchCache) {
        const span = (a, b) => (a >= 0 && b >= a ? Math.round((b - a) * 10) / 10 : null);
        const ip = (res.remoteIPAddress || '').replace(/^\[|\]$/g, '');
        reqBatch.push({
          time: true,
          host: r.host,
          ip,
          geo: ip ? geo.lookup(ip) : null,
          dns: span(t.dnsStart, t.dnsEnd),
          // a fresh connection's handshake takes one round trip (TCP, or QUIC's first flight)
          tcp: span(t.connectStart, t.sslStart >= 0 && t.sslStart > t.connectStart ? t.sslStart : t.connectEnd),
          tls: span(t.sslStart, t.sslEnd),
          ttfb: span(t.sendEnd, t.receiveHeadersEnd),
          quic: /quic|h3/i.test(res.protocol || ''),
        });
      }
      const s = res.securityDetails;
      if (s) {
        const key = [r.host, s.protocol, s.cipher, s.keyExchangeGroup, s.issuer, s.validTo].join('|');
        if (secSeen.has(key)) return;
        secSeen.add(key);
        trimTo(secSeen, 5000);
        reqBatch.push({
          sec: 'tls',
          host: r.host,
          protocol: s.protocol,
          cipher: s.cipher + (s.mac ? ' ' + s.mac : ''),
          group: s.keyExchangeGroup || s.keyExchange || '',
          issuer: s.issuer,
          subject: s.subjectName,
          from: Math.round(s.validFrom),
          to: Math.round(s.validTo),
          ct: s.certificateTransparencyCompliance,
          scts: (s.signedCertificateTimestampList || []).length,
        });
      } else if (/^http:/.test(res.url) && !/^(localhost|127\.|\[::1\])/.test(r.host)) {
        // came back unencrypted: anyone on the path could read or change it
        reqBatch.push({ sec: 'http', host: r.host, mixed: r.pageHttps });
      }
    } else if (method === 'Network.loadingFailed') {
      const r = hosts.get(p.requestId);
      hosts.delete(p.requestId);
      if (r) logRow(r, { bytes: 0, t: p.timestamp, error: p.canceled ? 'canceled' : String(p.errorText || '').replace(/^net::/, '') || 'failed', blocked: p.blockedReason || null });
      if (r && !p.canceled) reqBatch.push({ sec: 'fail', host: r.host, error: String(p.errorText || '').replace(/^net::/, ''), blocked: p.blockedReason || p.corsErrorStatus?.corsError || null });
    }
  });
  dbg.sendCommand('Network.enable').catch((e) => console.log('[bytes] Network.enable failed', e.message));
}

// one finished request for the live request log
function logRow(r, { status, bytes, t, error, blocked }) {
  reqBatch.push({
    log: true,
    host: r.host,
    method: r.method,
    path: r.path,
    type: r.type,
    status: status ?? r.status ?? 0,
    bytes,
    ms: r.t0 && t ? Math.round((t - r.t0) * 1000) : null,
    cached: !!r.cached,
    http: !!r.http,
    error: error || null,
    blocked: blocked || null,
    at: Date.now(),
  });
}

function loadInProbe(url) {
  return new Promise((resolve) => {
    const wc = probe.webContents;
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      wc.off('did-navigate', onNav);
      wc.off('did-stop-loading', onStop);
      wc.off('did-fail-load', onFail);
      resolve(err);
    };
    // never read the page that was there before: the new one has to have actually arrived
    let arrived = false;
    const onNav = () => (arrived = true);
    const onStop = () => finish(arrived ? null : 'the page did not load');
    const onFail = (_e, code, desc, _url, isMain) => {
      if (isMain && code !== -3) finish(desc || `error ${code}`);
    };
    const timer = setTimeout(() => finish(arrived ? null : 'the page did not load in time'), 20000); // extract whatever is there
    wc.on('did-navigate', onNav);
    wc.on('did-stop-loading', onStop);
    wc.on('did-fail-load', onFail);
    probeGo(wc, url).then((r) => r && r.errorText && !/ERR_ABORTED/.test(r.errorText) && finish(r.errorText.replace(/^net::/, '')), () => {});
  });
}

// Moves the hidden window to a new address. Electron's loadURL marks the page being left as
// clicked by the user, and that page keeps running for a moment, long enough to use it.
// Navigating through the DevTools connection (already open for the byte counts) does not.
function probeGo(wc, url) {
  if (wc.debugger.isAttached()) return wc.debugger.sendCommand('Page.navigate', { url });
  return wc.loadURL(url);
}

// Once its city is built, a page stays live in the hidden window for a while (its late requests,
// trackers' beacons and sockets still show in the city), then is unloaded so it can't keep
// running scripts unseen for as long as CYBERDECK is open. `--probe-live=ms` changes the wait.
const PROBE_LIVE_MS = +(arg('probe-live') || 2 * 60 * 1000);
let unloadTimer = null;
function scheduleUnload() {
  clearTimeout(unloadTimer);
  unloadTimer = setTimeout(() => {
    if (!probe || probe.isDestroyed()) return;
    console.log('[probe] page unloaded after', Math.round(PROBE_LIVE_MS / 1000), 's');
    probeGo(probe.webContents, 'about:blank').catch(() => {});
  }, PROBE_LIVE_MS);
}

const READ_LIMIT_MS = 15000;
// Only web pages become cities: never local files (file://, including other machines' shares)
// or app-launching schemes. Checked here, where no page can tamper with the check.
const isWeb = (s) => {
  try {
    const p = new URL(s).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
};
// extract() runs in a JavaScript world of its own: it shares the page's DOM but not its
// globals, so a page can't rig URL, RegExp or the DOM methods the reader relies on.
const READER_WORLD = 1001; // 0 is the page's world, 999 is Electron's preload world
let jackToken = 0;
ipcMain.handle('net:jack', async (_e, url) => {
  const token = ++jackToken;
  clearTimeout(unloadTimer);
  try {
    if (typeof url !== 'string' || !isWeb(url)) return { ok: false, error: 'only web addresses can be jacked into' };
    if (!probe) createProbe();
    const err = await loadInProbe(url);
    if (token !== jackToken) return { ok: false, error: 'superseded' };
    if (err) return { ok: false, error: err };
    if (!isWeb(probe.webContents.getURL())) return { ok: false, error: 'the page left the web' };
    await sleep(900); // let client-side rendering settle
    // Reading the page waits on the page's own thread; anything that freezes it (a dialog, a
    // print job, an endless loop) would hang the jack forever. Past the limit, the hidden window
    // is thrown away (taking the page with it) and a fresh one is made on the next jack.
    const win = probe;
    let limit;
    const data = await Promise.race([
      // userGesture false: reading a page must not count as the user clicking on it
      win.webContents.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: `(${extract.toString()})()` }], false),
      new Promise((_, reject) => (limit = setTimeout(() => reject(new Error('the page froze and was closed')), READ_LIMIT_MS))),
    ])
      .catch((e) => {
        if (/froze/.test(e.message) && !win.isDestroyed()) {
          console.log('[probe] page froze while being read; hidden window replaced');
          win.destroy();
        }
        throw e;
      })
      .finally(() => clearTimeout(limit));
    if (token !== jackToken) return { ok: false, error: 'superseded' };
    if (!data || typeof data !== 'object') return { ok: false, error: 'the page could not be read' };
    // belt and braces: every link and picture that leaves here is a web address
    for (const k of ['internal', 'external', 'images']) {
      data[k] = (Array.isArray(data[k]) ? data[k] : []).filter((x) => x && isWeb(k === 'images' ? x.src : x.href));
    }
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    if (token === jackToken) scheduleUnload(); // a failed load may still have left a page running
  }
});

// An image address the app may download itself: a public server, never this PC, the home network
// or a VPN's private range. (A page could otherwise make the app send requests to the router or
// other devices.) Checked for every request the app itself makes in the browsing session,
// redirects included, by the filter set up at startup (see guardOwnRequests).
const IMAGE_MAX = 6 * 1024 * 1024;
const blockedIp = (ip) => {
  ip = ip.replace(/^::ffff:/i, '');
  return isPrivate(ip) || /^(22[4-9]|2[3-5]\d)\./.test(ip) || /^ff/i.test(ip); // + multicast, broadcast
};
async function publicAddress(u) {
  if (!/^https?:$/.test(u.protocol)) return false;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (/(^|\.)localhost$/i.test(h)) return false;
  const ips = require('net').isIP(h) ? [h] : (await dns.lookup(h, { all: true, verbatim: true }).catch(() => [])).map((a) => a.address);
  return ips.length > 0 && !ips.some(blockedIp);
}
function guardOwnRequests(ses) {
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => {
    if (d.webContentsId) return cb({}); // a page's own request: the page decides, as in any browser
    publicAddress(new URL(d.url)).then(
      (ok) => (ok || console.log('[image] not a public address:', new URL(d.url).host), cb({ cancel: !ok })),
      () => cb({ cancel: true })
    );
  });
}
ipcMain.handle('net:image', async (_e, src) => {
  // page images only: web addresses, never local files or other schemes (no referrer is sent)
  if (typeof src !== 'string' || !/^https?:\/\//i.test(src)) return null;
  // 15 s for the whole download, body included: a server that trickles or never ends is dropped
  const signal = AbortSignal.timeout(15000);
  try {
    const res = await session.fromPartition(PARTITION).fetch(src, { signal });
    if (!res.ok) return console.log('[image]', res.status, src), null;
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!type.startsWith('image/')) return console.log('[image] not an image:', type, src), null;
    if (+res.headers.get('content-length') > IMAGE_MAX) return null;
    // read it piece by piece, giving up as soon as it passes the cap
    const parts = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > IMAGE_MAX) {
        reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
    return `data:${type};base64,${Buffer.concat(parts).toString('base64')}`;
  } catch (e) {
    console.log('[image] failed', src, e.message);
    return null;
  }
});

// ---------------------------------------------------------------- corporate logos
// Each company's own icon, read from its home page (<link rel=icon / apple-touch-icon>),
// fetched once in a separate session (so it isn't counted as browsing traffic) and cached on disk.
const LOGO_DIR = path.join(app.getPath('userData'), 'logos');
const logoJobs = new Map();
let logoSes = null;
// COMPANY LOGOS off: every logo download under way is cancelled, and jobs still waiting are dropped
let logoGen = 0;
let logoStop = new AbortController();
const logoSignal = (ms) => AbortSignal.any([AbortSignal.timeout(ms), logoStop.signal]);
function stopLogos() {
  logoGen++;
  logoStop.abort(); // stays aborted (so a download loop that's mid-way can't start another) until on again
}
function logoSession() {
  if (!logoSes) {
    logoSes = session.fromPartition('cyberdeck-logos');
    logoSes.setUserAgent(session.fromPartition(PARTITION).getUserAgent());
  }
  return logoSes;
}
async function fetchImage(ses, url) {
  try {
    const res = await ses.fetch(url, { signal: logoSignal(10000) });
    if (!res.ok) return null;
    let type = (res.headers.get('content-type') || '').split(';')[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 3 * 1024 * 1024) return null;
    if (!type.startsWith('image/')) {
      if (/\.svg(\?|$)/i.test(url) && /<svg/i.test(buf.toString('utf8', 0, 2000))) type = 'image/svg+xml';
      else if (/\.ico(\?|$)/i.test(url)) type = 'image/x-icon';
      else return null;
    }
    return { type, buf };
  } catch {
    return null;
  }
}
// A logo kept as a CSS background image: "https://site/x.css#class-name".
async function logoFromCss(ses, ref) {
  try {
    const [url, cls] = ref.split('#');
    const res = await ses.fetch(url, { signal: logoSignal(12000) });
    const css = await res.text();
    const esc = cls.replace(/[^\w-]/g, '');
    const m = css.match(new RegExp(String.raw`\.` + esc + String.raw`\s*\{[^}]*?background-image:\s*url\((['"]?)(.*?)\1\)`));
    if (!m) return null;
    const src = m[2];
    const d = src.match(/^data:([^;,]+)(?:;charset=[^;,]+)?(;base64)?,(.*)$/s);
    if (d) {
      const buf = d[2] ? Buffer.from(d[3], 'base64') : Buffer.from(decodeURIComponent(d[3]), 'utf8');
      return d[1].startsWith('image/') ? { type: d[1], buf } : null;
    }
    return fetchImage(ses, new URL(src, url).href);
  } catch {
    return null;
  }
}
// Icons listed in a web-app manifest (often the only large ones a site has).
async function manifestIcons(ses, url) {
  try {
    const res = await ses.fetch(url, { signal: logoSignal(8000) });
    if (!res.ok) return [];
    const m = JSON.parse(await res.text());
    return (m.icons || [])
      .filter((i) => i && i.src)
      .map((i) => {
        const n = Math.max(0, ...String(i.sizes || '').split(/\s+/).map((x) => parseInt(x, 10) || 0));
        const svg = /svg/i.test(i.type || '') || /\.svg(\?|$)/i.test(i.src) || /any/i.test(i.sizes || '');
        const maskable = /maskable/.test(i.purpose || '') && !/any/.test(i.purpose || '');
        return { url: new URL(i.src, res.url || url).href, score: (svg ? 400 : n) - (maskable ? 50 : 0) };
      });
  } catch {
    return [];
  }
}
async function findLogo(site, hint) {
  const ses = logoSession();
  if (hint) {
    const img = /\.css#/.test(hint) ? await logoFromCss(ses, hint) : await fetchImage(ses, hint);
    if (img) return img;
    console.log('[logo] hint failed', hint);
  }
  const cands = [];
  const manifests = new Set();
  try {
    const res = await ses.fetch(site, { signal: logoSignal(12000) });
    const html = (await res.text()).slice(0, 400000);
    const base = res.url || site;
    for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
      const rel = (tag.match(/\brel\s*=\s*["']?([^"'>]+)/i) || [])[1]?.toLowerCase() || '';
      const href = (tag.match(/\bhref\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
      if (!href) continue;
      if (/manifest/.test(rel)) {
        try {
          manifests.add(new URL(href.replace(/&amp;/g, '&'), base).href);
        } catch {}
        continue;
      }
      if (!/icon/.test(rel) || /mask-icon/.test(rel)) continue;
      const sizes = (tag.match(/\bsizes\s*=\s*["']?([^"'>]+)/i) || [])[1] || '';
      const n = Math.max(0, ...sizes.split(/\s+/).map((x) => parseInt(x, 10) || 0));
      const svg = /\.svg(\?|$)/i.test(href) || /svg/i.test(tag);
      const score = svg ? 400 : n || (/apple-touch/.test(rel) ? 180 : 32);
      try {
        cands.push({ url: new URL(href.replace(/&amp;/g, '&'), base).href, score });
      } catch {}
    }
    cands.push({ url: new URL('/apple-touch-icon.png', base).href, score: 170 });
    cands.push({ url: new URL('/favicon.ico', base).href, score: 16 });
    for (const p of ['/manifest.json', '/site.webmanifest', '/manifest.webmanifest']) manifests.add(new URL(p, base).href);
    for (const m of manifests) cands.push(...(await manifestIcons(ses, m)));
  } catch (e) {
    console.log('[logo] page failed', site, e.message);
    try {
      cands.push({ url: new URL('/apple-touch-icon.png', site).href, score: 170 }, { url: new URL('/favicon.ico', site).href, score: 16 });
    } catch {}
  }
  cands.sort((a, b) => b.score - a.score);
  for (const c of cands) {
    const img = await fetchImage(ses, c.url);
    if (img) return img;
  }
  return null;
}
const LOGO_EXT = { 'image/png': 'png', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
let logoSlots = 0;
const logoWaiters = [];
async function withLogoSlot(fn) {
  if (logoSlots >= 4) await new Promise((r) => logoWaiters.push(r));
  logoSlots++;
  try {
    return await fn();
  } finally {
    logoSlots--;
    logoWaiters.shift()?.();
  }
}
ipcMain.handle('net:logo', (_e, id, site, hint) => {
  if (!/^[a-z0-9-]+$/.test(id) || !/^https:\/\//.test(site)) return null;
  if (hint && !/^https:\/\//.test(hint)) hint = null;
  if (!logoJobs.has(id)) {
    logoJobs.set(
      id,
      (async () => {
        await switchesArrived; // nothing, not even the logo cache, before JACK IN
        fs.mkdirSync(LOGO_DIR, { recursive: true });
        const hit = fs.readdirSync(LOGO_DIR).find((f) => f.startsWith(id + '.'));
        if (hit) {
          if (hit.endsWith('.none')) return null;
          const ext = hit.split('.').pop();
          const type = Object.keys(LOGO_EXT).find((k) => LOGO_EXT[k] === ext) || 'image/png';
          return `data:${type};base64,${fs.readFileSync(path.join(LOGO_DIR, hit)).toString('base64')}`;
        }
        const gen = logoGen;
        const img = await withLogoSlot(() => (SW.logos && gen === logoGen ? findLogo(site, hint) : null));
        if (!SW.logos || gen !== logoGen) {
          logoJobs.delete(id); // switched off (now or while waiting): asked again when it's back on
          return null;
        }
        if (!img) {
          console.log('[logo] none for', id);
          fs.writeFileSync(path.join(LOGO_DIR, id + '.none'), '');
          return null;
        }
        fs.writeFileSync(path.join(LOGO_DIR, `${id}.${LOGO_EXT[img.type] || 'png'}`), img.buf);
        return `data:${img.type};base64,${img.buf.toString('base64')}`;
      })()
    );
  }
  return logoJobs.get(id);
});

ipcMain.handle('deck:config', () => ({ startUrl: START_URL, shot: SHOT }));

// ---------------------------------------------------------------- the real network
// Everything here runs locally: OS network config, tracert, netstat, reverse DNS.
// Every command still running is known, so a switch turned off (or quitting) can stop it.
const children = new Set();
const run = (cmd, args, timeout = 20000) =>
  new Promise((res) => {
    const child = execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 << 20 }, (_err, stdout) => {
      children.delete(child);
      res(String(stdout || ''));
    });
    child.cmd = cmd;
    children.add(child);
  });
const stopCommands = (cmd) => {
  for (const c of children) if (!cmd || c.cmd === cmd) c.kill();
};
app.on('will-quit', () => (stopCommands(), lookups.stop()));

const rdnsCache = new Map();
function rdns(ip) {
  if (!ip || !SW.rdns) return Promise.resolve(null); // switched off: no reverse lookups go to your DNS server
  if (!rdnsCache.has(ip)) {
    trimTo(rdnsCache, 5000);
    rdnsCache.set(
      ip,
      Promise.race([dns.reverse(ip).then((n) => n[0] || null).catch(() => null), sleep(2500).then(() => null)])
    );
  }
  return rdnsCache.get(ip);
}

// The PC's network settings are read once (again after CONNECTIONS is switched back on); the names
// of the router and DNS servers are looked up on each ask, so ADDRESS NAMES off removes them.
let homeCfg = null;
function homeInfo() {
  if (!SW.pc) return Promise.resolve({}); // switched off: nothing read about this PC's network
  homeCfg ||= (async () => {
    const ps = await run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-NetIPConfiguration | Where-Object IPv4DefaultGateway | Select-Object -First 1 | ForEach-Object { [pscustomobject]@{ alias = $_.InterfaceAlias; ip = @($_.IPv4Address)[0].IPAddress; gw = @($_.IPv4DefaultGateway)[0].NextHop; dns = @($_.DNSServer | Where-Object AddressFamily -eq 2 | ForEach-Object { $_.ServerAddresses }) } } | ConvertTo-Json -Compress',
    ]);
    let cfg = {};
    try {
      cfg = JSON.parse(ps.trim());
    } catch {}
    return cfg;
  })();
  const cfgNow = homeCfg;
  return cfgNow.then(async (cfg) => {
    if (!SW.pc || homeCfg !== cfgNow) return {}; // switched off while PowerShell ran
    const dnsServers = [].concat(cfg.dns || []);
    return {
      hostname: os.hostname(),
      os: `${os.type()} ${os.release()}`,
      iface: cfg.alias || null,
      ip: cfg.ip || null,
      gateway: cfg.gw || null,
      gatewayName: await rdns(cfg.gw),
      dns: await Promise.all(dnsServers.map(async (ip) => ({ ip, name: await rdns(ip) }))),
    };
  });
}

// Finished traces are kept (hop addresses and places; their names are looked up on each ask, so
// ADDRESS NAMES off removes them). A trace still running when ROUTE TRACES goes off is stopped and
// forgotten.
const routeCache = new Map();
const tracing = new Map(); // target -> its tracert, while still running
// a host name or an IP address, nothing tracert could read as an option (a leading "-")
const ROUTE_TARGET = /^(?:[a-z0-9](?:[a-z0-9-]{0,62}\.)*[a-z0-9-]{0,62}[a-z0-9]|[a-z0-9]|[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})$/i;
function stopTraces() {
  stopCommands('tracert');
  for (const t of tracing.keys()) routeCache.delete(t);
  tracing.clear();
}
function route(target) {
  if (typeof target !== 'string' || target.length > 253 || !ROUTE_TARGET.test(target)) return Promise.resolve([]);
  if (!SW.traces) return Promise.resolve([]); // switched off: no tracert
  if (!routeCache.has(target)) {
    trimTo(routeCache, 300);
    const job = (async () => {
        const out = await run('tracert', ['-d', '-h', '18', '-w', '350', target], 90000);
        if (tracing.get(target) === job) tracing.delete(target);
        if (routeCache.get(target) !== job) return null; // stopped: ROUTE TRACES switched off
        const hops = [];
        for (const line of out.split(/\r?\n/)) {
          const m = line.match(/^\s*(\d+)\s+(.*)$/);
          if (!m) continue;
          const rest = m[2];
          const times = [...rest.matchAll(/<?(\d+)\s*ms/g)].map((x) => +x[1]);
          const ipm = rest.match(/(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:]+)\s*$/i);
          hops.push({
            n: +m[1],
            ip: ipm ? ipm[1] : null,
            ms: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
          });
        }
        // where each public hop is (the first one is your provider, roughly where you are)
        for (const h of hops) if (h.ip && !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|127\.|169\.254\.|f[cd]|fe80)/i.test(h.ip)) h.geo = geo.lookup(h.ip);
        return hops;
    })();
    tracing.set(target, job);
    routeCache.set(target, job);
  }
  return routeCache.get(target).then((hops) => (hops ? Promise.all(hops.map(async (h) => ({ ...h, name: await rdns(h.ip) }))) : []));
}

// Forget what's stored: the cookie-jar summaries, and CYBERDECK's own browsing profile (cookies,
// cache and site storage of every page jacked into), cleared now and its folder deleted at the next
// start (see FORGET_MARK). The page in the hidden window is unloaded first. The city already built
// stays on screen until the app closes; logos (public company icons) and settings are kept.
ipcMain.handle('deck:forget', async () => {
  jackToken++; // a jack still loading is dropped
  clearTimeout(unloadTimer);
  if (probe && !probe.isDestroyed()) await probeGo(probe.webContents, 'about:blank').catch(() => {});
  const ses = session.fromPartition(PARTITION);
  await ses.clearStorageData();
  await ses.clearCache();
  await ses.clearAuthCache();
  await ses.clearHostResolverCache();
  await ses.clearCodeCaches({}).catch(() => {});
  await ses.clearData().catch(() => {}); // site data Chromium keeps outside "storage" too
  fs.writeFileSync(FORGET_MARK, ''); // and the whole folder goes at the next start
  const summaries = cookies.forget();
  rdnsCache.clear();
  routeCache.clear();
  console.log('[forget] stored data deleted');
  return { summaries };
});
ipcMain.handle('net:home', async () => (await switchesArrived, homeInfo()));
ipcMain.handle('net:route', async (_e, target) => (await switchesArrived, route(target)));

// Live TCP connections of the whole machine, grouped by remote address.
let procNames = new Map();
let procStamp = 0;
async function pollConnections() {
  if (!SW.pc) return;
  if (Date.now() - procStamp > 30000) {
    procStamp = Date.now();
    const tl = await run('tasklist', ['/fo', 'csv', '/nh'], 15000);
    const m = new Map();
    for (const line of tl.split(/\r?\n/)) {
      const cols = line.match(/"([^"]*)"/g);
      if (cols && cols.length > 1) m.set(+cols[1].slice(1, -1), cols[0].slice(1, -1).replace(/\.exe$/i, ''));
    }
    if (m.size) procNames = m;
  }
  const out = await run('netstat', ['-ano'], 15000);
  if (!SW.pc) return; // switched off while netstat ran
  const byIp = new Map();
  for (const line of out.split(/\r?\n/)) {
    const c = line.trim().split(/\s+/);
    if (c[0] !== 'TCP' || c[3] !== 'ESTABLISHED') continue;
    const remote = c[2];
    const cut = remote.lastIndexOf(':');
    const ip = remote.slice(0, cut).replace(/^\[|\]$/g, '').replace(/%.*$/, '');
    if (isPrivate(ip)) continue;
    const e = byIp.get(ip) || { ip, port: +remote.slice(cut + 1), count: 0, procs: new Set(), byProc: {} };
    e.count++;
    const proc = procNames.get(+c[4]) || `pid ${c[4]}`;
    e.procs.add(proc);
    e.byProc[proc] = (e.byProc[proc] || 0) + 1; // connections each program holds to this address
    byIp.set(ip, e);
  }
  // a connection is named after what a program looked up to reach it, else its reverse DNS
  const list = await Promise.all(
    [...byIp.values()].map(async (e) => {
      const looked = lookups.nameFor(e.ip);
      return { ...e, procs: [...e.procs], name: looked || (await rdns(e.ip)), looked: !!looked, geo: geo.lookup(e.ip) };
    })
  );
  if (SW.pc && win && !win.isDestroyed()) win.webContents.send('net:connections', list);
}
// Whole-PC throughput from the adapters' byte counters (`netstat -e`, no admin needed).
// Windows doesn't split this per connection or per program without admin rights.
let ifPrev = null;
const ifTotal = { rx: 0, tx: 0 };
async function pollThroughput() {
  if (!SW.pc) return;
  const out = await run('netstat', ['-e'], 5000);
  if (!SW.pc) return; // switched off while netstat ran
  const line = out.split(/\r?\n/).find((l) => /^\s*Bytes\s/.test(l));
  if (!line) return;
  const [rx, tx] = line.trim().split(/\s+/).slice(-2).map(Number);
  if (!Number.isFinite(rx) || !Number.isFinite(tx)) return;
  const now = Date.now();
  if (ifPrev) {
    const dt = Math.max(0.2, (now - ifPrev.t) / 1000);
    // the counters are 32-bit on some systems; anything else that goes backwards is a reset
    const delta = (a, b) => {
      const d = a >= b ? a - b : a + 2 ** 32 - b;
      return d / dt > 2.5e9 ? 0 : d;
    };
    const drx = delta(rx, ifPrev.rx);
    const dtx = delta(tx, ifPrev.tx);
    ifTotal.rx += drx;
    ifTotal.tx += dtx;
    if (win && !win.isDestroyed()) win.webContents.send('net:throughput', { rxRate: drx / dt, txRate: dtx / dt, rx: ifTotal.rx, tx: ifTotal.tx });
  }
  ifPrev = { t: now, rx, tx };
}
ipcMain.on('win:fullscreen', () => win && win.setFullScreen(!win.isFullScreen()));

// ---------------------------------------------------------------- shot mode
// `electron . --shot [--url=...] [--eval=<js>] [--after=ms] [--out=path]`
// Waits for the first fly-in, optionally runs JS in the renderer, captures a PNG, quits.
let shotDone = false;
async function takeShot() {
  if (shotDone) return;
  shotDone = true;
  await sleep(+(arg('wait') || 1500));
  const js = arg('eval') || (arg('evalfile') && fs.readFileSync(arg('evalfile'), 'utf8'));
  if (js) {
    try {
      console.log('[shot] eval ->', await win.webContents.executeJavaScript(js, true));
    } catch (e) {
      console.log('[shot] eval failed', e.message);
    }
    await sleep(+(arg('after') || 3000));
  }
  const out = path.resolve(arg('out') || 'shots/shot.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
  console.log('[shot] saved', out);
  app.quit();
}
ipcMain.on('deck:ready', () => SHOT && takeShot());

// ---------------------------------------------------------------- app
app.whenReady().then(() => {
  const ses = session.fromPartition(PARTITION);
  ses.setUserAgent(ses.getUserAgent().replace(/\s(cyberdeck|Electron)\/\S+/g, ''));
  ses.on('will-download', (e) => e.preventDefault());
  guardOwnRequests(ses);
  // Pages load in a hidden window, so nobody could see or answer a permission prompt: deny every
  // one (camera, microphone, location, notifications, MIDI, clipboard, USB/serial/HID devices…),
  // and answer "denied" when a page only checks, which also hides device names from it. Electron
  // grants them all unless told otherwise. The logo fetcher's session gets the same.
  for (const s of [ses, logoSession()]) {
    s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    s.setPermissionCheckHandler(() => false);
    s.setDevicePermissionHandler(() => false);
  }

  // Debug: `electron . --url=<page> --probe=<file with a JS expression>` prints its value and quits.
  if (arg('probe')) {
    createProbe();
    const expr = fs.readFileSync(arg('probe'), 'utf8');
    loadInProbe(START_URL)
      .then(() => sleep(1500))
      .then(() => probe.webContents.executeJavaScript(expr, true))
      .then((v) => console.log(JSON.stringify(v, null, 1)))
      .catch((e) => console.log('probe failed', e.message))
      .finally(() => app.quit());
    return;
  }

  // shot mode can test other screen shapes: --size=2752x1152
  const [sw, sh] = (arg('size') || '1600x900').split('x').map(Number);
  win = new BrowserWindow({
    width: sw || 1600,
    height: sh || 900,
    ...(SHOT && { useContentSize: true }),
    title: 'CYBERDECK',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: !SHOT,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (SHOT) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.message));
    win.webContents.on('render-process-gone', (_e, d) => console.log('[renderer] GONE', JSON.stringify(d)));
    win.webContents.on('unresponsive', () => console.log('[renderer] UNRESPONSIVE'));
    setTimeout(() => takeShot(), 90000); // never hang
  }
  win.loadFile(path.join(__dirname, 'index.html'));
  createProbe();

  // Relay every request the browser makes (pages, scripts, images, trackers) to the renderer.
  // Sizes: the page window's requests get exact byte counts from Chromium (watchProbeBytes);
  // anything else in this session (image fetches) uses its Content-Length.
  ses.webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, (d) => {
    try {
      const r = { host: new URL(d.url).hostname, ip: d.ip || null, type: d.resourceType, cached: d.fromCache };
      if (r.ip) {
        if (asn.isLoaded()) r.as = asn.lookup(r.ip);
        else if (asnBacklog) asnBacklog.push({ host: r.host, ip: r.ip });
      }
      if (probe && d.webContentsId === probe.webContents.id) r.bytesLater = true;
      else {
        const h = d.responseHeaders || {};
        const key = Object.keys(h).find((k) => k.toLowerCase() === 'content-length');
        r.bytes = d.fromCache || !key ? 0 : +h[key][0] || 0;
      }
      reqBatch.push(r);
    } catch {}
  });
  // who knows you: the browsers' cookie jars, and cookies set while CYBERDECK loads a page
  cookies.start({
    session: ses,
    dataDir: app.getPath('userData'),
    onReport: (r) => win && !win.isDestroyed() && win.webContents.send('net:cookies', r),
    siteNow: () => {
      try {
        return probe && !probe.isDestroyed() ? new URL(probe.webContents.getURL()).hostname : null;
      } catch {
        return null;
      }
    },
  });
  setInterval(() => {
    if (reqBatch.length && win && !win.isDestroyed()) win.webContents.send('net:requests', reqBatch);
    reqBatch = [];
  }, 150);

  win.webContents.once('did-finish-load', async () => {
    await switchesArrived; // the boot screen's JACK IN
    if (SW.cookies) cookies.scan().catch((e) => console.log('[cookies]', e.message));
    const loop = () => pollConnections().finally(() => setTimeout(loop, 5000));
    loop();
    const tput = () => pollThroughput().finally(() => setTimeout(tput, 1000));
    tput();
    lookups.start({
      onReport: (r) => win && !win.isDestroyed() && win.webContents.send('net:lookups', r),
      procNameFor: (pid) => procNames.get(pid) || null,
      enabled: () => SW.lookups,
    });
  });
});

app.on('window-all-closed', () => app.quit());
