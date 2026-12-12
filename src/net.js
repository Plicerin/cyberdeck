// The city: a street grid of blocks.
//
//   downtown        corporations as skyscrapers, sized by company value, biggest in the centre,
//                   on a checkerboard so each one has free blocks beside it
//   site districts  every visited page is built on a free block next to its owner's tower
//   skyline         the top sites (Tranco ranking), sized by rank: each tower's sites around it, every
//                   other owner's sites together (DuckDuckGo Tracker Radar), the rest outward by rank
//   suburbs         every other organisation the machine talks to, as small buildings on the outskirts
//   home block      this computer, its DNS server, the router and the ISP, at the city's edge
//   traffic         each real request flies computer → router → ISP → building and back; the PC's live
//                   TCP connections (netstat) stream as beams; a tracert to each site is drawn as hops
//   flows           arcs between buildings: a company's page made the browser request another company
//                   (magenta; red when it's mostly trackers)
//   delivery        dashed ground lines: the network that actually served a site (by server IP owner)
//   street traffic  public data, not yours: towers whose networks connect directly (CAIDA AS
//                   relationships) are joined by lit roads with headlight/taillight traffic
//   live routing    the internet's BGP updates as they happen (RIPE RIS Live): sparks climb a
//                   tower when its networks announce routes and fall when routes to them are
//                   withdrawn; a withdrawal burst puts a red beacon and ring on the tower
//   who knows you   the cookie jars on this PC: tags clinging to each company that holds identifier
//                   cookies on you; point at it for threads to the sites its tracking code sits on
//   request log     a wall of data beside the home block: every request the browser makes, as
//                   it finishes, with its host, size, time, owner and flags
//   lookups         every program's DNS lookups (Windows' DNS Client log): a thread in the
//                   program's colour from this PC to each building it looked up
//   speed/distance  each server pinned to its city on the world map beneath the floor, a line down
//                   from its building, coloured and dimmed by how long it took to answer
//   security        walls around each building CYBERDECK connected to, by how well the connection
//                   was encrypted; cracks where data came back unencrypted or requests failed
//   infrastructure  the world's undersea cables (TeleGeography) as a glowing map beneath the city's
//                   floor, longitude 0 under downtown and north ahead; the biggest internet exchanges
//                   (CAIDA IXPs) as blocky clouds above their real places, joined to their member towers
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { labelSprite } from './text.js';
import { CORPS, heightOf, widthOf, formatValue, networkOwner } from './corps.js';
import INTERCONNECTS from './interconnects.json';
import SKYLINE from './skyline.json';
import INFRA from './infra.json';
import HQ from './hq.json'; // the downtown companies' head offices, from Wikidata (tools/hq.mjs)

const UP = new THREE.Vector3(0, 1, 0);
export const BLOCK = 1400;
const HOME_BLOCK = { bx: 0, bz: 9 };
export const HOME = new THREE.Vector3(HOME_BLOCK.bx * BLOCK, 0, HOME_BLOCK.bz * BLOCK);
const P = {
  computer: HOME.clone().add(new THREE.Vector3(0, 22, 0)),
  dns: HOME.clone().add(new THREE.Vector3(-230, 60, 170)),
  router: HOME.clone().add(new THREE.Vector3(240, 80, -160)),
  isp: HOME.clone().add(new THREE.Vector3(500, 520, -560)),
};
const MAX_MINORS = 180;
const HOSTS_MAX = 4000; // hosts remembered for timings, security and the session count
const LOT = 400; // suburb lots: 3×3 per block

// ------------------------------------------------------------------ ownership
const CORP_BY_ID = new Map(CORPS.map((c) => [c.id, c]));
const FLOW_COLOR = new THREE.Color(0xff4fd8);
const TRACKER_COLOR = new THREE.Color(0xff3322);
const HEAD_COLOR = new THREE.Color(0xfff0d0);
const TAIL_COLOR = new THREE.Color(0xff2a10);
const ANNOUNCE_COLOR = new THREE.Color(0x66ffbb);
const WITHDRAW_COLOR = new THREE.Color(0xff5a2a);
const ALERT_COLOR = 0xff2a2a;
const CERT_COLOR = new THREE.Color(0xc89bff);
const CABLE_COLOR = new THREE.Color(0x2fc8ff);
const IX_COLOR = new THREE.Color(0xffc857);
const TAG_COLOR = new THREE.Color(0xff2f6d); // trackers' identifiers
const TAG_SITE_COLOR = new THREE.Color(0xffb3c8); // a site's own cookies
// tracking-code cookies (named in cookies.js) → the tower whose code it is, or its domain
const PIXEL_TOWER = { 'Google Analytics': 'google', 'Google Ads': 'google', 'Meta Pixel': 'meta', 'Microsoft Advertising': 'microsoft', 'Microsoft Clarity': 'microsoft', 'TikTok Pixel': 'bytedance', 'Reddit Pixel': 'reddit' };
const PIXEL_DOMAIN = { 'Pinterest Tag': 'pinterest.com', 'Snap Pixel': 'snapchat.com', Hotjar: 'hotjar.com', Segment: 'segment.com' };
const MAX_TAGS = 4000;
// security walls, best to worst
const SEC_GRADES = {
  pq: { rank: 0, color: new THREE.Color(0xd8fbff), label: 'TLS 1.3, post-quantum key exchange' },
  strong: { rank: 1, color: new THREE.Color(0x2fd6ff), label: 'TLS 1.3' },
  ok: { rank: 2, color: new THREE.Color(0x3a7dff), label: 'TLS 1.2' },
  weak: { rank: 3, color: new THREE.Color(0xffa02f), label: 'weak' },
  broken: { rank: 4, color: new THREE.Color(0xff2a2a), label: 'certificate rejected' },
};
const CRACK_HTTP = new THREE.Color(0xff3b3b); // came back unencrypted
const CRACK_BLOCKED = new THREE.Color(0xff5cf0); // blocked by the browser
const CRACK_FAILED = new THREE.Color(0x9fb4c8); // failed (no such host, refused, timed out…)
const MAX_WALLS = 900;
// speed and distance
// the live request log wall
const LOG_W = 2048;
const LOG_H = 1280;
const LOG_ROW = 30;
const LOG_KEEP = 300;
const LOG_TYPE = { Document: 'DOC', Script: 'SCRIPT', Stylesheet: 'CSS', Image: 'IMG', Font: 'FONT', XHR: 'XHR', Fetch: 'FETCH', Media: 'MEDIA', WebSocket: 'WS', Manifest: 'MANIF', Ping: 'PING', Preflight: 'PREFL', Other: 'OTHER' };
// why a request failed, in a few letters (a DNS blocker such as Pi-hole shows as NO DNS or SINKHOLED)
const LOG_ERR = { ERR_NAME_NOT_RESOLVED: 'NO DNS', ERR_ADDRESS_INVALID: 'SINKHOLED', ERR_ADDRESS_UNREACHABLE: 'UNREACH', ERR_CONNECTION_REFUSED: 'REFUSED', ERR_CONNECTION_RESET: 'RESET', ERR_CONNECTION_TIMED_OUT: 'TIMEOUT', ERR_TIMED_OUT: 'TIMEOUT', ERR_BLOCKED_BY_CLIENT: 'BLOCKED', ERR_BLOCKED_BY_RESPONSE: 'BLOCKED', ERR_BLOCKED_BY_ORB: 'ORB', ERR_ABORTED: 'ABORTED', ERR_FAILED: 'FAILED', ERR_INTERNET_DISCONNECTED: 'OFFLINE' };
const LOOK_SELF = /^(electron|cyberdeck)$/i; // CYBERDECK's own lookups are the browser layer's
const LOOK_MAX_PLACES = 70; // suburb buildings made for looked-up names (towers always)
const procColor = (p) => new THREE.Color().setHSL((hash(p.toLowerCase()) % 1000) / 1000, 0.85, 0.62);
const FIBRE_KM_PER_MS = 200; // light in optical fibre: about two thirds of c
const PIN_H = 900;
// live connections of every program on this PC: Windows doesn't time them, so no latency colour
const CONN_PIN_COLOR = new THREE.Color(0xb48cff);
// green up to 10 ms, orange around 100 ms, red at 300 ms and beyond
const latColor = (ms) => new THREE.Color().setHSL(0.36 * (1 - Math.min(1, Math.max(0, Math.log10(Math.max(ms, 1) / 10) / Math.log10(30)))), 1, 0.55);
function kmBetween(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
// what one TLS connection earns, and why
function tlsGrade(t, now = Date.now() / 1000) {
  const why = [];
  if (/^(SSL|TLS 1(\.[01])?$)/.test(t.protocol)) why.push(`old protocol ${t.protocol}`);
  if (/CBC|3DES|RC4|NULL|EXPORT/i.test(t.cipher)) why.push(`old cipher ${t.cipher}`);
  const days = Math.floor((t.to - now) / 86400);
  if (days < 14) why.push(days < 0 ? 'certificate expired' : `certificate expires in ${days} days`);
  const g = why.length ? 'weak' : t.protocol === 'TLS 1.2' ? 'ok' : /MLKEM|KYBER/i.test(t.group) ? 'pq' : 'strong';
  return { g, why, days };
}
function wallMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec2 fx;
      varying vec3 vW; varying vec3 vL; varying vec3 vC; varying vec2 vFx; varying float vN;
      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vW = w.xyz; vL = position; vFx = fx; vN = abs(normal.y);
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #else
          vC = vec3(0.2, 0.8, 1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float time;
      varying vec3 vW; varying vec3 vL; varying vec3 vC; varying vec2 vFx; varying float vN;
      float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        if (vN > 0.5) discard; // sides only: a wall, not a lid
        float u = vW.x + vW.z;
        float gy = abs(fract(vW.y / 18.0) - 0.5);
        float gu = abs(fract(u / 18.0) - 0.5);
        float grid = max(smoothstep(0.42, 0.5, gy), smoothstep(0.44, 0.5, gu));
        float band = smoothstep(0.93, 1.0, fract(vW.y / 320.0 - time * 0.3));
        float fade = 1.0 - smoothstep(0.7, 1.0, vL.y + 0.5);
        float a = (0.035 + 0.3 * grid + 0.45 * band) * fade;
        if (vFx.x > 0.5) a *= 0.25 + 0.75 * step(0.4, h(vec2(floor(time * 13.0), floor(vW.y / 40.0))));
        if (vFx.y > 0.5) {
          if (h(floor(vec2(u, vW.y) / 26.0)) < 0.5) discard; // breached
          a *= 1.6;
        }
        gl_FragColor = vec4(vC * a, 1.0);
      }`,
  });
}
// the world map under the floor: equirectangular, longitude 0 / latitude 10 under downtown
const MAP_Y = -1600;
const MAP_K = 33000 / 180; // units per degree
const mapPos = (lon, lat, y = MAP_Y) => new THREE.Vector3(lon * MAP_K, y, -(lat - 10) * MAP_K);
// A polyline parameterised by length, for packets running along a cable.
class Poly extends THREE.Curve {
  constructor(pts) {
    super();
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    this.len = this.cum[this.cum.length - 1];
  }
  getPoint(t, target = new THREE.Vector3()) {
    const d = t * this.len;
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const span = this.cum[hi] - this.cum[lo] || 1;
    return target.lerpVectors(this.pts[lo], this.pts[hi], (d - this.cum[lo]) / span);
  }
  getPointAt(u, target) {
    return this.getPoint(u, target);
  }
}
const TRACKERS = ['doubleclick.net', 'googlesyndication.com', 'googletagmanager.com', 'googletagservices.com', 'google-analytics.com', 'googleadservices.com', 'app-measurement.com', 'facebook.net', 'amazon-adsystem.com', 'clarity.ms', 'scorecardresearch.com', 'quantserve.com', 'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com', 'adnxs.com', 'rubiconproject.com', 'pubmatic.com', 'casalemedia.com', 'hotjar.com', 'segment.io', 'segment.com', 'mixpanel.com', 'branch.io', 'adsrvr.org', 'moatads.com', 'chartbeat.com', 'chartbeat.net', 'nr-data.net', 'optimizely.com', 'demdex.net', 'omtrdc.net', 'bluekai.com', 'krxd.net', 'teads.tv', 'sharethrough.com', '33across.com', 'openx.net', 'indexww.com', 'bidswitch.net', 'smartadserver.com', 'gumgum.com', 'tiqcdn.com', 'tealiumiq.com', 'doubleverify.com', 'adsafeprotected.com', 'imrworldwide.com', 'cookielaw.org', 'onetrust.com', 'quantcount.com'];

const under = (host, d) => host === d || host.endsWith('.' + d);
export const isTracker = (host) => TRACKERS.some((d) => under(host, d));

const SLD = /\.(co|com|net|org|gov|edu|ac|ne|or|go)\.[a-z]{2}$/;
export function regDomain(host) {
  if (!host) return '';
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
  return host.split('.').slice(SLD.test(host) ? -3 : -2).join('.');
}
// Owners of ~38,000 domains (DuckDuckGo Tracker Radar) and the top sites' ranks (Tranco).
const SKY_OWNER = new Map(); // domain -> owner index in SKYLINE.owners
SKYLINE.owners.forEach((o, i) => {
  for (const d of o[2].split(' ')) if (d) SKY_OWNER.set(d, i);
});
export const SKY_RANK = new Map(SKYLINE.sites.map((s, i) => [s[0], i + 1]));
// [name, tower id or null] of the owner of a host or one of its parent domains
export function ownerEntity(host) {
  if (!host) return null;
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const o = SKY_OWNER.get(parts.slice(i).join('.'));
    if (o !== undefined) return SKYLINE.owners[o];
  }
  return null;
}
export function ownerOf(host) {
  if (!host) return null;
  host = host.toLowerCase().replace(/\.$/, '');
  if (/(^|\.)google\.[a-z.]{2,7}$/.test(host) || /(^|\.)amazon\.[a-z.]{2,7}$/.test(host)) {
    return CORP_BY_ID.get(host.includes('amazon') ? 'amazon' : 'google');
  }
  for (const c of CORPS) if (c.domains.some((d) => under(host, d))) return c;
  const e = ownerEntity(host);
  return (e && e[1] && CORP_BY_ID.get(e[1])) || null;
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
// A blocky cloud for an internet exchange: a cumulus built from cube voxels (a flat-bottomed
// footprint with puffs heaped on top), seeded so each exchange keeps its own shape. Only the
// outside faces are made, shaded by direction (tops brightest), so EdgesGeometry draws just the
// cloud's outline steps, not the grid between voxels. Centred on x/z; y = 0 is its underside.
function blockCloud(seed, v) {
  const R = rng(seed * 7919 + 17);
  const W = 9, D = 6, H = 5;
  const occ = new Uint8Array(W * D * H);
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D ? 0 : occ[(y * D + z) * W + x]);
  const puffs = Array.from({ length: 2 + ((R() * 3) | 0) }, () => ({ x: 1.5 + R() * (W - 3), z: 1.5 + R() * (D - 3), r: 1.6 + R() * 1.6 }));
  for (let x = 0; x < W; x++)
    for (let z = 0; z < D; z++) {
      const ex = (x + 0.5 - W / 2) / (W / 2), ez = (z + 0.5 - D / 2) / (D / 2);
      if (ex * ex + ez * ez > 0.95 + R() * 0.35) continue; // ragged oval footprint
      let h = 1;
      for (const p of puffs) h = Math.max(h, Math.round(1 + (p.r - Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z) * 0.9) * 1.1));
      for (let y = 0; y < Math.min(H, h); y++) occ[(y * D + z) * W + x] = 1;
    }
  const pos = [], col = [];
  const shade = { 1: 1, '-1': 0.28 }; // up, down; sides by axis below
  const quad = (c, n, u, w, k) => {
    const p = (a, b) => [c[0] + (u[0] * a + w[0] * b), c[1] + (u[1] * a + w[1] * b), c[2] + (u[2] * a + w[2] * b)];
    const a = p(-0.5, -0.5), b = p(0.5, -0.5), cc = p(0.5, 0.5), d = p(-0.5, 0.5);
    // wind counter-clockwise seen from outside (along n)
    const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const tri = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] > 0 ? [a, b, cc, a, cc, d] : [a, cc, b, a, d, cc];
    for (const q of tri) pos.push((q[0] - W / 2) * v, q[1] * v, (q[2] - D / 2) * v), col.push(k, k, k);
  };
  const dirs = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1], 0.62],
    [[-1, 0, 0], [0, 1, 0], [0, 0, 1], 0.5],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0], 0.56],
    [[0, 0, -1], [1, 0, 0], [0, 1, 0], 0.44],
    [[0, 1, 0], [1, 0, 0], [0, 0, 1], shade[1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1], shade[-1]],
  ];
  let top = 0;
  for (let y = 0; y < H; y++)
    for (let z = 0; z < D; z++)
      for (let x = 0; x < W; x++) {
        if (!at(x, y, z)) continue;
        top = Math.max(top, y + 1);
        for (const [n, u, w, k] of dirs)
          if (!at(x + n[0], y + n[1], z + n[2])) quad([x + 0.5 + n[0] / 2, y + 0.5 + n[1] / 2, z + 0.5 + n[2] / 2], n, u, w, k);
      }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return { geo, edges: new THREE.EdgesGeometry(geo, 1), top: top * v };
}

function rng(seed) {
  return () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;
}
const hsl = (h, s, l) => new THREE.Color().setHSL(((h % 1) + 1) % 1, s, l);
const blockKey = (bx, bz) => `${bx},${bz}`;
export const blockCenter = (bx, bz) => new THREE.Vector3(bx * BLOCK, 0, bz * BLOCK);

// Every block of the map, nearest-to-centre first.
const ALL_BLOCKS = [];
for (let x = -24; x <= 24; x++) for (let z = -24; z <= 24; z++) ALL_BLOCKS.push({ bx: x, bz: z, d: Math.hypot(x, z), a: Math.atan2(z, x) });
ALL_BLOCKS.sort((p, q) => p.d - q.d || p.a - q.a);

// ------------------------------------------------------------------ building shapes
function shapeParts(shape, H, W, seed) {
  const r = rng(seed);
  const parts = [];
  const add = (geom, x = 0, y = 0, z = 0, ry = 0) => parts.push({ geom, x, y, z, ry });
  const box = (w, h, d, x, y, z, ry) => add(new THREE.BoxGeometry(w, h, d), x, y, z, ry);
  switch (shape) {
    case 'campus': // a cluster of towers
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          const h = H * (0.4 + 0.6 * r());
          box(W * 0.26, h, W * 0.26, (i - 1) * W * 0.36, h / 2, (j - 1) * W * 0.36);
        }
      break;
    case 'setback': {
      const steps = [[1, 0.3], [0.8, 0.25], [0.62, 0.2], [0.48, 0.15], [0.34, 0.1]];
      let y = 0;
      for (const [w, h] of steps) {
        box(W * w, H * h, W * w * 0.8, 0, y + (H * h) / 2, 0);
        y += H * h;
      }
      break;
    }
    case 'twin':
      box(W * 0.38, H, W * 0.38, -W * 0.3, H / 2, 0);
      box(W * 0.38, H * 0.9, W * 0.38, W * 0.3, H * 0.45, 0);
      box(W * 0.3, H * 0.03, W * 0.12, 0, H * 0.62, 0);
      break;
    case 'quad':
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const h = H * (0.8 + 0.2 * r());
        box(W * 0.4, h, W * 0.4, x * W * 0.27, h / 2, z * W * 0.27);
      }
      box(W * 0.96, H * 0.02, W * 0.12, 0, H * 0.55, -W * 0.27);
      break;
    case 'crown':
      box(W * 0.5, H * 0.82, W * 0.5, 0, H * 0.41, 0);
      add(new THREE.TorusGeometry(W * 0.42, W * 0.05, 8, 40), 0, H * 0.86, 0);
      break;
    case 'slab':
      box(W, H, W * 0.26, 0, H / 2, 0);
      break;
    case 'dome':
      add(new THREE.SphereGeometry(W * 0.62, 22, 9, 0, Math.PI * 2, 0, Math.PI / 2));
      box(W * 0.1, H, W * 0.1, 0, H / 2, 0);
      break;
    case 'spire': {
      let s = W * 0.32;
      let y = 0;
      const k = H / (s * 1.65 * 3.25);
      for (let i = 0; i < 5; i++, s *= 0.78) {
        const g = new THREE.OctahedronGeometry(s);
        g.scale(1, k, 1);
        add(g, 0, y + s * k, 0, i * 0.4);
        y += s * 1.65 * k;
      }
      break;
    }
    case 'helix':
      for (let i = 0; i < 16; i++) box(W, H * 0.02, W * 0.3, 0, i * (H / 16) + H * 0.01, 0, i * 0.33);
      break;
    case 'needle':
      box(W * 0.62, H * 0.72, W * 0.62, 0, H * 0.36, 0);
      box(W * 0.34, H * 0.2, W * 0.34, 0, H * 0.82, 0);
      box(W * 0.06, H * 0.08, W * 0.06, 0, H * 0.96, 0);
      break;
    default: // tower
      box(W * 0.62, H, W * 0.62, 0, H / 2, 0);
      box(W * 0.8, H * 0.03, W * 0.8, 0, H * 0.7, 0);
      box(W * 0.74, H * 0.03, W * 0.74, 0, H * 0.4, 0);
  }
  return parts;
}

function placed(geom, p) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(UP, p.ry), new THREE.Vector3(1, 1, 1)));
  return g;
}

function wireAndFill(parts, color) {
  const fills = parts.map((p) => {
    const g = placed(p.geom, p);
    for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    return g;
  });
  const edges = parts.map((p) => placed(new THREE.EdgesGeometry(p.geom, 1), p));
  const fill = new THREE.Mesh(
    mergeGeometries(fills),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.06, depthWrite: false, fog: false, side: THREE.DoubleSide })
  );
  const wire = new THREE.LineSegments(mergeGeometries(edges), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.5, fog: false }));
  parts.forEach((p) => p.geom.dispose());
  return { fill, wire };
}

function lineBetween(points, color, opacity) {
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity, fog: false, depthWrite: false })
  );
}
const bigLabel = (text, color, size, fog = false) => labelSprite(text, { color, size, fog, maxChars: 60 });

// ------------------------------------------------------------------ host modules
// Each host a corporation serves you (www.google.com, fonts.gstatic.com, vz-in-f138.1e100.net…)
// is a small annex on the tower's plaza, sized by its own traffic and bridged to the tower.
const MAX_MODULES = 72;
const MODULE_W = 58;
const MODULE_PITCH = 78;
const unitBox = new THREE.BoxGeometry(1, 1, 1);
unitBox.translate(0, 0.5, 0);
const unitEdges = new THREE.EdgesGeometry(unitBox);

// ------------------------------------------------------------------ searchlights
// Every building that holds live TCP connections from this PC (netstat) shines searchlights
// into the sky: more connections, more and wider beams. They sweep slowly, like a premiere.
const BEAM_LEN = 2600;
const beamGeo = (() => {
  const g = new THREE.CylinderGeometry(1, 0.06, 1, 28, 1, true);
  g.translate(0, 0.5, 0); // base at the origin, pointing up
  return g;
})();
// an open straight tube, base at the origin: alert beacons and plaza walls
const alertGeo = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true);
  g.translate(0, 0.5, 0);
  return g;
})();
function beamMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: color.clone() }, opacity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying float vH; varying vec3 vN; varying vec3 vV;
      void main() {
        vH = position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 color; uniform float opacity;
      varying float vH; varying vec3 vN; varying vec3 vV;
      void main() {
        float core = pow(abs(dot(normalize(vN), normalize(vV))), 2.0); // bright down the middle, soft edges
        float fade = pow(1.0 - vH, 1.6) * smoothstep(0.0, 0.04, vH);
        gl_FragColor = vec4(color * (0.6 + 0.4 * core), opacity * core * fade);
      }`,
  });
}

// ------------------------------------------------------------------ packets
// How big a packet looks for the bytes it carries: 1 KB ≈ the old 4.5 px dot, 1 MB ≈ 11 px
// with a longer tail. Unknown size (0) keeps the plain dot.
const volSize = (bytes) => (bytes > 0 ? Math.min(14, 3.5 + 2.6 * Math.log10(1 + bytes / 1000)) : 4.5);
const volTrail = (bytes) => (bytes > 0 ? Math.min(10, 4 + Math.round(2 * Math.log10(1 + bytes / 1000))) : 4);

class Packets {
  constructor(parent, max = 6000) {
    this.max = max;
    this.used = 0;
    this.list = [];
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.siz = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.siz, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.g = g;
    const px = Math.min(devicePixelRatio, 1.5).toFixed(3); // same pixel ratio as the renderer
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `attribute float size; varying vec3 vC;
          void main() { vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * ${px}; }`,
        fragmentShader: `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`,
      })
    );
    this.points.frustumCulled = false;
    parent.add(this.points);
    this.tmp = new THREE.Vector3();
  }
  spawn(curve, color, dur, reverse = false, bytes = 0) {
    const trail = volTrail(bytes);
    if (this.used + trail > this.max) return;
    this.used += trail;
    this.list.push({ curve, color, dur, t: 0, reverse, size: volSize(bytes), trail });
  }
  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      L[i].t += dt / L[i].dur;
      if (L[i].t >= 1) {
        this.used -= L[i].trail;
        L[i] = L[L.length - 1];
        L.pop();
      }
    }
    let n = 0;
    for (const p of L) {
      const step = 0.04 / p.trail;
      for (let k = 0; k < p.trail; k++) {
        let u = p.t - k * step;
        if (u < 0) break;
        if (p.reverse) u = 1 - u;
        p.curve.getPointAt(u, this.tmp);
        const f = k / p.trail;
        const b = 1 - f * 0.95;
        this.pos[n * 3] = this.tmp.x;
        this.pos[n * 3 + 1] = this.tmp.y;
        this.pos[n * 3 + 2] = this.tmp.z;
        this.col[n * 3] = p.color.r * b;
        this.col[n * 3 + 1] = p.color.g * b;
        this.col[n * 3 + 2] = p.color.b * b;
        this.siz[n] = p.size * (1 - 0.4 * f);
        n++;
      }
    }
    this.g.setDrawRange(0, n);
    this.g.attributes.position.needsUpdate = true;
    this.g.attributes.color.needsUpdate = true;
    this.g.attributes.size.needsUpdate = true;
  }
}

// New-certificate seeds: points of light on the outskirts that flash when born and fade over
// six minutes. A fixed ring buffer; the age and fade are worked out on the GPU.
const SEED_LIFE = 360;
class Seeds {
  constructor(parent, max = 9000) {
    this.max = max;
    this.i = 0;
    this.pos = new Float32Array(max * 3);
    this.birth = new Float32Array(max).fill(-1e9);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('birth', new THREE.BufferAttribute(this.birth, 1).setUsage(THREE.DynamicDrawUsage));
    this.g = g;
    const px = Math.min(devicePixelRatio, 1.5).toFixed(3);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColor: { value: CERT_COLOR.clone() }, uLife: { value: SEED_LIFE } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `attribute float birth; uniform float uTime; uniform float uLife; varying float vA;
        void main() {
          float age = uTime - birth;
          float flash = exp(-age * 1.2);
          vA = clamp(1.0 - age / uLife, 0.0, 1.0) * 0.85 + flash * 1.6;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = vA > 0.01 ? (7.0 + 14.0 * flash) * clamp(5000.0 / -mv.z, 0.8, 3.0) * ${px} : 0.0;
        }`,
      fragmentShader: `uniform vec3 uColor; varying float vA;
        void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(uColor * vA * (1.0 - 1.6 * d), 1.0); }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    parent.add(this.points);
  }
  add(p, time) {
    const i = this.i;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.birth[i] = time;
    this.i = (i + 1) % this.max;
    this.dirty = true;
  }
  update(time) {
    this.mat.uniforms.uTime.value = time;
    if (!this.dirty) return;
    this.dirty = false;
    this.g.attributes.position.needsUpdate = true;
    this.g.attributes.birth.needsUpdate = true;
  }
}

export function fmtBytes(b) {
  if (b < 1024) return `${Math.round(b)} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    b /= 1024;
    i++;
  } while (b >= 1024 && i < 3);
  return `${b < 10 ? b.toFixed(1) : Math.round(b)} ${u[i]}`;
}
export function fmtRate(bytesPerSec) {
  const bits = bytesPerSec * 8;
  if (bits < 1e3) return `${Math.round(bits)} bit/s`;
  if (bits < 1e6) return `${(bits / 1e3).toFixed(bits < 1e4 ? 1 : 0)} kbit/s`;
  if (bits < 1e9) return `${(bits / 1e6).toFixed(bits < 1e7 ? 1 : 0)} Mbit/s`;
  return `${(bits / 1e9).toFixed(2)} Gbit/s`;
}

// ------------------------------------------------------------------ the city
export class Net {
  constructor(scene, { resolveDistrict, loadLogo }) {
    this.loadLogo = loadLogo;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.resolveDistrict = resolveDistrict;
    this.blocks = new Map(); // "bx,bz" -> { type: 'corp'|'site'|'suburb'|'home', ... }
    this.corps = new Map();
    this.minors = new Map();
    this.farTargets = [];
    this.nearTargets = [];
    this.paths = new Map();
    this.pending = [];
    this.connTargets = new Map();
    this.beams = new THREE.Group();
    this.group.add(this.beams);
    this.flows = new Map(); // "a>b" -> page-to-company flow
    this.sec = new Map(); // building key -> what its connections looked like (security)
    this.secByHost = new Map();
    this.reqLog = []; // finished requests, newest last (request log wall)
    this.logOn = true;
    this.lookOn = true;
    this.lookups = { status: 'starting', names: [], byProc: new Map(), events: 0 };
    this.geoHosts = new Map(); // host -> timings and where its server is (speed and distance)
    this.geoOn = true;
    this.homeGeo = null;
    this.secOn = true;
    this.flowGroup = new THREE.Group();
    this.group.add(this.flowGroup);
    this.delivery = new Map(); // "site<asn" -> which network served a site
    this.deliveryGroup = new THREE.Group();
    this.group.add(this.deliveryGroup);
    this.packets = new Packets(this.group);
    this.bgp = new Packets(this.group, 4000); // live routing sparks
    this.routes = { status: 'off', host: '', rate: { msgs: 0, ann: 0, wd: 0 }, totals: { msgs: 0, ann: 0, wd: 0 }, alerts: [] };
    this.certFx = new Packets(this.group, 3000); // new-certificate flares
    this.seeds = new Seeds(this.group);
    this.certs = { status: 'off', rate: 0, log: '', logRate: 0, sample: 0, bytes: 0, totals: { certs: 0 }, minute: [], recent: [], byCA: new Map(), places: { tower: 0, sky: 0, seed: 0 } };
    this.certSky = new Map(); // skyline domain → its latest certificate
    this.certPending = [];
    this.certLabels = [];
    this.stats = { requests: 0, hosts: new Set(), conns: 0, trackers: 0, bytes: 0, http: 0, fails: 0 };
    this.pc = null; // whole-PC throughput from the adapters
    this.homeAcc = { down: 0, up: 0 };
    this.homeCurve = new THREE.CatmullRomCurve3([P.computer, P.router, P.isp]);
    this.time = 0;
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) this.blocks.set(blockKey(HOME_BLOCK.bx + x, HOME_BLOCK.bz + z), { type: 'home' });
    this.buildDowntown();
    this.buildStreets();
    this.buildInterconnects();
    this.buildSkyline();
    this.buildHome();
    this.buildInfra();
  }

  // ---------------- downtown: corporations on a checkerboard, biggest in the centre
  buildDowntown() {
    const sorted = [...CORPS].sort((a, b) => b.value - a.value);
    const spots = ALL_BLOCKS.filter((b) => (b.bx + b.bz) % 2 === 0 && !this.blocks.has(blockKey(b.bx, b.bz)));
    sorted.forEach((c, i) => this.addCorp(c, spots[i]));
  }
  addCorp(c, spot) {
    const H = heightOf(c.value);
    const W = widthOf(c.value);
    const pos = blockCenter(spot.bx, spot.bz);
    const color = hsl(c.hue, c.sat ?? 0.85, 0.62);
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = (hash(c.id) % 4) * (Math.PI / 2);
    const { fill, wire } = wireAndFill(shapeParts(c.shape, H, W, hash(c.id)), color);
    g.add(fill, wire);
    // plaza outline
    const plaza = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.Vector3(x * 560, 1, z * 560))),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45, fog: true })
    );
    g.add(plaza);
    this.group.add(g);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(fill);
    const size = box.getSize(new THREE.Vector3());
    const hit = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.copy(box.getCenter(new THREE.Vector3()));
    this.group.add(hit);
    const lc = '#' + color.clone().offsetHSL(0, 0, 0.12).getHexString();
    // the company's logo spins on the roof; the name floats above it
    const S = Math.max(170, W * 0.8);
    const logo = new THREE.Group();
    logo.position.set(pos.x, box.max.y + 30 + S / 2, pos.z);
    this.group.add(logo);
    const top = bigLabel(c.name, lc, 40 + H * 0.035);
    top.position.set(pos.x, box.max.y + 30 + S + 50 + H * 0.03, pos.z);
    const base = bigLabel(`${c.name}  ${formatValue(c)}`, lc, 26, true);
    base.position.set(pos.x, 70, pos.z + W * 0.55 + 40);
    this.group.add(top, base);
    const node = {
      kind: 'mega',
      corp: c,
      name: c.name,
      site: c.site,
      color,
      wire,
      fill,
      block: spot,
      pos,
      H,
      anchor: new THREE.Vector3(pos.x, Math.min(H * 0.55, 1800), pos.z),
      logo,
      spin: (hash(c.id) % 628) / 100,
      roof: new THREE.Vector3(pos.x, box.max.y, pos.z),
      beamScale: 1,
      half: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2,
      modules: new Map(),
      overflow: new Set(),
      bytes: 0,
      burst: 0,
      rate: 0,
      heat: 0,
      requests: 0,
      hosts: new Set(),
      conns: 0,
      procs: new Set(),
    };
    hit.userData = { kind: 'mega', item: node };
    this.farTargets.push(hit);
    this.corps.set(c.id, node);
    this.blocks.set(blockKey(spot.bx, spot.bz), { type: 'corp', node });
    this.buildLogo(node, S);
    this.buildTicker(node);
  }
  async buildLogo(node, S) {
    let img = null;
    const url = this.loadLogo && (await this.loadLogo(node.corp.id).catch(() => null));
    if (url) {
      img = new Image();
      img.src = url;
      try {
        await img.decode();
      } catch {
        img = null;
      }
    }
    node.hasLogo = !!img;
    node.badge = badgeCanvas(img, node.name, '#' + node.color.getHexString());
    const tex = new THREE.CanvasTexture(node.badge);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, color: 0x9c9c9c, side: THREE.FrontSide, depthWrite: false });
    const geo = new THREE.PlaneGeometry(S, S);
    const front = new THREE.Mesh(geo, mat);
    const back = new THREE.Mesh(geo, mat);
    back.rotation.y = Math.PI; // a second face, so the logo reads the right way round from behind
    node.logo.add(front, back);
  }

  // ---------------- streets: glowing lines along block boundaries
  buildStreets() {
    const n = 48;
    const streets = new THREE.GridHelper(BLOCK * n, n, 0x1aa0c0, 0x1aa0c0);
    streets.position.set(BLOCK / 2, 0.5, BLOCK / 2);
    streets.material.transparent = true;
    streets.material.opacity = 0.3;
    streets.material.fog = false;
    streets.material.depthWrite = false;
    this.group.add(streets);
  }

  // ---------------- skyline: the top sites as thousands of small buildings
  buildSkyline() {
    const LOTS = 5;
    const STEP = 250; // 5×5 lots per block, clear of the streets
    const N = SKYLINE.sites.length;
    const free = ALL_BLOCKS.filter((b) => !this.blocks.has(blockKey(b.bx, b.bz)));
    const lotsLeft = new Map();
    const lotsOf = (b) => {
      const k = blockKey(b.bx, b.bz);
      if (!lotsLeft.has(k)) lotsLeft.set(k, [...Array(LOTS * LOTS).keys()]);
      return lotsLeft.get(k);
    };
    const entries = [];
    const place = (s, b) => {
      const lot = lotsOf(b).shift();
      const t = 1 - Math.log(s.rank) / Math.log(N + 1);
      s.H = 50 + 1100 * Math.pow(t, 2.2);
      s.W = 80 + 110 * t;
      s.block = b;
      s.pos = blockCenter(b.bx, b.bz).add(new THREE.Vector3(((lot % LOTS) - 2) * STEP, 0, (Math.floor(lot / LOTS) - 2) * STEP));
      entries.push(s);
    };
    const towerSites = new Map();
    const rest = [];
    SKYLINE.sites.forEach(([domain, oi], i) => {
      const owner = oi >= 0 ? SKYLINE.owners[oi] : null;
      const s = { domain, rank: i + 1, owner: owner ? owner[0] : null, ownerIdx: oi, tower: ownerOf(domain)?.id || null };
      if (s.tower) (towerSites.get(s.tower) || towerSites.set(s.tower, []).get(s.tower)).push(s);
      else rest.push(s);
    });
    // 1. each tower's sites in the blocks around it, biggest companies first
    for (const m of [...this.corps.values()].sort((a, b) => b.corp.value - a.corp.value)) {
      const list = towerSites.get(m.corp.id);
      if (!list) continue;
      const near = free.map((b) => ({ b, dd: (b.bx - m.block.bx) ** 2 + (b.bz - m.block.bz) ** 2 })).sort((p, q) => p.dd - q.dd || p.b.a - q.b.a);
      let k = 0;
      for (const s of list) {
        while (!lotsOf(near[k].b).length) k++;
        place(s, near[k].b);
      }
    }
    // 2. everyone else by rank from the centre outwards, each owner's sites side by side
    const groups = new Map();
    for (const s of rest) if (s.ownerIdx >= 0) (groups.get(s.ownerIdx) || groups.set(s.ownerIdx, []).get(s.ownerIdx)).push(s);
    let cur = 0;
    const placed = new Set();
    for (const s of rest) {
      if (placed.has(s)) continue;
      for (const g of s.ownerIdx >= 0 ? groups.get(s.ownerIdx) : [s]) {
        while (!lotsOf(free[cur]).length) cur++;
        place(g, free[cur]);
        placed.add(g);
      }
    }
    // colours: a tower's sites in its colour, other owners' groups in their own, the rest pale blue
    for (const s of entries) {
      const group = s.ownerIdx >= 0 ? groups.get(s.ownerIdx) : null;
      s.color = s.tower
        ? this.corps.get(s.tower).color.clone().multiplyScalar(0.8)
        : group && group.length > 1
          ? hsl(((hash(s.owner) >>> 3) % 1000) / 1000, 0.6, 0.55)
          : hsl(0.53 + ((hash(s.domain) >>> 5) % 80) / 1000, 0.3, 0.5);
    }
    // instanced buildings, one mesh per shape per 4×4-block district so hover tests stay cheap;
    // about half are plain boxes, the rest pyramids, domes, spheres, cylinders, ziggurats…
    const boxMat = skylineMaterial(false);
    const shapeMat = skylineMaterial(true);
    const chunks = new Map();
    for (const s of entries) {
      s.shape = shapeOf(s.domain, s.H / s.W);
      const k = `${Math.floor(s.block.bx / 4)},${Math.floor(s.block.bz / 4)},${s.shape}`;
      (chunks.get(k) || chunks.set(k, []).get(k)).push(s);
    }
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    this.sky = { entries, byDomain: new Map(), byBlock: new Map(), meshes: [], N };
    for (const list of chunks.values()) {
      const box = list[0].shape === 'box';
      const mesh = new THREE.InstancedMesh(shapeGeom(list[0].shape, !box), box ? boxMat : shapeMat, list.length);
      list.forEach((s, i) => {
        s.mesh = mesh;
        s.index = i;
        mesh.setMatrixAt(i, m4.compose(s.pos, q, new THREE.Vector3(s.W, s.H, s.W)));
        mesh.setColorAt(i, s.color);
      });
      mesh.computeBoundingSphere();
      mesh.userData = { kind: 'sky', items: list };
      this.group.add(mesh);
      this.farTargets.push(mesh);
      this.sky.meshes.push(mesh);
    }
    for (const s of entries) {
      this.sky.byDomain.set(s.domain, s);
      const k = blockKey(s.block.bx, s.block.bz);
      (this.sky.byBlock.get(k) || this.sky.byBlock.set(k, []).get(k)).push(s);
    }
    // names over the top 150 sites, and over every other owner with 6 or more of them
    for (const s of entries) {
      if (s.rank > 150) continue;
      s.label = labelSprite(s.domain, { color: '#' + s.color.clone().offsetHSL(0, 0, 0.2).getHexString(), size: 22, fog: true, maxChars: 40 });
      s.label.position.set(s.pos.x, s.H + 40, s.pos.z);
      this.group.add(s.label);
    }
    for (const g of groups.values()) {
      if (g.length < 6 || g[0].tower) continue;
      const c = g.reduce((v, s) => v.add(s.pos), new THREE.Vector3()).divideScalar(g.length);
      const lab = labelSprite(g[0].owner.toUpperCase(), { color: '#' + g[0].color.clone().offsetHSL(0, 0, 0.15).getHexString(), size: 34, fog: true, maxChars: 40 });
      lab.position.set(c.x, Math.max(...g.map((s) => s.H)) + 160, c.z);
      this.group.add(lab);
    }
    // the old suburbs move to a ring just outside the ranked city
    const R = Math.max(...entries.map((s) => s.block.d));
    this.suburbRing = ALL_BLOCKS.filter((b) => b.d >= R + 1 && b.d <= R + 6);
  }
  // hide or show the skyline buildings on a block (a page district is built there)
  skyHide(block, hidden) {
    const list = this.sky?.byBlock.get(blockKey(block.bx, block.bz));
    if (!list) return;
    for (const s of list) if (!s.promoted) this.skyShow(s, !hidden);
  }
  skyShow(s, on) {
    const m4 = new THREE.Matrix4().compose(
      on ? s.pos : s.pos.clone().setY(-1e5),
      new THREE.Quaternion(),
      on ? new THREE.Vector3(s.W, s.H, s.W) : new THREE.Vector3(1e-3, 1e-3, 1e-3)
    );
    s.mesh.setMatrixAt(s.index, m4);
    s.mesh.instanceMatrix.needsUpdate = true;
    s.hidden = !on;
    if (s.label) s.label.visible = on;
  }

  // ---------------- public interconnects as street traffic
  // Towers whose networks connect directly (peer, or one sells the other transit) get a route
  // along the streets between them: the road lights up amber (brighter where routes share it)
  // and cars run both ways, white headlights one way and red taillights the other.
  buildInterconnects() {
    this.cars = new Packets(this.group, 6000);
    this.roads = [];
    this.links = new Map(); // tower id -> [{ other, peer, sells, buys }]
    const units = new Map(); // half-block street piece -> number of routes on it
    const LANE = 36;
    const W = (gx, gz) => new THREE.Vector3(gx * BLOCK, 4, gz * BLOCK);
    for (const [a, b, peer, aSellsB, bSellsA] of INTERCONNECTS.links) {
      const A = this.corps.get(a);
      const B = this.corps.get(b);
      if (!A || !B) continue;
      (this.links.get(a) || this.links.set(a, []).get(a)).push({ other: B, peer, sells: aSellsB, buys: bSellsA });
      (this.links.get(b) || this.links.set(b, []).get(b)).push({ other: A, peer, sells: bSellsA, buys: aSellsB });
      // A's side street (facing B) → a cross street next to B → B's side street, in grid units
      const dx = B.block.bx - A.block.bx;
      const dz = B.block.bz - A.block.bz;
      const ax = A.block.bx + 0.5 * (Math.sign(dx) || 1);
      const cz = dz ? B.block.bz - 0.5 * Math.sign(dz) : A.block.bz + 0.5;
      const bx = dx ? B.block.bx - 0.5 * Math.sign(dx) : ax;
      const pts = [];
      for (const p of [[ax, A.block.bz], [ax, cz], [bx, cz], [bx, B.block.bz]]) {
        const last = pts[pts.length - 1];
        if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
      }
      if (pts.length < 2) continue;
      for (let i = 1; i < pts.length; i++) {
        const [x0, z0] = pts[i - 1];
        const [x1, z1] = pts[i];
        const n = Math.round(Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)) * 2);
        for (let k = 0; k < n; k++) {
          const u0 = [x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n];
          const u1 = [x0 + ((x1 - x0) * (k + 1)) / n, z0 + ((z1 - z0) * (k + 1)) / n];
          const key = [u0, u1].map((u) => u.map((v) => v.toFixed(1)).join(',')).sort().join('|');
          units.set(key, (units.get(key) || 0) + 1);
        }
      }
      // two lanes either side of the centre line
      const lane = (side) => {
        const path = new THREE.CurvePath();
        const v = pts.map(([x, z]) => W(x, z));
        const normal = (i) => {
          const d = v[i + 1].clone().sub(v[i]).normalize();
          return new THREE.Vector3(d.z, 0, -d.x).multiplyScalar(LANE * side);
        };
        const off = v.map((p, i) => {
          const o = p.clone();
          if (i > 0) o.add(normal(i - 1));
          if (i < v.length - 1) o.add(normal(i));
          return o;
        });
        for (let i = 1; i < off.length; i++) path.add(new THREE.LineCurve3(off[i - 1], off[i]));
        return path;
      };
      const there = lane(1);
      const back = lane(-1);
      const len = there.getLength();
      const links = peer + aSellsB + bSellsA;
      this.roads.push({ there, back, dur: len / 1100, rate: 0.12 + 0.05 * Math.min(10, links), acc: [Math.random(), Math.random()] });
    }
    // the lit roads
    const pos = [];
    const col = [];
    const amber = new THREE.Color(0xffa040);
    for (const [key, n] of units) {
      const [p, q] = key.split('|').map((s) => s.split(',').map(Number));
      pos.push(p[0] * BLOCK, 3, p[1] * BLOCK, q[0] * BLOCK, 3, q[1] * BLOCK);
      const k = Math.min(1, 0.18 + 0.09 * n);
      for (let j = 0; j < 2; j++) col.push(amber.r * k, amber.g * k, amber.b * k);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.roadLines = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    this.group.add(this.roadLines);
  }
  // ---------------- live routing: one report a second from the main process (ris.js)
  // Returns the alerts that are new in this report.
  onRoutes(r) {
    const R = this.routes;
    R.status = r.status;
    R.host = r.host;
    R.rate = r.rate;
    R.totals = r.totals;
    for (const [id, c] of Object.entries(r.towers || {})) {
      const m = this.corps.get(id);
      if (!m) continue;
      const s = (m.bgp ||= { ann: 0, wd: 0, minute: [], qa: 0, qw: 0, acc: 0 });
      s.ann += c.ann;
      s.wd += c.wd;
      s.minute.push([this.time, c.ann, c.wd]);
      // sparks: a few per second, more for busier towers, spread over the next second
      s.qa += Math.min(8, Math.ceil(1.5 * Math.log2(1 + c.ann)));
      s.qw += Math.min(8, Math.ceil(1.5 * Math.log2(1 + c.wd)));
      m.heat = Math.min(1, m.heat + 0.03 * Math.log2(1 + c.ann + c.wd));
    }
    for (const [id, list] of Object.entries(r.recent || {})) {
      const m = this.corps.get(id);
      if (m) (m.bgp ||= { ann: 0, wd: 0, minute: [], qa: 0, qw: 0, acc: 0 }).recent = list;
    }
    for (const a of r.alerts || []) {
      a.name = a.tower ? this.corps.get(a.tower)?.name || a.tower : a.label;
      R.alerts.unshift(a);
      const m = a.tower && this.corps.get(a.tower);
      if (m) {
        m.alertUntil = this.time + 120;
        m.lastAlert = a;
        this.alertMarker(m);
      }
    }
    if (R.alerts.length > 30) R.alerts.length = 30;
    return r.alerts || [];
  }
  // Prefix announcements and withdrawals for this tower in the last minute.
  routeMinute(m) {
    const s = m.bgp;
    if (!s) return { ann: 0, wd: 0 };
    while (s.minute.length && this.time - s.minute[0][0] > 60) s.minute.shift();
    return s.minute.reduce((o, [, a, w]) => ((o.ann += a), (o.wd += w), o), { ann: 0, wd: 0 });
  }
  // a red beacon rising from the roof and a glowing wall round the plaza, shown while a burst is recent
  alertMarker(m) {
    if (m.alert) return (m.alert.visible = true);
    const g = new THREE.Group();
    const mat = beamMaterial(new THREE.Color(ALERT_COLOR).multiplyScalar(2.4));
    const beacon = new THREE.Mesh(alertGeo, mat);
    beacon.scale.set(70, 3200, 70);
    beacon.position.y = m.roof.y + 20;
    const ring = new THREE.Mesh(alertGeo, mat);
    ring.scale.set(660, 320, 660);
    g.add(beacon, ring);
    g.position.set(m.pos.x, 0, m.pos.z);
    g.userData = { ring, mat };
    this.group.add(g);
    m.alert = g;
  }
  // a spark up the side of the tower (announcement) or down it (withdrawal)
  routeSpark(m, withdraw) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.max(60, m.half * (0.75 + Math.random() * 0.35));
    const x = m.pos.x + Math.cos(a) * r;
    const z = m.pos.z + Math.sin(a) * r;
    const top = m.roof.y * (0.55 + Math.random() * 0.45);
    const curve = new THREE.LineCurve3(new THREE.Vector3(x, 10, z), new THREE.Vector3(x, top, z));
    this.bgp.spawn(curve, withdraw ? WITHDRAW_COLOR : ANNOUNCE_COLOR, 1.1 + Math.random() * 0.7, withdraw, 60000);
  }
  // Panel lines: this tower's live routing.
  routeLines(m) {
    const R = this.routes;
    if (R.status === 'off') return ['', 'Live routing is off (B turns it on).'];
    const s = m.bgp;
    const min = this.routeMinute(m);
    const lines = ['', `Live routing (RIPE RIS Live, collector ${R.host}):`];
    if (!s) lines.push(`  no updates for its networks yet${R.status === 'live' ? '' : ` (${R.status})`}`);
    else {
      lines.push(`  last minute: ${min.ann} prefix announcements, ${min.wd} withdrawals · since start: ${s.ann} / ${s.wd}`);
      for (const u of s.recent || [])
        lines.push(
          u.kind === 'A'
            ? `  ${clock(u.t)} announce ${u.prefix}${u.more ? ` +${u.more}` : ''}  path ${u.path}`
            : `  ${clock(u.t)} withdraw ${u.prefix} (AS${u.asn}) by a peer in AS${u.peer}`
        );
    }
    if (m.lastAlert) {
      const a = m.lastAlert;
      lines.push(`  BURST ${clock(a.t)}: ${a.prefixes} prefixes each withdrawn by 3+ peers within a minute (usual ~${a.base})`);
    }
    return lines;
  }

  // ---------------- physical infrastructure: undersea cables and internet exchanges
  buildInfra() {
    const g = (this.infra = new THREE.Group());
    this.group.add(g);
    this.ixTargets = [];
    const lineMat = (color, opacity) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, fog: false, depthWrite: false, blending: THREE.AdditiveBlending });
    // cables: every route under the floor; a tower's own cables in its colour
    const plain = [];
    const planned = [];
    const owned = new Map(); // tower id → positions
    this.cableCurves = []; // { curve, len, color } for the light running along them
    this.ownedCables = new Map(); // tower id → [cable]
    for (const c of INFRA.cables) {
      const m = c.towers.map((t) => this.corps.get(t)).find(Boolean);
      for (const t of c.towers) if (this.corps.has(t)) (this.ownedCables.get(t) || this.ownedCables.set(t, []).get(t)).push(c);
      const sink = m ? owned.get(m.corp.id) || owned.set(m.corp.id, []).get(m.corp.id) : c.planned ? planned : plain;
      c.pts = [];
      for (const line of c.lines) {
        const pts = line.map(([lon, lat]) => mapPos(lon, lat));
        for (let i = 1; i < pts.length; i++) sink.push(pts[i - 1], pts[i]);
        const curve = new Poly(pts);
        if (!c.planned && curve.len > 50) this.cableCurves.push({ curve, color: m ? m.color : CABLE_COLOR });
        c.pts.push(...pts);
      }
    }
    const segs = (pts, mat) => g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat));
    segs(plain, lineMat(CABLE_COLOR, 0.38));
    segs(planned, lineMat(CABLE_COLOR, 0.13));
    for (const [id, pts] of owned) segs(pts, lineMat(this.corps.get(id).color.clone().multiplyScalar(1.3), 0.85));
    this.cableTotal = this.cableCurves.reduce((s, c) => s + c.curve.len, 0);
    this.cableAcc = 0;
    this.cablePk = new Packets(g, 2500);
    // landing stations
    const lp = INFRA.landings.map(([lon, lat]) => mapPos(lon, lat));
    g.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(lp), new THREE.PointsMaterial({ color: 0x9fe8ff, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.8, fog: false, depthWrite: false })));
    // names on the longest cables
    const km = (c) => +String(c.len).replace(/[^\d]/g, '') || 0;
    for (const c of [...INFRA.cables].filter((c) => !c.planned && c.pts.length).sort((a, b) => km(b) - km(a)).slice(0, 18)) {
      const mid = c.pts[c.pts.length >> 1];
      const lab = labelSprite(c.name, { color: '#7fdcff', size: 70, fog: false, maxChars: 40, bg: null });
      lab.material.opacity = 0.55;
      lab.position.set(mid.x, MAP_Y + 60, mid.z);
      g.add(lab);
    }
    // a tower's own cables: conduits from its foot down to the nearest point of each
    const conduit = [];
    this.conduits = [];
    for (const [id, list] of this.ownedCables) {
      const m = this.corps.get(id);
      const foot = new THREE.Vector3(m.pos.x, 0, m.pos.z);
      for (const c of list) {
        let best = null;
        for (const p of c.pts) if (!best || Math.hypot(p.x - foot.x, p.z - foot.z) < Math.hypot(best.x - foot.x, best.z - foot.z)) best = p;
        if (!best) continue;
        const curve = new THREE.QuadraticBezierCurve3(foot, new THREE.Vector3(foot.x, MAP_Y, foot.z), best);
        conduit.push(...curve.getPoints(16).flatMap((p, i, a) => (i ? [a[i - 1], p] : [])));
        this.conduits.push({ curve, color: m.color });
      }
    }
    segs(conduit, lineMat(0xffffff, 0.16));
    // exchanges: blocky clouds above their real places, a shaft down to the map, links to member towers
    const shaft = [];
    const links = [];
    const linkCol = [];
    this.exchanges = [];
    INFRA.exchanges.forEach((x, i) => {
      const r = 70 + 8 * Math.sqrt(x.members);
      const y = 1500 + (i % 3) * 340;
      const at = mapPos(x.lon, x.lat, y);
      const cr = r * 1.25; // the cloud's half-width (r sizes it by members, 25% larger)
      const item = { ...x, kind: 'ix', pos: at, r: cr, towerItems: x.towers.map((t) => this.corps.get(t)).filter(Boolean) };
      // a cloud about 2cr across, its underside a little below the exchange's height
      const cloud = blockCloud(i + 1, (2 * cr) / 9);
      // the biggest clouds have so much glowing surface they wash out: dim those (São Paulo most)
      item.dim = Math.min(1, 330 / r);
      const body = new THREE.Mesh(cloud.geo, new THREE.MeshBasicMaterial({ color: IX_COLOR, vertexColors: true, transparent: true, opacity: 0.32 * item.dim, fog: false, depthWrite: false }));
      const halo = new THREE.LineSegments(cloud.edges, new THREE.LineBasicMaterial({ color: IX_COLOR, transparent: true, opacity: 0.85, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
      const turn = ((i * 2654435761) >>> 0) % 4; // quarter turns, so the clouds don't all face one way
      for (const o of [body, halo]) {
        o.position.set(at.x, y - cr * 0.3, at.z);
        o.rotation.y = (turn * Math.PI) / 2;
      }
      body.userData = { kind: 'ix', item };
      g.add(body, halo);
      this.ixTargets.push(body);
      const lab = labelSprite(`${x.name} · ${x.members}`, { color: '#ffd98a', size: 85, fog: false, maxChars: 44 });
      lab.position.set(at.x, y - cr * 0.3 + cloud.top + 110, at.z);
      g.add(lab);
      shaft.push(at, mapPos(x.lon, x.lat));
      for (const m of item.towerItems) {
        const from = new THREE.Vector3(m.pos.x, Math.min(m.roof.y * 0.85, y), m.pos.z);
        const dir = new THREE.Vector3(from.x - at.x, 0, from.z - at.z).normalize();
        links.push(from, at.clone().addScaledVector(dir, cr));
        const c = m.color.clone().multiplyScalar(0.4);
        linkCol.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
      item.halo = halo;
      this.exchanges.push(item);
    });
    segs(shaft, lineMat(IX_COLOR, 0.3));
    const lg = new THREE.BufferGeometry().setFromPoints(links);
    lg.setAttribute('color', new THREE.Float32BufferAttribute(linkCol, 3));
    g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.16, fog: false, depthWrite: false, blending: THREE.AdditiveBlending })));
    this.ixFocus = null;
    this.farTargets.push(...this.ixTargets);
  }
  // pointing at an exchange lights its links to its member towers
  focusIx(item, on) {
    if (this.ixFocus) {
      this.infra.remove(this.ixFocus);
      this.ixFocus.geometry.dispose();
      this.ixFocus = null;
    }
    if (!on || !item) return;
    const pts = [];
    // end at the cloud's edge, like the faint links: 20 bright lines meeting in its middle wash it out
    for (const m of item.towerItems) {
      const from = new THREE.Vector3(m.pos.x, Math.min(m.roof.y * 0.85, item.pos.y), m.pos.z);
      const dir = new THREE.Vector3(from.x - item.pos.x, 0, from.z - item.pos.z).normalize();
      pts.push(from, item.pos.clone().addScaledVector(dir, item.r));
    }
    this.ixFocus = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: IX_COLOR, transparent: true, opacity: 0.95, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.infra.add(this.ixFocus);
  }
  setInfra(on) {
    this.infraOn = on;
    this.infra.visible = on;
    const set = new Set(this.ixTargets);
    this.farTargets = this.farTargets.filter((o) => !set.has(o));
    if (on) this.farTargets.push(...this.ixTargets);
  }
  infraUpdate(dt) {
    if (this.infraOn === false) return;
    // light running along the cables, about 30 at a time, more on the longer ones
    this.cableAcc += dt * 12;
    while (this.cableAcc > 1) {
      this.cableAcc -= 1;
      let pick = Math.random() * this.cableTotal;
      const c = this.cableCurves.find((k) => (pick -= k.curve.len) <= 0) || this.cableCurves[0];
      this.cablePk.spawn(c.curve, c.color, Math.min(16, Math.max(2.5, c.curve.len / 2500)), Math.random() < 0.5, 4000);
    }
    // and down a tower's conduits now and then
    if (this.conduits.length && Math.random() < dt * 2) {
      const k = this.conduits[(Math.random() * this.conduits.length) | 0];
      this.cablePk.spawn(k.curve, k.color, 2.4, false, 4000);
    }
    this.cablePk.update(dt);
    const p = 0.75 + 0.25 * Math.sin(this.time * 1.6);
    for (const x of this.exchanges) x.halo.material.opacity = (0.6 + 0.3 * p) * x.dim;
  }
  // Panel lines: a tower's exchanges and cables.
  infraLines(m) {
    const id = m.corp.id;
    const ixs = this.exchanges.filter((x) => x.towers.includes(id));
    const cables = this.ownedCables.get(id) || [];
    const lines = ['', `Internet exchanges: its networks are members of ${INFRA.towerIx[id] || 0}${ixs.length ? `, including ${ixs.length} of the ${this.exchanges.length} largest shown:` : ''}`];
    if (ixs.length) lines.push('  ' + ixs.map((x) => `${x.name} (${x.city})`).join(', '));
    if (cables.length) {
      lines.push('', `Undersea cables it owns or co-owns (${cables.length}):`);
      for (const c of cables.slice(0, 24)) lines.push(`  ${c.name}${c.len ? ` · ${c.len}` : ''}${c.rfs ? ` · ${c.planned ? 'planned ' : ''}${c.rfs}` : ''}${c.owners > 1 ? ` · ${c.owners} owners` : ''}`);
    }
    return lines;
  }

  // ---------------- who knows you: the cookie jars on this PC
  // Every registrable domain holding cookies is given to its owner (a tower, an owner from the
  // Tracker Radar map, or itself). A company with identifiers on you gets tags clinging to its
  // building, more for more; trackers' tags are crimson, a site's own pale. Tracking code a site
  // runs for a company (Google Analytics, Meta Pixel, …) counts for that company, and the sites
  // it sits on are what the threads reach when you point at the building.
  companyFor(d) {
    const m = ownerOf(d) && this.corps.get(ownerOf(d).id);
    if (m) return { key: m.corp.id, name: m.name, m };
    const e = ownerEntity(d);
    return e ? { key: 'e:' + e[0], name: e[0] } : { key: 'd:' + d, name: d };
  }
  onCookies(r) {
    this.cookieReport = r;
    const cos = new Map();
    const co = (d) => {
      const c = this.companyFor(d);
      if (!cos.has(c.key)) cos.set(c.key, { ...c, domains: new Map(), n: 0, ids: 0, oldest: 0, last: 0, browsers: new Set(), pixels: new Map(), seenOn: new Set(), tracker: false });
      return cos.get(c.key);
    };
    this.whoOnSite = new Map(); // site → Set of companies' code / cookies found on it
    const onSite = (site, what) => (this.whoOnSite.get(site) || this.whoOnSite.set(site, new Set()).get(site)).add(what);
    for (const s of r.sources) {
      for (const [d, [n, ids, oldest, last]] of Object.entries(s.domains)) {
        const c = co(d);
        const e = c.domains.get(d) || c.domains.set(d, { d, n: 0, ids: 0 }).get(d);
        e.n += n;
        e.ids += ids;
        c.n += n;
        c.ids += ids;
        if (oldest && (!c.oldest || oldest < c.oldest)) c.oldest = oldest;
        c.last = Math.max(c.last, last);
        c.browsers.add(s.browser);
        if (isTracker(d)) c.tracker = true;
      }
      for (const [p, sites] of Object.entries(s.pixels)) {
        const t = PIXEL_TOWER[p] && this.corps.get(PIXEL_TOWER[p]);
        const c = t ? cos.get(t.corp.id) || (co(t.corp.domains[0]), cos.get(t.corp.id)) : co(PIXEL_DOMAIN[p] || p);
        const set = c.pixels.get(p) || c.pixels.set(p, new Set()).get(p);
        for (const site of sites) set.add(site), onSite(site, p);
        c.tracker = true;
      }
    }
    for (const [d, sites] of Object.entries(r.seen || {})) {
      const c = co(d);
      for (const site of sites) c.seenOn.add(site), onSite(site, `${c.name} cookies (${d})`);
      if (isTracker(d)) c.tracker = true;
    }
    for (const c of cos.values()) {
      c.sites = new Set([...c.pixels.values()].flatMap((s) => [...s]).concat([...c.seenOn]));
      c.score = c.ids + 3 * c.sites.size;
    }
    this.who = [...cos.values()].filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
    this.buildTags();
    return r.sources.map((s) => `${s.key}: ${s.status}`);
  }
  // the building a company's tags cling to: its tower, its skyline building, or (trackers only)
  // a suburb building of its own
  whoAnchor(c) {
    if (c.m) return { item: c.m, pos: c.m.pos, half: c.m.half, top: c.m.roof.y };
    if (!c.tracker && !c.seenOn.size) return null;
    const d = [...c.domains.values()].sort((a, b) => b.ids - a.ids)[0]?.d || PIXEL_DOMAIN[[...c.pixels.keys()][0]];
    if (!d) return null;
    const s = this.sky?.byDomain.get(d);
    if (s && !s.hidden && !s.promoted) return { item: s, pos: s.pos, half: s.W / 2, top: s.H };
    const m = this.minors.get(d) || this.minorFor(d, c.name);
    return m ? { item: m, pos: m.pos, half: 55, top: Math.max(m.size || 0, 90) } : null;
  }
  buildTags() {
    for (const m of this.corps.values()) m.who = null;
    for (const m of this.minors.values()) m.who = null;
    for (const s of this.sky?.entries || []) s.who = null;
    if (!this.tags) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      this.tags = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, MAX_TAGS);
      this.tags.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.tags.frustumCulled = false;
      this.group.add(this.tags);
    }
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    let n = 0;
    let nonTower = 0;
    for (const c of this.who) {
      if (!c.m && nonTower >= 24) continue;
      const a = this.whoAnchor(c);
      if (!a) continue;
      if (!c.m) nonTower++;
      a.item.who = c;
      c.anchor = a;
      const k = Math.min(60, Math.ceil(4 * Math.log2(1 + c.score)));
      const r = rng(hash(c.key));
      const color = c.tracker ? TAG_COLOR : TAG_SITE_COLOR;
      const size = Math.max(16, Math.min(48, a.half * 0.2));
      for (let i = 0; i < k && n < MAX_TAGS; i++, n++) {
        const ang = r() * Math.PI * 2;
        const rad = a.half * (0.85 + r() * 0.25);
        const y = a.top * (0.08 + r() * 0.88);
        q.setFromAxisAngle(UP, -ang);
        m4.compose(new THREE.Vector3(a.pos.x + Math.cos(ang) * rad, y, a.pos.z + Math.sin(ang) * rad), q, new THREE.Vector3(6, size, size * 0.7));
        this.tags.setMatrixAt(n, m4);
        this.tags.setColorAt(n, color);
      }
    }
    this.tags.count = n;
    this.tags.instanceMatrix.needsUpdate = true;
    if (this.tags.instanceColor) this.tags.instanceColor.needsUpdate = true;
  }
  // pointing at a company that knows you: threads from it to the sites its code sits on
  focusWho(item, on) {
    if (this.whoFocus) {
      this.group.remove(this.whoFocus);
      this.whoFocus.geometry.dispose();
      this.whoFocus = null;
    }
    const c = on && item?.who;
    if (!c || !c.sites.size) return;
    const from = new THREE.Vector3(c.anchor.pos.x, c.anchor.top * 0.9, c.anchor.pos.z);
    const pts = [];
    for (const site of c.sites) {
      const s = this.sky?.byDomain.get(site);
      const m = this.minors.get(site);
      const to = s ? new THREE.Vector3(s.pos.x, s.H, s.pos.z) : m ? new THREE.Vector3(m.pos.x, m.size || 90, m.pos.z) : null;
      if (to) pts.push(from, to);
      if (pts.length > 600) break;
    }
    if (!pts.length) return;
    this.whoFocus = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: TAG_COLOR, transparent: true, opacity: 0.8, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.group.add(this.whoFocus);
  }
  // Panel lines: what this company's cookies say about you.
  whoLines(item) {
    const c = item.who;
    const lines = [];
    const date = (t) => new Date(t * 1000).toISOString().slice(0, 10);
    if (c) {
      lines.push('', `Who knows you (cookie jars on this PC: ${[...c.browsers].join(', ') || 'none read'}):`);
      if (c.n) lines.push(`  ${c.ids} identifier cookies (persistent 30+ days), ${c.n} cookies in all, on ${c.domains.size} of its domains${c.oldest ? ` · oldest set ${date(c.oldest)}` : ''}${c.last ? ` · last used ${date(c.last)}` : ''}`);
      for (const d of [...c.domains.values()].sort((a, b) => b.n - a.n).slice(0, 8)) lines.push(`    ${d.d}: ${d.n} cookies, ${d.ids} identifiers${isTracker(d.d) ? ' · tracker' : ''}`);
      for (const [p, sites] of c.pixels) lines.push(`  Its ${p} code left a cookie on ${sites.size} sites you visited: ${[...sites].slice(0, 30).join(', ')}${sites.size > 30 ? ', …' : ''}`);
      if (c.seenOn.size) lines.push(`  Set cookies while CYBERDECK loaded: ${[...c.seenOn].slice(0, 30).join(', ')}`);
      if (c.sites.size) lines.push('  (point at the building for threads to those sites)');
    }
    const here = this.whoOnSite?.get(item.domain || regDomain(item.site?.replace(/^https?:\/\//, '') || ''));
    if (here) lines.push('', `Tracking found on this site: ${[...here].join(', ')}`);
    return lines;
  }

  // ---------------- live request log
  // A wall of data floating beside the home block and turning to face you: one line per request
  // the browser finished, newest at the bottom, with time, kind, status, size, duration, host
  // and path, owner, and flags. Trackers run red, failures grey, unencrypted orange, new lines
  // flash as they arrive.
  onLogRow(r) {
    const o = ownerOf(r.host);
    r.owner = o ? this.corps.get(o.id)?.name || o.id : ownerEntity(r.host)?.[0] || '';
    r.tracker = isTracker(r.host);
    r.t = this.time;
    this.reqLog.push(r);
    if (this.reqLog.length > LOG_KEEP) this.reqLog.splice(0, this.reqLog.length - LOG_KEEP);
    this.logCount = (this.logCount || 0) + 1;
    this.logBytes = (this.logBytes || 0) + (r.bytes || 0);
    if (r.tracker) this.logTrackers = (this.logTrackers || 0) + 1;
    this.logDirty = true;
  }
  buildLogWall() {
    const c = document.createElement('canvas');
    c.width = LOG_W;
    c.height = LOG_H;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshBasicMaterial({ map: tex, fog: false, side: THREE.DoubleSide }); // opaque: the city mustn't wash the text out
    const w = 1800;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, (w * LOG_H) / LOG_W), mat);
    panel.position.copy(HOME).add(new THREE.Vector3(-1500, 760, -500));
    panel.visible = this.logOn;
    this.group.add(panel);
    this.logWall = { c, g: c.getContext('2d'), tex, mat, panel, drawn: 0 };
  }
  drawLogWall() {
    const { g } = this.logWall;
    const mono = (px, bold) => `${bold ? 'bold ' : ''}${px}px "Cascadia Mono", Consolas, monospace`;
    const fit = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
    g.clearRect(0, 0, LOG_W, LOG_H);
    g.fillStyle = '#020a10';
    g.fillRect(0, 0, LOG_W, LOG_H);
    for (let y = 0; y < LOG_H; y += 4) {
      g.fillStyle = 'rgba(120, 255, 220, 0.025)';
      g.fillRect(0, y, LOG_W, 1);
    }
    g.strokeStyle = '#2fd6c4';
    g.lineWidth = 4;
    g.strokeRect(2, 2, LOG_W - 4, LOG_H - 4);
    g.textBaseline = 'top';
    g.font = mono(34, true);
    g.fillStyle = '#e8fffb';
    g.fillText('LIVE REQUEST LOG', 28, 22);
    g.font = mono(22);
    g.fillStyle = '#7fd8cc';
    g.textAlign = 'right';
    g.fillText(`${this.logCount || 0} requests · ${fmtBytes(this.logBytes || 0)} · ${this.logTrackers || 0} to trackers`, LOG_W - 28, 30);
    g.textAlign = 'left';
    const cols = [
      ['TIME', 28],
      ['KIND', 196],
      ['STAT', 316],
      ['SIZE', 400],
      ['MS', 530],
      ['HOST / PATH', 640],
      ['OWNER', 1500],
      ['FLAGS', 1790],
    ];
    g.font = mono(20, true);
    g.fillStyle = '#2fd6c4';
    for (const [t, x] of cols) g.fillText(t, x, 78);
    g.fillRect(28, 106, LOG_W - 56, 2);
    const top = 118;
    const n = Math.floor((LOG_H - top - 16) / LOG_ROW);
    const rows = this.reqLog.slice(-n);
    g.font = mono(21);
    const clock = (ms) => new Date(ms).toTimeString().slice(0, 8) + '.' + String(Math.floor((ms % 1000) / 100));
    rows.forEach((r, i) => {
      const y = top + (n - rows.length + i) * LOG_ROW;
      const age = this.time - r.t;
      if (age < 1.2) {
        g.fillStyle = `rgba(120, 255, 230, ${0.22 * (1 - age / 1.2)})`;
        g.fillRect(20, y - 3, LOG_W - 40, LOG_ROW);
      }
      const fail = r.error && r.error !== 'canceled';
      const color = fail ? (r.tracker ? '#b8605a' : '#8b9aa6') : r.tracker ? '#ff5a4a' : r.http ? '#ffa640' : r.type === 'Document' ? '#ffffff' : r.cached ? '#6f9aa0' : '#bfeee6';
      g.fillStyle = color;
      g.fillText(clock(r.at), 28, y);
      g.fillText(LOG_TYPE[r.type] || (r.type || '?').slice(0, 6).toUpperCase(), 196, y);
      g.fillText(fail ? 'ERR' : r.error === 'canceled' ? '—' : String(r.status || ''), 316, y);
      g.textAlign = 'right';
      g.fillText(r.cached ? 'cache' : r.bytes ? fmtBytes(r.bytes) : '', 500, y);
      g.fillText(r.ms != null ? String(r.ms) : '', 600, y);
      g.textAlign = 'left';
      const hp = r.host + (r.path && r.path !== '/' ? r.path : '');
      g.fillText(fit(`${r.method && r.method !== 'GET' ? r.method + ' ' : ''}${hp}`, 64), 640, y);
      g.fillText(fit(r.owner || '·', 22), 1500, y);
      const why = fail && (r.blocked ? 'BLOCKED' : LOG_ERR[r.error] || r.error.replace(/^ERR_/, '').slice(0, 9));
      const flags = [r.tracker && 'TRACKER', r.http && 'HTTP', why, r.error === 'canceled' && 'CANCEL'].filter(Boolean).join(' ');
      g.fillText(fit(flags, 17), 1790, y);
    });
    if (!rows.length) {
      g.fillStyle = '#5f8a88';
      g.fillText('waiting for the browser to request something…', 640, top + LOG_ROW * 2);
    }
    this.logWall.tex.needsUpdate = true;
  }
  setLog(on) {
    this.logOn = on;
    if (this.logWall) this.logWall.panel.visible = on;
  }
  logUpdate(dt) {
    if (!this.logWall) this.buildLogWall(), (this.logDirty = true);
    const w = this.logWall;
    if (!this.logOn) return;
    if (this.cam) w.panel.lookAt(this.cam.x, w.panel.position.y, this.cam.z); // turn to face you
    // redraw at most 8 times a second, and while new lines are still flashing
    w.acc = (w.acc || 0) + dt;
    const flashing = this.reqLog.length && this.time - this.reqLog[this.reqLog.length - 1].t < 1.3;
    if ((this.logDirty || flashing) && w.acc > 0.125) {
      w.acc = 0;
      this.logDirty = false;
      this.drawLogWall();
    }
  }

  // ---------------- every program's lookups
  // Each name a program on this PC looked up goes to its building (a tower, a ranked site, or a
  // suburb building for the busiest names), and a thread in the program's colour runs from this
  // PC to it; new lookups send a pulse along it. Live connections are named after the lookup
  // that answered with their address, so Battle.net or Agent reach their own buildings.
  onLookups(r) {
    const prev = new Map(this.lookups.names.map((n) => [n.name, n.count]));
    const names = r.names.filter((n) => Object.keys(n.procs).some((p) => !LOOK_SELF.test(p)));
    const byProc = new Map();
    for (const n of names)
      for (const [p, c] of Object.entries(n.procs)) {
        if (LOOK_SELF.test(p)) continue;
        const e = byProc.get(p) || byProc.set(p, { proc: p, lookups: 0, names: new Set() }).get(p);
        e.lookups += c;
        e.names.add(n.name);
      }
    this.lookups = { status: r.status, names, byProc, events: r.events };
    // where each name goes; suburb buildings only for the busiest registrable domains
    const domCount = new Map();
    for (const n of names) domCount.set(regDomain(n.name), (domCount.get(regDomain(n.name)) || 0) + n.count);
    const allowed = new Set([...domCount].sort((a, b) => b[1] - a[1]).slice(0, LOOK_MAX_PLACES).map(([d]) => d));
    for (const m of [...this.corps.values(), ...this.minors.values()]) m.looked = null;
    const threads = new Map(); // "proc|building" -> { proc, item, n }
    for (const n of names) {
      const known = ownerOf(n.name) || this.minors.has(regDomain(n.name)) || this.sky?.byDomain.has(regDomain(n.name));
      if (!known && !allowed.has(regDomain(n.name))) continue;
      const item = this.nodeFor(n.name);
      if (!item) continue;
      item.looked ||= new Map();
      item.looked.set(n.name, n);
      for (const [p, c] of Object.entries(n.procs)) {
        if (LOOK_SELF.test(p)) continue;
        const key = p + '|' + (item.corp?.id || item.name);
        const th = threads.get(key) || threads.set(key, { proc: p, item, n: 0, fresh: 0 }).get(key);
        th.n += c;
        th.fresh += Math.max(0, n.count - (prev.get(n.name) || 0)) * (c / Math.max(1, n.count));
      }
    }
    this.buildLookThreads(threads, prev.size > 0);
  }
  buildLookThreads(threads, pulse) {
    if (!this.lookGroup) {
      this.lookGroup = new THREE.Group();
      this.lookGroup.visible = this.lookOn;
      this.group.add(this.lookGroup);
      this.lookPk = new Packets(this.lookGroup, 1500);
    }
    if (this.lookLines) this.lookGroup.remove(this.lookLines), this.lookLines.geometry.dispose(), this.lookLines.material.dispose();
    const pts = [];
    const cols = [];
    const from = P.computer.clone();
    for (const th of threads.values()) {
      const to = th.item.anchor.clone();
      const mid = from.clone().lerp(to, 0.5);
      mid.y = Math.max(from.y, to.y) + 300 + from.distanceTo(to) * 0.18;
      // each program bows its threads its own way, so two programs to one building stay apart
      const side = ((hash(th.proc) % 200) - 100) * 4;
      mid.x += side;
      mid.z -= side * 0.6;
      const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
      const c = procColor(th.proc);
      const s = curve.getPoints(32);
      const k = Math.min(1, 0.25 + Math.log10(1 + th.n) * 0.3);
      for (let i = 0; i < s.length - 1; i++) pts.push(s[i], s[i + 1]), cols.push(c.r * k, c.g * k, c.b * k, c.r * k, c.g * k, c.b * k);
      if (pulse && this.lookOn) for (let i = 0; i < Math.min(4, Math.round(th.fresh)); i++) this.pending.push({ at: this.time + i * 0.35 + Math.random() * 0.3, curve, color: c, dur: 1.6, pk: this.lookPk });
    }
    this.lookLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
    );
    this.lookLines.geometry.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.lookGroup.add(this.lookLines);
    this.lookThreads = threads;
  }
  homePos() {
    return P.computer.toArray().map(Math.round);
  }
  procColorHex(p) {
    return procColor(p).getHexString();
  }
  setLookups(on) {
    this.lookOn = on;
    if (this.lookGroup) this.lookGroup.visible = on;
  }
  // Panel lines: which programs on this PC looked this building up
  lookupLines(item) {
    if (!item.looked?.size) return [];
    const lines = ['', 'Looked up by programs on this PC (Windows DNS Client log):'];
    const list = [...item.looked.values()].sort((a, b) => b.count - a.count);
    for (const n of list.slice(0, 12)) {
      const procs = Object.entries(n.procs).filter(([p]) => !LOOK_SELF.test(p)).sort((a, b) => b[1] - a[1]);
      lines.push(`  ${n.name} ×${n.count} · ${procs.map(([p, c]) => `${p}${c > 1 ? ' ×' + c : ''}`).join(', ')}${n.ips.length ? ` → ${n.ips.slice(0, 3).join(', ')}${n.ips.length > 3 ? ', …' : ''}` : ''}`);
    }
    if (list.length > 12) lines.push(`  … and ${list.length - 12} more names`);
    return lines;
  }

  // ---------------- speed and distance
  // Every response's timing from Chromium (DNS, handshake, first byte) and its server's place
  // (DB-IP city table) pin each host to the world map under the floor, with a line down from
  // its building. Lines, pins and packets are coloured by round trip, green to red; slow
  // buildings dim. Light in fibre covers about 200 km per millisecond, so a server that answered
  // faster than a round trip to its listed city allows is a nearby copy (an edge or anycast
  // address), and is pinned beside you instead.
  onTiming(r) {
    let h = this.geoHosts.get(r.host);
    if (!h) {
      if (this.geoHosts.size >= HOSTS_MAX) return; // a page inventing endless host names can't grow this forever
      h = { host: r.host, ip: r.ip, geo: r.geo, n: 0, tcp: [], ttfb: [], dns: [], tls: [], quic: false, item: null };
      this.geoHosts.set(r.host, h);
    }
    h.n++;
    if (r.ip) (h.ip = r.ip), (h.geo = r.geo || h.geo);
    for (const k of ['tcp', 'ttfb', 'dns', 'tls']) if (r[k] != null && h[k].length < 200) h[k].push(r[k]);
    h.quic ||= r.quic;
    if (!h.item) {
      const t = this.targetFor(r.host);
      h.item = t ? t.node || this.resolveDistrict(r.host) : null;
    }
    this.geoDirty = true;
    // a packet down the line to the server, slower for slower servers
    const ln = this.geoLines?.get(r.host);
    if (ln && this.geoOn && this.geoPk.list.length < 400) this.geoPk.spawn(ln.curve, ln.color, 0.9 + Math.min(3, (h.rtt || 50) / 100));
  }
  // round trip, place and verdict for one host
  geoFacts(h) {
    // the fastest handshake or first byte is an upper bound on one round trip
    const rtt = Math.min(...h.tcp, ...h.ttfb.filter((v) => v > 0));
    h.rtt = Number.isFinite(rtt) ? Math.max(0.1, rtt) : null;
    h.km = h.geo && this.homeGeo ? kmBetween(this.homeGeo, h.geo) : null;
    h.minMs = h.km != null ? h.km / (FIBRE_KM_PER_MS / 2) : null;
    h.edge = h.rtt != null && h.minMs != null && h.rtt < h.minMs * 0.9;
    return h;
  }
  // ---------------- the globe view (globe/): plain copies of what the floor map shows
  // what changes: you, each timed host at its server's city, each program's live connection
  globeSnapshot() {
    const hex = (c) => '#' + c.getHexString();
    const place = (g) => ({ lat: g.lat, lon: g.lon, city: g.city.replace(/\s*\(.*\)$/, ''), region: g.region || '', cc: g.cc });
    const home = this.homeGeo ? place(this.homeGeo) : null;
    const hosts = [];
    for (const h of this.geoHosts.values()) {
      this.geoFacts(h);
      if (h.geo) hosts.push({ host: h.host, ...place(h.geo), rtt: h.rtt, km: h.km, edge: h.edge, n: h.n, quic: h.quic, color: hex(latColor(h.rtt ?? 150)), corp: ownerOf(h.host)?.id || null });
    }
    const conns = [];
    for (const c of this.connList || []) {
      const procs = Object.entries(c.byProc || {}).filter(([p]) => !LOOK_SELF.test(p));
      if (c.geo && procs.length) conns.push({ name: c.name || c.ip, ip: c.ip, port: c.port, ...place(c.geo), procs, km: this.homeGeo ? kmBetween(this.homeGeo, c.geo) : null, corp: ownerOf(c.name || c.ip)?.id || null });
    }
    // the downtown companies your traffic has reached, as their buildings show it
    const corps = {};
    for (const [id, m] of this.corps) if (m.requests || m.conns || m.heat > 0.02) corps[id] = { requests: m.requests, hosts: m.hosts.size, conns: m.conns, heat: +m.heat.toFixed(2) };
    return { home, hosts, conns, corps, connColor: hex(CONN_PIN_COLOR) };
  }
  // what doesn't: the undersea cables (a tower's own in its colour) and the internet exchanges
  globeInfra() {
    const hex = (c) => '#' + c.getHexString();
    const cables = INFRA.cables.map((c) => {
      const m = c.towers.map((t) => this.corps.get(t)).find(Boolean);
      return { name: c.name, len: c.len, rfs: c.rfs, planned: !!c.planned, owners: c.owners, ownerList: c.ownerList || '', owner: m ? m.name : null, color: hex(m ? m.color.clone().multiplyScalar(1.3) : CABLE_COLOR), lines: c.lines };
    });
    const exchanges = INFRA.exchanges.map((x) => ({ name: x.name, city: x.city, country: x.country, lat: x.lat, lon: x.lon, members: x.members, towers: x.towers.map((t) => this.corps.get(t)?.name).filter(Boolean) }));
    return { cables, exchanges, companies: this.globeCompanies(), hqSource: HQ.source, cableColor: hex(CABLE_COLOR), ixColor: hex(IX_COLOR) };
  }
  // the downtown companies, each with its building's colour and its logo badge as a small picture,
  // and its head office where Wikidata gives one (hq: false for the rest)
  globeCompanies() {
    const out = [];
    for (const [id, m] of this.corps) {
      const h = HQ.hq[id];
      let badge = null;
      if (m.badge) {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        c.getContext('2d').drawImage(m.badge, 0, 0, 64, 64);
        badge = c.toDataURL('image/png');
      }
      const c = m.corp;
      out.push({ id, name: c.name, value: c.value, worth: formatValue(c), kind: c.kind, color: '#' + m.color.getHexString(), badge, hq: !!h, ...h });
    }
    return out;
  }
  buildGeo() {
    if (!this.geoGroup) {
      this.geoGroup = new THREE.Group();
      this.geoGroup.visible = this.geoOn;
      this.group.add(this.geoGroup);
      this.geoPk = new Packets(this.geoGroup, 2000);
      this.geoLabels = [];
    }
    for (const o of [this.geoSegs, this.geoHeads]) if (o) this.geoGroup.remove(o), o.geometry.dispose(), o.material.dispose();
    for (const l of this.geoLabels) this.geoGroup.remove(l), l.material.map?.dispose(), l.material.dispose();
    this.geoLabels = [];
    this.geoLines = new Map();
    const home = this.homeGeo;
    const homeP = home && mapPos(home.lon, home.lat);
    const places = new Map(); // where pins go: key -> { pos, hosts, rtts, label }
    for (const h of this.geoHosts.values()) {
      this.geoFacts(h);
      if (!h.geo) continue;
      const g = h.edge ? home : h.geo;
      const key = h.edge ? 'edge' : `${g.lat.toFixed(2)},${g.lon.toFixed(2)}`;
      let p = places.get(key);
      if (!p) {
        const pos = mapPos(g.lon, g.lat);
        if (h.edge) pos.add(new THREE.Vector3(2200, 0, 1400)); // beside you, clear of your own city's pins
        p = { key, pos, hosts: [], rtts: [], label: h.edge ? 'NEARBY EDGES' : `${g.city.replace(/\s*\(.*\)$/, '')}, ${g.cc}`, edge: h.edge };
        places.set(key, p);
      }
      p.hosts.push(h);
      if (h.rtt != null) p.rtts.push(h.rtt);
    }
    const pts = [];
    const cols = [];
    const heads = [];
    const headCols = [];
    const seg = (curve, color, n, out = pts, oc = cols) => {
      const s = curve.getPoints(n);
      for (let i = 0; i < s.length - 1; i++) out.push(s[i], s[i + 1]), oc.push(color.r, color.g, color.b, color.r, color.g, color.b);
    };
    const buildingLat = new Map(); // item -> rtts, to dim slow buildings
    for (const p of places.values()) {
      const ms = median(p.rtts) ?? 150;
      const c = latColor(ms);
      const top = p.pos.clone().setY(MAP_Y + PIN_H);
      pts.push(p.pos.clone(), top);
      cols.push(c.r, c.g, c.b, c.r, c.g, c.b);
      heads.push(top);
      headCols.push(c.r, c.g, c.b);
      // the real geography: an arc across the map from you
      if (homeP && !p.edge) {
        const mid = homeP.clone().lerp(p.pos, 0.5);
        mid.y = MAP_Y + 200 + homeP.distanceTo(p.pos) * 0.12;
        seg(new THREE.QuadraticBezierCurve3(homeP.clone(), mid, p.pos.clone()), c.clone().multiplyScalar(0.55), 28);
      }
      // down from each building to its server's pin (one line per building and place)
      const drawn = new Map();
      for (const h of p.hosts) {
        if (!h.item) continue;
        if (h.rtt != null) (buildingLat.get(h.item) || buildingLat.set(h.item, []).get(h.item)).push(h.rtt);
        const b = this.secShape(h.item);
        if (!b) continue;
        if (drawn.has(h.item)) {
          this.geoLines.set(h.host, drawn.get(h.item));
          continue;
        }
        const from = new THREE.Vector3(b.x, 0, b.z);
        const mid = from.clone().lerp(top, 0.5);
        mid.y = MAP_Y * 0.35;
        const curve = new THREE.QuadraticBezierCurve3(from, mid, top.clone());
        const hc = latColor(h.rtt ?? 150);
        seg(curve, hc.clone().multiplyScalar(0.7), 20);
        const ln = { curve, color: hc };
        drawn.set(h.item, ln);
        this.geoLines.set(h.host, ln);
      }
    }
    // every program's live connections (netstat), pinned at their listed city, in violet: Windows
    // doesn't time other programs' connections, so there's no round trip and no edge check
    const connPlaces = new Map();
    for (const c of this.connList || []) {
      const procs = Object.entries(c.byProc || {}).filter(([p]) => !LOOK_SELF.test(p));
      if (!c.geo || !procs.length) continue;
      const key = `${c.geo.lat.toFixed(2)},${c.geo.lon.toFixed(2)}`;
      let p = connPlaces.get(key);
      if (!p) {
        const pos = mapPos(c.geo.lon, c.geo.lat).add(new THREE.Vector3(320, 0, -220)); // beside a timed pin in the same city
        p = { key, pos, conns: [], procs: new Map(), label: `${c.geo.city.replace(/\s*\(.*\)$/, '')}, ${c.geo.cc}` };
        connPlaces.set(key, p);
      }
      p.conns.push(c);
      for (const [pr, n] of procs) p.procs.set(pr, (p.procs.get(pr) || 0) + n);
    }
    for (const p of connPlaces.values()) {
      const top = p.pos.clone().setY(MAP_Y + PIN_H * 0.75);
      const c = CONN_PIN_COLOR;
      pts.push(p.pos.clone(), top);
      cols.push(c.r, c.g, c.b, c.r, c.g, c.b);
      heads.push(top);
      headCols.push(c.r, c.g, c.b);
      if (homeP) {
        const mid = homeP.clone().lerp(p.pos, 0.5);
        mid.y = MAP_Y + 150 + homeP.distanceTo(p.pos) * 0.09;
        seg(new THREE.QuadraticBezierCurve3(homeP.clone(), mid, p.pos.clone()), c.clone().multiplyScalar(0.35), 24);
      }
      const drawn = new Set();
      for (const conn of p.conns) {
        const t = this.targetFor(conn.name || conn.ip);
        const item = t && (t.node || this.resolveDistrict(conn.name || conn.ip));
        const b = item && !drawn.has(item) && this.secShape(item);
        if (!b) continue;
        drawn.add(item);
        const from = new THREE.Vector3(b.x, 0, b.z);
        const mid = from.clone().lerp(top, 0.5);
        mid.y = MAP_Y * 0.3;
        seg(new THREE.QuadraticBezierCurve3(from, mid, top.clone()), c.clone().multiplyScalar(0.55), 20);
      }
    }
    this.connPlaces = connPlaces;
    for (const [item, rtts] of buildingLat) item.dim = Math.max(0.3, 1 - Math.max(0, Math.log10((median(rtts) || 1) / 40)) * 0.7);
    this.geoSegs = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
    );
    this.geoSegs.geometry.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    if (homeP) {
      heads.push(homeP.clone().setY(MAP_Y + PIN_H * 1.15));
      headCols.push(1, 1, 1);
    }
    this.geoHeads = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints(heads),
      new THREE.PointsMaterial({ size: 220, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, sizeAttenuation: true })
    );
    this.geoHeads.geometry.setAttribute('color', new THREE.Float32BufferAttribute(headCols, 3));
    this.geoGroup.add(this.geoSegs, this.geoHeads);
    // labels: you, and the busiest places
    const label = (text, pos, color, size) => {
      const l = labelSprite(text, { color, size, fog: false, maxChars: 40 });
      l.position.copy(pos);
      this.geoGroup.add(l);
      this.geoLabels.push(l);
    };
    if (homeP) label('YOU (your provider)', homeP.clone().setY(MAP_Y + PIN_H * 1.15 + 230), '#ffffff', 230);
    for (const p of [...places.values()].sort((a, b) => b.hosts.length - a.hosts.length).slice(0, 16)) {
      const ms = median(p.rtts);
      label(`${p.label} · ${p.hosts.length} host${p.hosts.length > 1 ? 's' : ''}${ms != null ? ` · ${Math.round(ms)} ms` : ''}`, p.pos.clone().setY(MAP_Y + PIN_H + 220), '#' + latColor(ms ?? 150).getHexString(), 200);
    }
    // live-connection pins: the place and the programs holding connections there
    for (const p of [...connPlaces.values()].sort((a, b) => b.conns.length - a.conns.length).slice(0, 14)) {
      const who = [...p.procs].sort((a, b) => b[1] - a[1]);
      label(`${p.label} · ${who.slice(0, 3).map(([pr, n]) => `${pr}${n > 1 ? ' ×' + n : ''}`).join(', ')}${who.length > 3 ? ' …' : ''}`, p.pos.clone().setY(MAP_Y + PIN_H * 0.75 + 200), '#' + CONN_PIN_COLOR.clone().offsetHSL(0, 0, 0.1).getHexString(), 170);
    }
    this.geoPlaces = places;
  }
  setGeo(on) {
    this.geoOn = on;
    if (this.geoGroup) this.geoGroup.visible = on;
  }
  geoUpdate(dt) {
    this.geoT = (this.geoT || 0) + dt;
    if (this.geoT > 1 && this.geoDirty) {
      this.geoT = 0;
      this.geoDirty = false;
      this.buildGeo();
    }
    if (this.geoPk) this.geoPk.update(dt);
  }
  // HUD: the median round trip across hosts, and the farthest server
  geoStats() {
    const hs = [...this.geoHosts.values()];
    const rtt = median(hs.map((h) => h.rtt).filter((v) => v != null));
    const far = hs.filter((h) => h.km != null && !h.edge).sort((a, b) => b.km - a.km)[0];
    return { rtt, far: far ? Math.round(far.km) : null, edges: hs.filter((h) => h.edge).length, hosts: hs.length };
  }
  // Panel lines: where this building's servers are and how fast they answered
  geoLinesFor(item) {
    const hs = [...this.geoHosts.values()].filter((h) => h.item === item);
    const live = (this.connList || []).filter((c) => c.geo && Object.keys(c.byProc || {}).some((p) => !LOOK_SELF.test(p)) && this.nodeFor(c.name || c.ip) === item);
    const liveLines = live.length
      ? ['', 'Live connections from programs on this PC (listed place, untimed):', ...live.slice(0, 8).map((c) => `  ${c.name || c.ip} (${c.ip}:${c.port}): ${c.geo.city}, ${c.geo.region ? c.geo.region + ', ' : ''}${c.geo.cc}${this.homeGeo ? ` · ${Math.round(kmBetween(this.homeGeo, c.geo)).toLocaleString()} km from you` : ''} · ${Object.entries(c.byProc).map(([p, n]) => `${p}${n > 1 ? ' ×' + n : ''}`).join(', ')}`), ...(live.length > 8 ? [`  … and ${live.length - 8} more`] : [])]
      : [];
    if (!hs.length) return liveLines;
    const fmt = (v) => (v == null ? '?' : v < 10 ? v.toFixed(1) : Math.round(v));
    const lines = ['', 'Speed and distance (server locations: DB-IP):'];
    for (const h of hs.slice(0, 8)) {
      const g = h.geo;
      const where = g ? `${g.city}, ${g.region ? g.region + ', ' : ''}${g.cc}` : 'unknown place';
      lines.push(`  ${h.host} (${h.ip || '?'}): ${where}${h.km != null ? ` · ${Math.round(h.km).toLocaleString()} km from you` : ''}`);
      lines.push(`    round trip ≤ ${fmt(h.rtt)} ms · first byte ${fmt(median(h.ttfb))} ms${h.dns.length ? ` · DNS ${fmt(median(h.dns))} ms` : ''}${h.tls.length ? ` · TLS ${fmt(median(h.tls))} ms` : ''}${h.quic ? ' · QUIC' : ''} · ${h.n} responses`);
      if (h.edge) lines.push(`    too fast for ${g.city}: light in fibre needs at least ${fmt(h.minMs)} ms to get there and back, so this is a nearby copy (an edge or anycast address), pinned beside you`);
    }
    if (hs.length > 8) lines.push(`  … and ${hs.length - 8} more hosts`);
    return lines.concat(liveLines);
  }

  // ---------------- security: walls and cracks
  // Every building CYBERDECK's browser connected to gets a wall around it, coloured by the worst
  // TLS connection seen there: pale for TLS 1.3 with a post-quantum key exchange, cyan for TLS 1.3,
  // blue for TLS 1.2, flickering orange for an old protocol or cipher or a certificate about to
  // expire, broken red for a certificate the browser rejected. Cracks run up the walls where data
  // came back unencrypted (red), the browser blocked a request (magenta) or a request failed (grey).
  onSec(r) {
    // per host, for the HUD's THIS SITE (a page's first requests come before its district exists)
    let h = this.secByHost.get(r.host);
    if (!h && this.secByHost.size < HOSTS_MAX) this.secByHost.set(r.host, (h = { tls: null, http: 0, certErr: 0 }));
    h ||= { tls: null, http: 0, certErr: 0 }; // past the cap: counted for this request only
    if (r.sec === 'tls') h.tls = { ...r, ...tlsGrade(r) };
    else if (r.sec === 'http') h.http++;
    else if (/^ERR_(CERT|SSL)/.test(r.error)) h.certErr++;
    const t = this.targetFor(r.host);
    if (!t) return;
    const item = t.node || this.resolveDistrict(r.host);
    if (!item) return;
    let s = this.sec.get(t.key);
    if (!s || s.item !== item) {
      s = { key: t.key, item, tls: new Map(), http: 0, mixed: 0, fails: new Map(), blocked: new Map(), certErr: 0, grade: null };
      this.sec.set(t.key, s);
    }
    item.sec = s;
    if (r.sec === 'tls') s.tls.set(r.host, { ...r, ...tlsGrade(r) });
    else if (r.sec === 'http') {
      s.http++;
      if (r.mixed) s.mixed++;
      this.stats.http++;
    } else if (r.sec === 'fail') {
      this.stats.fails++;
      if (/^ERR_(CERT|SSL)/.test(r.error)) s.certErr++, s.fails.set(r.error, (s.fails.get(r.error) || 0) + 1);
      else if (r.blocked) s.blocked.set(r.blocked, (s.blocked.get(r.blocked) || 0) + 1);
      else s.fails.set(r.error || 'failed', (s.fails.get(r.error || 'failed') || 0) + 1);
    }
    let g = s.certErr ? 'broken' : null;
    for (const v of s.tls.values()) if (!g || SEC_GRADES[v.g].rank > SEC_GRADES[g].rank) g = v.g;
    s.grade = g;
    this.secDirty = true;
  }
  // a building's footprint and height, whatever kind it is
  secShape(it) {
    if (it.kind === 'minor') return { x: it.pos.x, z: it.pos.z, half: (it.fill.scale.x || 70) / 2, top: it.size || 90 };
    if (it.kind === 'mega') return { x: it.pos.x, z: it.pos.z, half: it.half, top: it.roof.y };
    if (it.origin && it.group?.parent) return { x: it.origin.x, z: it.origin.z, half: 40, top: Math.max(60, it.H || 0) };
    return null;
  }
  buildSec() {
    if (!this.walls) {
      const geo = new THREE.BoxGeometry(1, 1, 1);
      geo.setAttribute('fx', new THREE.InstancedBufferAttribute(new Float32Array(MAX_WALLS * 2), 2));
      this.walls = new THREE.InstancedMesh(geo, wallMaterial(), MAX_WALLS);
      this.walls.setColorAt(0, SEC_GRADES.strong.color);
      this.walls.frustumCulled = false;
      this.walls.count = 0;
      this.cracks = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
      );
      this.cracks.frustumCulled = false;
      this.group.add(this.walls, this.cracks);
      this.walls.visible = this.cracks.visible = this.secOn;
    }
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const fx = this.walls.geometry.attributes.fx;
    let n = 0;
    const pts = [];
    const cols = [];
    let sig = '';
    for (const s of this.sec.values()) {
      const b = this.secShape(s.item);
      if (!b) continue;
      if (s.grade && n < MAX_WALLS - 1) {
        const layers = s.grade === 'pq' ? [1.16, 1.3] : [1.18];
        for (const k of layers) {
          const w = b.half * 2 * k;
          const h = b.top * (1 + (k - 1) * 0.25);
          m4.compose(new THREE.Vector3(b.x, h / 2, b.z), q, new THREE.Vector3(w, h, w));
          this.walls.setMatrixAt(n, m4);
          this.walls.setColorAt(n, SEC_GRADES[s.grade].color);
          fx.setXY(n, s.grade === 'weak' ? 1 : 0, s.grade === 'broken' ? 1 : 0);
          n++;
        }
      }
      const failed = [...s.fails.values()].reduce((a, v) => a + v, 0) - s.certErr;
      const blocked = [...s.blocked.values()].reduce((a, v) => a + v, 0);
      sig += `${s.key}:${s.http},${blocked},${failed},${Math.round(b.half)},${Math.round(b.top)};`;
      const R = b.half * (s.grade ? 1.19 : 1.01);
      for (const [cnt, color, tag] of [[s.http, CRACK_HTTP, 'h'], [blocked, CRACK_BLOCKED, 'b'], [failed, CRACK_FAILED, 'f']]) {
        if (cnt <= 0) continue;
        const k = Math.min(10, Math.ceil(2.5 * Math.log2(1 + cnt)));
        for (let j = 0; j < k; j++) {
          const r = rng(hash(s.key + tag + j));
          const face = Math.floor(r() * 4);
          const at = (along, y) => (face < 2 ? new THREE.Vector3(b.x + (face ? -R : R), y, b.z + along) : new THREE.Vector3(b.x + along, y, b.z + (face === 2 ? R : -R)));
          const crack = (along, y, steps, dir) => {
            for (let i = 0; i < steps; i++) {
              const a2 = Math.max(-R * 0.95, Math.min(R * 0.95, along + (r() - 0.5) * b.half * 0.45));
              const y2 = Math.max(2, Math.min(b.top * 0.98, y + dir * (0.03 + r() * 0.07) * b.top));
              pts.push(at(along, y), at(a2, y2));
              cols.push(color.r, color.g, color.b, color.r, color.g, color.b);
              if (i === 1 && steps > 3) crack(a2, y2, 3, -dir);
              along = a2;
              y = y2;
            }
          };
          crack((r() * 2 - 1) * R * 0.8, b.top * (0.1 + r() * 0.75), 5 + Math.floor(r() * 4), r() < 0.5 ? 1 : -1);
        }
      }
    }
    this.walls.count = n;
    this.walls.instanceMatrix.needsUpdate = true;
    if (this.walls.instanceColor) this.walls.instanceColor.needsUpdate = true;
    fx.needsUpdate = true;
    if (sig !== this.crackSig) {
      this.crackSig = sig;
      this.cracks.geometry.dispose();
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      this.cracks.geometry = g;
    }
  }
  setSecurity(on) {
    this.secOn = on;
    if (this.walls) this.walls.visible = this.cracks.visible = on;
  }
  secUpdate(dt) {
    this.secT = (this.secT || 0) + dt;
    if (this.secT > 0.5 && (this.secDirty || this.sec.size)) {
      this.secT = 0;
      this.secDirty = false;
      this.buildSec();
    }
    if (this.walls) {
      this.walls.material.uniforms.time.value = this.time;
      this.cracks.material.opacity = 0.65 + 0.35 * Math.sin(this.time * 3.1);
    }
  }
  // The current page's security in a few words, for the HUD
  secLabel(item) {
    const host = item?.data?.host;
    const s = host && (this.secByHost.get(host) || this.secByHost.get('www.' + host));
    if (!s) return '…';
    if (s.certErr) return 'CERT REJECTED';
    const main = s.tls;
    if (!main) return s.http ? 'UNENCRYPTED' : '…';
    return `${main.protocol.replace('QUIC', 'QUIC/TLS 1.3')}${main.g === 'pq' ? ' PQ' : ''}${main.g === 'weak' ? ' WEAK' : ''}${s.http ? ' +HTTP' : ''}`;
  }
  // Panel lines: what the connections to this building looked like
  secLines(item) {
    const s = item.sec;
    if (!s) return [];
    const date = (t) => new Date(t * 1000).toISOString().slice(0, 10);
    const lines = ['', `Security · wall: ${s.grade ? SEC_GRADES[s.grade].label : 'none (no encrypted connection seen)'}`];
    for (const [host, t] of [...s.tls].slice(0, 8)) {
      lines.push(`  ${host}: ${t.protocol} · ${t.cipher} · key exchange ${t.group || '?'}${t.g === 'pq' ? ' (post-quantum)' : ''}`);
      lines.push(`    certificate for ${t.subject} from ${t.issuer} · valid ${date(t.from)} to ${date(t.to)} (${t.days} days left)${t.ct === 'compliant' || t.scts ? ` · logged in Certificate Transparency (${t.scts} SCTs)` : t.ct === 'not-compliant' ? ' · NOT in Certificate Transparency' : ''}${t.why.length ? ' · WEAK: ' + t.why.join(', ') : ''}`);
    }
    if (s.tls.size > 8) lines.push(`  … and ${s.tls.size - 8} more hosts`);
    if (s.http) lines.push(`  ${s.http} responses came back unencrypted (http)${s.mixed ? `, ${s.mixed} inside an https page (mixed content)` : ''}: anyone on the way could read or change them`);
    const list = (m) => [...m].map(([k, v]) => `${k}${v > 1 ? ' ×' + v : ''}`).join(', ');
    if (s.blocked.size) lines.push(`  Blocked by the browser: ${list(s.blocked)}`);
    if (s.fails.size) lines.push(`  Failed: ${list(s.fails)}`);
    return lines;
  }

  // ---------------- new certificates (Certificate Transparency)
  // Each certificate lands where its names belong: the tower of the company that owns them,
  // the skyline building of a top site, or (everything else) a new seed of light in the
  // outskirts. An address-only certificate lands on the network that owns the address.
  onCerts(r) {
    const C = this.certs;
    C.status = r.status;
    C.rate = r.rate;
    C.log = r.log;
    C.logRate = r.logRate;
    C.sample = r.sample;
    C.bytes = r.bytes;
    C.totals = r.totals;
    for (const c of r.certs || []) {
      const place = this.certPlace(c);
      c.where = place.name;
      C.byCA.set(c.ca, (C.byCA.get(c.ca) || 0) + 1);
      C.places[place.kind]++;
      C.recent.unshift(c);
      C.minute.push(this.time);
      // each at its own moment within the next second
      this.certPending.push({ at: this.time + (c.t % 1000) / 1000, c, place });
    }
    if (C.recent.length > 8) C.recent.length = 8;
    while (C.minute.length && this.time - C.minute[0] > 60) C.minute.shift();
  }
  certPlace(c) {
    const names = c.names.map((n) => n.replace(/^\*\./, ''));
    for (const h of names) {
      const m = this.corps.get(ownerOf(h)?.id);
      if (m) return { kind: 'tower', m, name: h };
    }
    for (const h of names) {
      const s = this.sky?.byDomain.get(regDomain(h));
      if (s) return { kind: 'sky', s, name: h };
    }
    if (names.length) return { kind: 'seed', key: regDomain(names[0]), name: names[0], label: true };
    const m = c.net?.tower && this.corps.get(c.net.tower);
    if (m) return { kind: 'tower', m, name: c.ip };
    return { kind: 'seed', key: c.net?.label || c.ip || '?', name: c.net ? `${c.ip} (${c.net.label})` : c.ip || '(no name)' };
  }
  // a spot in the outskirts (the inner half of the suburb ring) for a domain or network: the
  // same one each time, a little jittered
  seedSpot(key) {
    if (!this.seedRing) {
      const ring = this.suburbRing || ALL_BLOCKS.filter((b) => b.d >= 7 && b.d <= 12);
      const d0 = Math.min(...ring.map((b) => b.d));
      this.seedRing = ring.filter((b) => b.d <= d0 + 2.5);
    }
    const ring = this.seedRing;
    const h = hash(key);
    const b = ring[h % ring.length];
    const r = rng(h);
    const span = BLOCK / 2 - 120;
    return blockCenter(b.bx, b.bz).add(new THREE.Vector3((r() * 2 - 1) * span + (Math.random() - 0.5) * 60, 0, (r() * 2 - 1) * span + (Math.random() - 0.5) * 60));
  }
  certFire({ c, place }) {
    const flare = (x, y0, y1, z) => this.certFx.spawn(new THREE.LineCurve3(new THREE.Vector3(x, y0, z), new THREE.Vector3(x, y1, z)), CERT_COLOR, 0.9 + Math.random() * 0.6, false, 30000);
    if (place.kind === 'tower') {
      const m = place.m;
      const s = (m.ct ||= { n: 0, minute: [], recent: [] });
      s.n++;
      s.minute.push(this.time);
      s.recent.unshift({ t: c.t, name: place.name, count: c.count, ca: c.ca });
      if (s.recent.length > 5) s.recent.length = 5;
      m.heat = Math.min(1, m.heat + 0.02);
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * m.half * 0.6;
      flare(m.pos.x + Math.cos(a) * r, m.roof.y, m.roof.y + 250 + Math.random() * 400, m.pos.z + Math.sin(a) * r);
    } else if (place.kind === 'sky') {
      const s = place.s;
      const prev = this.certSky.get(s.domain);
      this.certSky.set(s.domain, { t: c.t, name: place.name, count: c.count, ca: c.ca, n: (prev?.n || 0) + 1 });
      if (!s.hidden) flare(s.pos.x, s.H, s.H + 180 + Math.random() * 220, s.pos.z);
    } else {
      const p = this.seedSpot(place.key);
      this.seeds.add(p, this.time);
      flare(p.x, 0, 120 + Math.random() * 220, p.z);
      // now and then, name a newborn in the air above it
      if (place.label && this.time - (this.certLabelAt || 0) > 2.5) {
        this.certLabelAt = this.time;
        const lab = labelSprite(place.name, { color: '#dcc2ff', size: 34, fog: true, maxChars: 40 });
        lab.position.set(p.x, 380, p.z);
        this.group.add(lab);
        this.certLabels.push({ lab, born: this.time });
      }
    }
  }
  certsUpdate(dt) {
    for (let i = this.certPending.length - 1; i >= 0; i--) {
      if (this.certPending[i].at > this.time) continue;
      this.certFire(this.certPending[i]);
      this.certPending[i] = this.certPending[this.certPending.length - 1];
      this.certPending.pop();
    }
    for (let i = this.certLabels.length - 1; i >= 0; i--) {
      const L = this.certLabels[i];
      const age = this.time - L.born;
      L.lab.material.opacity = Math.min(1, age * 3) * Math.min(1, (10 - age) / 3);
      L.lab.position.y = 380 + age * 12;
      if (age >= 10 || this.certLabels.length - i > 6) {
        this.group.remove(L.lab);
        L.lab.material.map.dispose();
        L.lab.material.dispose();
        this.certLabels.splice(i, 1);
      }
    }
    this.certFx.update(dt);
    this.seeds.update(this.time);
  }
  // Panel lines: this tower's new certificates.
  certLines(m) {
    const C = this.certs;
    if (C.status === 'off') return ['', 'New certificates are off (N turns them on).'];
    const lines = ['', `New certificates (Certificate Transparency, ${C.log || 'log'}, ${C.logRate}/s; 1 in ${C.sample || '?'} drawn):`];
    const s = m.ct;
    if (!s) lines.push(`  none for its domains or addresses yet${C.status === 'live' ? '' : ` (${C.status})`}`);
    else {
      while (s.minute.length && this.time - s.minute[0] > 60) s.minute.shift();
      lines.push(`  drawn in the last minute: ${s.minute.length} · since start: ${s.n}`);
      for (const u of s.recent) lines.push(`  ${clock(u.t / 1000)} ${u.name}${u.count > 1 ? ` +${u.count - 1} more names` : ''} · ${u.ca}`);
    }
    return lines;
  }

  // Show or hide the street traffic (roads and cars); hidden roads spawn no cars.
  setStreetTraffic(on) {
    this.streetsOn = on;
    this.roadLines.visible = on;
    this.cars.points.visible = on;
    if (!on) {
      this.cars.list.length = 0;
      this.cars.used = 0;
    }
  }
  // Panel lines: this tower's public interconnects.
  interconnectLines(item) {
    const list = this.links.get(item.corp.id);
    if (!list) return [];
    // counts are links between individual networks (a company can run several)
    const rows = list
      .slice()
      .sort((p, q) => q.peer + q.sells + q.buys - (p.peer + p.sells + p.buys) || q.other.corp.value - p.other.corp.value)
      .map((l) => {
        const parts = [l.peer && `peers ×${l.peer}`, l.buys && `buys transit ×${l.buys}`, l.sells && `sells transit ×${l.sells}`].filter(Boolean);
        return `  ${l.other.name}: ${parts.join(' · ')}`;
      });
    return [
      '',
      `Public interconnects with ${list.length} other ${list.length === 1 ? 'tower' : 'towers'} (street traffic):`,
      `  links between their networks, inferred by ${INTERCONNECTS.source.split(',').slice(0, 2).join(',')};`,
      '  private peering is mostly invisible to it, so big networks show fewer links than they have',
      ...rows,
    ];
  }

  // ---------------- sites: a free block next to the owner's building
  placeSite(host) {
    const o = ownerOf(host);
    let from = { bx: 0, bz: 0 };
    if (o) from = this.corps.get(o.id).block;
    else {
      const m = this.minorFor(regDomain(host));
      if (m) from = m.block;
    }
    const near = ALL_BLOCKS.map((b) => ({ ...b, dd: Math.hypot(b.bx - from.bx, b.bz - from.bz) })).sort((p, q) => p.dd - q.dd || p.a - q.a);
    const free = near.find((b) => !this.blocks.has(blockKey(b.bx, b.bz)));
    this.blocks.set(blockKey(free.bx, free.bz), { type: 'site' });
    this.skyHide(free, true);
    return { block: free, origin: blockCenter(free.bx, free.bz), owner: o, near: blockCenter(from.bx, from.bz) };
  }
  releaseSite(block) {
    if (!block) return;
    this.blocks.delete(blockKey(block.bx, block.bz));
    this.skyHide(block, false);
  }

  // ---------------- suburbs: everyone else, 3×3 lots per block on the outskirts
  minorFor(id, label = id) {
    let m = this.minors.get(id);
    if (m) return m;
    if (this.minors.size >= MAX_MINORS) return null;
    const ring = this.suburbRing || ALL_BLOCKS.filter((b) => b.d >= 7 && b.d <= 12);
    let lotPos = null;
    let blockRef = null;
    // a ranked site: its own lot in the skyline (unless a page district covers that block)
    const sky = this.sky?.byDomain.get(id);
    if (sky && !sky.promoted && this.blocks.get(blockKey(sky.block.bx, sky.block.bz))?.type !== 'site') {
      lotPos = sky.pos.clone();
      blockRef = sky.block;
      this.blocks.set(blockKey(sky.block.bx, sky.block.bz), { type: 'skyhost' });
      this.skyShow(sky, false);
    }
    for (let k = 0; k < ring.length && !lotPos; k++) {
      const b = ring[(hash(id) + k * 7) % ring.length];
      const key = blockKey(b.bx, b.bz);
      let entry = this.blocks.get(key);
      if (!entry) {
        entry = { type: 'suburb', lots: new Array(9).fill(null) };
        this.blocks.set(key, entry);
      }
      if (entry.type !== 'suburb') continue;
      const lot = entry.lots.indexOf(null);
      if (lot < 0) continue;
      entry.lots[lot] = id;
      blockRef = b;
      lotPos = blockCenter(b.bx, b.bz).add(new THREE.Vector3(((lot % 3) - 1) * LOT, 0, (Math.floor(lot / 3) - 1) * LOT));
    }
    if (!lotPos) return null;
    const h = hash(id);
    const color = sky && lotPos.equals(sky.pos) ? sky.color.clone() : hsl(((h >>> 4) % 1000) / 1000, 0.55, 0.55);
    const g = new THREE.Group();
    g.position.copy(lotPos);
    const shape = sky && lotPos.equals(sky.pos) ? sky.shape : shapeOf(id, 2);
    const fill = new THREE.Mesh(shapeGeom(shape), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.08, depthWrite: false, fog: false }));
    const wire = new THREE.LineSegments(shapeEdges(shape), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55, fog: false }));
    g.add(fill, wire);
    const lab = labelSprite(label, { color: '#' + color.clone().offsetHSL(0, 0, 0.15).getHexString(), size: 30, fog: true, maxChars: 34 });
    g.add(lab);
    this.group.add(g);
    m = {
      kind: 'minor',
      name: label,
      site: /^[\d.:]+$/.test(id) ? null : 'https://' + id,
      color,
      wire,
      fill,
      group: g,
      label: lab,
      pos: lotPos,
      block: blockRef,
      anchor: lotPos.clone(),
      roof: lotPos.clone(),
      beamScale: 0.45,
      heat: 0,
      requests: 0,
      hosts: new Set(),
      conns: 0,
      procs: new Set(),
      size: 0,
      baseH: sky && lotPos.equals(sky.pos) ? sky.H : 0,
      baseW: sky && lotPos.equals(sky.pos) ? sky.W : 0,
      rank: SKY_RANK.get(id) || 0,
      owner: ownerEntity(id)?.[0] || null,
    };
    if (sky && lotPos.equals(sky.pos)) sky.promoted = m;
    fill.userData = { kind: 'minor', item: m };
    this.farTargets.push(fill);
    this.minors.set(id, m);
    this.resizeMinor(m);
    return m;
  }
  resizeMinor(m) {
    const act = m.requests + m.conns * 6 + (m.bytes || 0) / 100000;
    const H = Math.max(m.baseH || 0, 90 + 45 * Math.sqrt(act));
    if (Math.abs(H - m.size) < 6) return;
    m.size = H;
    const W = Math.max(m.baseW || 0, 70 + Math.min(130, act * 3));
    for (const o of [m.fill, m.wire]) o.scale.set(W, H, W); // shapes stand on y = 0
    m.label.position.y = H + 30;
    m.roof.set(m.pos.x, H, m.pos.z);
    if (m.beams) m.beams.group.position.copy(m.roof);
    m.anchor.set(m.pos.x, H * 0.6, m.pos.z);
    for (const [k, v] of this.paths) if (v.node === m) this.paths.delete(k);
  }

  // ---------------- home block
  buildHome() {
    const g = new THREE.Group();
    this.group.add(g);
    this.homeGroup = g;
    const mk = (role, geom, pos, color) => {
      const fill = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false, fog: false }));
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color, fog: false }));
      fill.position.copy(pos);
      wire.position.copy(pos);
      g.add(fill, wire);
      const item = { role, title: role, lines: [], color, pos, wire };
      fill.userData = { kind: 'home', item };
      this.nearTargets.push(fill);
      return item;
    };
    this.home = {
      computer: mk('THIS COMPUTER', new THREE.BoxGeometry(56, 34, 56), P.computer, new THREE.Color(0x66ffff)),
      dns: mk('DNS', new THREE.OctahedronGeometry(24), P.dns, new THREE.Color(0x88ff99)),
      router: mk('ROUTER', new THREE.TorusGeometry(28, 6, 6, 24), P.router, new THREE.Color(0xffdd55)),
      isp: mk('ISP', new THREE.IcosahedronGeometry(70, 1), P.isp, new THREE.Color(0xff9944)),
    };
    g.add(
      lineBetween([P.computer, P.router], 0xffdd55, 0.7),
      lineBetween([P.computer, P.dns], 0x88ff99, 0.5),
      lineBetween([P.router, P.isp], 0xff9944, 0.7)
    );
    const pad = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.Vector3(HOME.x + x * 560, 1, HOME.z + z * 560))),
      new THREE.LineBasicMaterial({ color: 0x66ffff, transparent: true, opacity: 0.5, fog: false })
    );
    g.add(pad, lineBetween([HOME.clone(), HOME.clone().setY(900)], 0x66ffff, 0.25));
    this.homeBeacon = bigLabel('YOU ARE HERE', '#66ffff', 70);
    this.homeBeacon.position.copy(HOME).setY(980);
    g.add(this.homeBeacon);
    this.homeLabels = {};
    for (const k of ['computer', 'dns', 'router', 'isp']) this.setHomeLabel(k, this.home[k].role);
  }
  setHomeLabel(key, text) {
    const old = this.homeLabels[key];
    if (old) {
      this.homeGroup.remove(old);
      old.material.map.dispose();
      old.material.dispose();
    }
    const it = this.home[key];
    const s = bigLabel(text, '#' + it.color.getHexString(), key === 'isp' ? 34 : 20);
    s.position.copy(it.pos).add(new THREE.Vector3(0, key === 'isp' ? 120 : 48, 0));
    this.homeGroup.add(s);
    this.homeLabels[key] = s;
  }
  setHome(h) {
    this.homeInfo = h;
    const H = this.home;
    if (!h.hostname) {
      // CONNECTIONS ON THIS PC is switched off on the boot screen
      const off = ["Switched off on the boot screen: nothing is read about this PC's network"];
      H.computer.lines = H.router.lines = H.dns.lines = off;
      this.setHomeLabel('computer', 'THIS COMPUTER');
      this.setHomeLabel('router', 'ROUTER');
      this.setHomeLabel('dns', 'DNS');
      return;
    }
    H.computer.lines = [`Host name: ${h.hostname}`, `LAN address: ${h.ip || '?'}`, `Interface: ${h.iface || '?'}`, `OS: ${h.os}`];
    this.setHomeLabel('computer', `THIS COMPUTER · ${h.hostname} · ${h.ip || ''}`);
    H.router.lines = [`Default gateway: ${h.gateway || '?'}`, h.gatewayName ? `Name: ${h.gatewayName}` : 'No reverse-DNS name'];
    this.setHomeLabel('router', `ROUTER · ${h.gateway || '?'}`);
    const d = h.dns || [];
    H.dns.lines = d.length ? d.map((x) => `${x.ip}${x.name ? '  (' + x.name + ')' : ''}`) : ['No DNS server reported'];
    this.setHomeLabel('dns', `DNS · ${d.map((x) => x.name || x.ip).join(', ') || '?'}`);
  }
  setIspRoute(hops, off = false) {
    if (off) {
      this.ispName = 'ISP';
      this.home.isp.lines = ['Route traces are switched off on the boot screen: no tracert is run'];
      return;
    }
    const pub = hops.filter((x) => x.ip && !isPrivateIp(x.ip));
    const first = pub[0];
    const named = pub.slice(0, 4).find((x) => x.name);
    this.ispName = named ? regDomain(named.name) : first ? first.ip : 'unknown';
    this.home.isp.lines = [
      `First public hop: ${first ? first.ip : '?'}${first?.ms != null ? ` (${first.ms} ms)` : ''}`,
      named ? `Reverse DNS: ${named.name}` : 'No reverse-DNS names on the first hops',
      '',
      'Route to 1.1.1.1:',
      ...hops.map(fmtHop),
    ];
    this.setHomeLabel('isp', `ISP · ${this.ispName}`);
    // your provider's first public hop: roughly where you are, for distances
    const g = pub.find((x) => x.geo)?.geo;
    if (g && !this.homeGeo) {
      this.homeGeo = g;
      this.geoDirty = true;
    }
  }

  // ---------------- paths & traffic
  targetFor(host) {
    const d = this.resolveDistrict(host);
    if (d) return { key: 'district:' + d.data.url, anchor: d.origin.clone().setY(d.H + 20), color: hsl(d.hue, 0.9, 0.6), node: null };
    const o = ownerOf(host);
    if (o) {
      const m = this.corps.get(o.id);
      return { key: o.id, anchor: m.anchor, color: m.color, node: m };
    }
    const id = /^[\d.]+$/.test(host) || host.includes(':') ? host : regDomain(host);
    const m = this.minorFor(id);
    return m && { key: 'm:' + id, anchor: m.anchor, color: m.color, node: m };
  }
  // The building a host belongs to: its company's tower, or a suburb building.
  nodeFor(host) {
    const o = ownerOf(host);
    if (o) return this.corps.get(o.id);
    return this.minorFor(/^[\d.]+$/.test(host) || host.includes(':') ? host : regDomain(host));
  }
  pathFor(t) {
    let p = this.paths.get(t.key);
    if (!p) {
      const dist = P.isp.distanceTo(t.anchor);
      const mid = P.isp.clone().lerp(t.anchor, 0.5).add(new THREE.Vector3(0, Math.min(1800, dist * 0.14), 0));
      p = { curve: new THREE.CatmullRomCurve3([P.computer, P.router, P.isp, mid, t.anchor.clone()]), node: t.node };
      this.paths.set(t.key, p);
    }
    return p.curve;
  }

  onRequests(list) {
    let spawned = 0;
    this.flowSpawned = 0;
    for (const r of list) {
      if (!r.host) continue;
      if (r.sec) {
        this.onSec(r);
        continue;
      }
      if (r.time) {
        this.onTiming(r);
        continue;
      }
      if (r.log) {
        this.onLogRow(r);
        continue;
      }
      if (r.flow) {
        this.addFlow(r.from, r.host, 0, true);
        continue;
      }
      if (r.asOnly) {
        this.addDelivery(r.host, r.as);
        continue;
      }
      if (r.as) this.addDelivery(r.host, r.as);
      if (r.bytesOnly) {
        if (r.from && r.from !== r.host) this.addFlow(r.from, r.host, r.bytes, false);
        // the size of a page-window response, reported when it finished: send the data home
        const t = this.targetFor(r.host);
        this.addBytes(t, r.host, r.bytes);
        if (t && spawned++ <= 70) {
          const color = (isTracker(r.host) ? new THREE.Color(0xff3322) : t.color.clone()).lerp(new THREE.Color(0xffffff), 0.3);
          this.pending.push({ at: this.time + 1.6 + Math.random() * 0.5, curve: this.pathFor(t), color, dur: 2 + Math.random() * 0.6, bytes: r.bytes });
        }
        continue;
      }
      this.stats.requests++;
      if (this.stats.hosts.size < HOSTS_MAX) this.stats.hosts.add(r.host);
      const tracker = isTracker(r.host);
      if (tracker) this.stats.trackers++;
      const t = this.targetFor(r.host);
      if (r.bytes) this.addBytes(t, r.host, r.bytes);
      if (!t) continue;
      if (t.node) {
        t.node.requests++;
        t.node.hosts.add(r.host);
        t.node.heat = Math.min(1, t.node.heat + 0.12);
        if (t.node.kind === 'minor') this.resizeMinor(t.node);
        else this.touchModule(t.node, r.host, 1);
      }
      if (spawned++ > 70) continue;
      const curve = this.pathFor(t);
      const color = tracker ? new THREE.Color(0xff3322) : r.type === 'mainFrame' ? new THREE.Color(0xffffff) : t.color;
      const dur = 1.6 + Math.random() * 0.8;
      this.packets.spawn(curve, color, dur);
      // the reply; page-window replies come with their size later (bytesOnly above)
      if (!r.cached && !r.bytesLater) this.pending.push({ at: this.time + dur * 0.9 + Math.random() * 0.4, curve, color: color.clone().lerp(new THREE.Color(0xffffff), 0.3), dur: dur * 1.1, bytes: r.bytes || 0 });
    }
  }
  // ---------------- flows between companies: a page of A made the browser request B
  addFlow(fromHost, host, bytes, isRequest) {
    if (!fromHost) return;
    const a = this.nodeFor(fromHost);
    const b = this.nodeFor(host);
    if (!a || !b || a === b) return;
    const key = `${a.kind}:${a.name}>${b.kind}:${b.name}`;
    let f = this.flows.get(key);
    if (!f) {
      const A = a.anchor.clone();
      const B = b.anchor.clone();
      const d = A.distanceTo(B);
      const mid = A.clone().lerp(B, 0.5);
      mid.y = Math.max(A.y, B.y) + 250 + d * 0.22;
      const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getSpacedPoints(72)),
        new THREE.LineBasicMaterial({ color: FLOW_COLOR, transparent: true, opacity: 0.15, fog: false, depthWrite: false })
      );
      this.flowGroup.add(line);
      f = { from: a, to: b, curve, line, requests: 0, bytes: 0, trackers: 0, heat: 0, hosts: new Set() };
      this.flows.set(key, f);
      (a.flowsOut ||= new Map()).set(key, f);
      (b.flowsIn ||= new Map()).set(key, f);
    }
    f.bytes += bytes || 0;
    if (!isRequest) return;
    f.requests++;
    f.hosts.add(host);
    const tracker = isTracker(host);
    if (tracker) f.trackers++;
    f.line.material.color.copy(f.trackers * 2 > f.requests ? TRACKER_COLOR : FLOW_COLOR);
    f.heat = Math.min(1, f.heat + 0.3);
    if (this.flowSpawned++ < 40) this.packets.spawn(f.curve, tracker ? TRACKER_COLOR : FLOW_COLOR, 1.5 + Math.random() * 0.7);
  }

  // ---------------- delivery: whose network a site's server is on (from the server's IP)
  addDelivery(host, as) {
    if (!as) return;
    const site = this.nodeFor(host);
    if (!site) return;
    const key = `${site.kind}:${site.name}<${as.asn}`;
    let d = this.delivery.get(key);
    if (!d) {
      const owner = networkOwner(as.name);
      const net = owner ? this.corps.get(owner.id) : null;
      d = { site, as, net, requests: 0, hosts: new Set(), line: null, heat: 0 };
      if (net && net !== site) {
        const A = net.pos.clone().setY(30);
        const B = site.pos.clone().setY(30);
        const mid = A.clone().lerp(B, 0.5).setY(40 + A.distanceTo(B) * 0.05);
        const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
        d.line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(curve.getSpacedPoints(90)),
          new THREE.LineDashedMaterial({ color: net.color, dashSize: 70, gapSize: 45, transparent: true, opacity: 0.5, fog: false, depthWrite: false })
        );
        d.line.computeLineDistances();
        this.deliveryGroup.add(d.line);
        (net.delivers ||= new Map()).set(key, d);
      }
      this.delivery.set(key, d);
      (site.deliveredBy ||= new Map()).set(key, d);
    }
    d.requests++;
    d.hosts.add(host);
    d.heat = Math.min(1, d.heat + 0.2);
  }
  netLabel(d) {
    return d.net ? d.net.name : d.as.org;
  }
  // Panel lines about flows and delivery for a tower or suburb building.
  relationLines(item) {
    const out = [];
    const byUse = (map) => [...(map?.values() || [])].sort((p, q) => q.requests - p.requests || q.bytes - p.bytes);
    const fl = (f, other) => `${other.name}: ${f.requests} ${f.requests === 1 ? 'request' : 'requests'}, ${fmtBytes(f.bytes)}${f.trackers ? ` (${f.trackers} to trackers)` : ''}`;
    const outs = byUse(item.flowsOut);
    if (outs.length) {
      out.push('', `Its pages sent your browser to ${outs.length} other ${outs.length === 1 ? 'organisation' : 'organisations'}:`);
      out.push(...outs.slice(0, 14).map((f) => `  → ${fl(f, f.to)}`));
    }
    const ins = byUse(item.flowsIn);
    if (ins.length) {
      out.push('', `Pages that sent your browser here:`);
      out.push(...ins.slice(0, 14).map((f) => `  ← ${fl(f, f.from)}`));
    }
    const by = byUse(item.deliveredBy);
    if (by.length) {
      out.push('', 'Delivered by (owner of the servers\' network):');
      out.push(...by.slice(0, 10).map((d) => `  ${d.net === item ? 'its own network' : this.netLabel(d)} · AS${d.as.asn} ${d.as.handle} (${d.as.cc}): ${d.requests} ${d.requests === 1 ? 'request' : 'requests'}`));
    }
    const dl = byUse(item.delivers);
    if (dl.length) {
      out.push('', `Its network delivers for ${dl.length} other ${dl.length === 1 ? 'organisation' : 'organisations'}:`);
      out.push(...dl.slice(0, 14).map((d) => `  ${d.site.name}: ${d.requests} ${d.requests === 1 ? 'request' : 'requests'} (${[...d.hosts].slice(0, 3).join(', ')}${d.hosts.size > 3 ? ', …' : ''})`));
    }
    return out;
  }
  // The main outside network a building is served from, for the hover line.
  deliveredVia(item) {
    const by = [...(item.deliveredBy?.values() || [])].filter((d) => d.net !== item).sort((p, q) => q.requests - p.requests);
    return by.length ? this.netLabel(by[0]) : null;
  }

  // Data received from a host: totals, the building's glow and data rate, its host module.
  addBytes(t, host, bytes) {
    if (!bytes) return;
    this.stats.bytes += bytes;
    const n = t?.node;
    if (!n) return;
    n.bytes = (n.bytes || 0) + bytes;
    n.burst = (n.burst || 0) + bytes;
    const kick = Math.min(0.5, 0.05 * Math.log2(1 + bytes / 20000));
    n.heat = Math.min(1, n.heat + kick);
    if (n.kind === 'minor') return this.resizeMinor(n);
    n.tickerDirty = true;
    const mod = this.touchModule(n, host, 0);
    if (mod) {
      mod.bytes += bytes;
      mod.heat = Math.min(1, mod.heat + kick);
      this.resizeModule(mod);
    }
  }
  // Whole-PC throughput (all programs, LAN included), once a second.
  onThroughput(t) {
    this.pc = t;
    const text = `↓ ${fmtRate(t.rxRate)}   ↑ ${fmtRate(t.txRate)}`;
    if (text === this.tputText) return;
    this.tputText = text;
    if (this.tputLabel) {
      this.homeGroup.remove(this.tputLabel);
      this.tputLabel.material.map.dispose();
      this.tputLabel.material.dispose();
    }
    this.tputLabel = bigLabel(text, '#66ffff', 24);
    this.tputLabel.position.copy(P.router).lerp(P.isp, 0.5).add(new THREE.Vector3(60, 40, 0));
    this.homeGroup.add(this.tputLabel);
  }

  onConnections(list) {
    for (const m of [...this.corps.values(), ...this.minors.values()]) {
      m.conns = 0;
      m.procs.clear();
    }
    for (const m of this.corps.values()) for (const mod of m.modules.values()) {
      mod.conns = 0;
      mod.procs.clear();
      mod.byProc = {};
    }
    const groups = new Map();
    for (const c of list) {
      const t = this.targetFor(c.name || c.ip);
      if (!t) continue;
      const g = groups.get(t.key) || { t, count: 0 };
      g.count += c.count;
      groups.set(t.key, g);
      if (t.node) {
        t.node.conns += c.count;
        c.procs.forEach((p) => t.node.procs.add(p));
        if (c.name) t.node.hosts.add(c.name);
        if (t.node.kind === 'minor') this.resizeMinor(t.node);
        else {
          (t.node.connRows ||= []).push({ host: c.name || c.ip, port: c.port, count: c.count, procs: [...c.procs], byProc: c.byProc || {} });
          const mod = this.touchModule(t.node, c.name || c.ip, 0);
          if (mod) {
            mod.conns += c.count;
            c.procs.forEach((p) => mod.procs.add(p));
            for (const [p, n] of Object.entries(c.byProc || {})) mod.byProc[p] = (mod.byProc[p] || 0) + n;
          }
        }
      }
    }
    for (const m of this.corps.values()) for (const mod of m.modules.values()) this.resizeModule(mod);
    for (const m of this.corps.values()) {
      m.tickerDirty = true;
      m.screenRows = m.connRows || [];
      m.connRows = [];
    }
    this.stats.conns = list.reduce((s, c) => s + c.count, 0);
    for (const m of [...this.corps.values(), ...this.minors.values()]) this.syncBeams(m);
    this.connList = list;
    this.geoDirty = true; // their servers go on the map too
    for (const b of [...this.beams.children]) {
      b.geometry.dispose();
      b.material.dispose();
      this.beams.remove(b);
    }
    const next = new Map();
    for (const [key, g] of groups) {
      const curve = this.pathFor(g.t);
      this.beams.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(curve.getSpacedPoints(90)),
          new THREE.LineBasicMaterial({ color: g.t.color, transparent: true, opacity: Math.min(0.45, 0.1 + g.count * 0.04), fog: false, depthWrite: false })
        )
      );
      next.set(key, { curve, color: g.t.color, count: g.count, acc: this.connTargets.get(key)?.acc || Math.random() });
    }
    this.connTargets = next;
  }

  // ---------------- host modules
  moduleSlots(m) {
    // square rings around the tower footprint, inside the block
    if (m.slots) return m.slots;
    const slots = [];
    const off = (hash(m.corp.id) % 360) * (Math.PI / 180);
    for (let d = m.half + 70; d <= 640; d += MODULE_PITCH) {
      const ring = [];
      const n = Math.max(1, Math.floor((2 * d) / MODULE_PITCH));
      for (let i = 0; i < n; i++) {
        const s = -d + (i + 0.5) * ((2 * d) / n);
        ring.push([s, -d], [d, s], [-s, d], [-d, -s]);
      }
      ring.sort((a, b) => (((Math.atan2(a[1], a[0]) - off) % 6.2832) + 6.2832) % 6.2832 - (((Math.atan2(b[1], b[0]) - off) % 6.2832) + 6.2832) % 6.2832);
      // fill each ring evenly all the way round (golden-ratio stepping), not one side first
      const step = Math.max(1, Math.round(ring.length * 0.618));
      let k = step;
      while (gcd(k, ring.length) !== 1) k++;
      for (let i = 0; i < ring.length; i++) slots.push(ring[(i * k) % ring.length]);
    }
    return (m.slots = slots);
  }
  touchModule(m, host, requests) {
    if (!host) return null;
    host = host.toLowerCase().replace(/\.$/, '');
    let mod = m.modules.get(host);
    if (!mod) {
      if (m.modules.size >= MAX_MODULES) {
        m.overflow.add(host);
        return null;
      }
      const slot = this.moduleSlots(m)[m.modules.size];
      if (!slot) {
        m.overflow.add(host);
        return null;
      }
      const color = m.color.clone().offsetHSL(((hash(host) % 100) - 50) / 900, 0, ((hash(host) >>> 8) % 100) / 900);
      const group = new THREE.Group();
      group.position.set(m.pos.x + slot[0], 0, m.pos.z + slot[1]);
      group.scale.y = 0.001;
      const fill = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, depthWrite: false, fog: false }));
      const wire = new THREE.LineSegments(unitEdges, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.5, fog: false }));
      const body = new THREE.Group();
      body.add(fill, wire);
      group.add(body);
      // skybridge from the annex roof to the tower face
      const dir = new THREE.Vector3(-slot[0], 0, -slot[1]).normalize();
      const reach = Math.hypot(slot[0], slot[1]) - m.half;
      const bridge = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(reach)]),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35, fog: false })
      );
      group.add(bridge);
      this.group.add(group);
      mod = { kind: 'host', host, owner: m, color, group, body, fill, wire, bridge, requests: 0, conns: 0, bytes: 0, procs: new Set(), byProc: {}, heat: 0, grow: 0, size: 0, label: null };
      fill.userData = { kind: 'host', item: mod };
      this.nearTargets.push(fill);
      m.modules.set(host, mod);
    }
    if (requests) {
      m.tickerDirty = true;
      mod.requests += requests;
      mod.heat = Math.min(1, mod.heat + 0.35);
    }
    this.resizeModule(mod);
    return mod;
  }
  resizeModule(mod) {
    const act = mod.requests + mod.conns * 6 + mod.bytes / 100000;
    const H = Math.min(900, 70 + 45 * Math.sqrt(act));
    if (Math.abs(H - mod.size) < 2) return;
    mod.size = H;
    mod.body.scale.set(MODULE_W, H, MODULE_W);
    mod.bridge.position.y = H;
    if (mod.label) mod.label.position.y = H + 22;
  }
  // hostnames are drawn only near the camera
  moduleLabels(cam) {
    for (const m of this.corps.values()) {
      if (!m.modules.size) continue;
      const near = Math.hypot(m.pos.x - cam.x, m.pos.z - cam.z) < 2200;
      for (const mod of m.modules.values()) {
        const d = near ? mod.group.position.distanceTo(cam) : Infinity;
        if (d < 1100 && !mod.label) {
          mod.label = labelSprite(mod.host, { color: '#' + mod.color.clone().offsetHSL(0, 0, 0.18).getHexString(), size: 11, fog: true, maxChars: 40 });
          mod.label.position.y = mod.size + 22;
          mod.group.add(mod.label);
        } else if (d > 1300 && mod.label) {
          mod.group.remove(mod.label);
          mod.label.material.map.dispose();
          mod.label.material.dispose();
          mod.label = null;
        }
      }
    }
  }

  // ---------------- data tickers: a scrolling band of live numbers round each tower
  buildTicker(m) {
    const h = Math.min(90, Math.max(40, m.H * 0.02)); // tallest the lettering may get
    const shape = m.corp.shape;
    const y = shape === 'dome' ? m.half * 0.45 : shape === 'spire' ? m.H * 0.35 : m.H * 0.6;
    const r = (shape === 'dome' ? m.half : m.half * 0.9) + 28;
    const geo = new THREE.CylinderGeometry(r, r, 1, 64, 1, true);
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.FrontSide, color: 0xb4b4b4 });
    const band = new THREE.Mesh(geo, mat);
    band.position.set(m.pos.x, y, m.pos.z);
    this.group.add(band);
    m.ticker = { band, mat, tex: null, h, r, speed: 0 };
    this.drawTicker(m);
  }
  tickerText(m) {
    const c = m.corp;
    const parts = [`${c.name}  ${formatValue(c)}`];
    const mods = [...m.modules.values()];
    if (!m.requests && !m.conns && !mods.length) {
      parts.push('no traffic this session', `owns ${c.domains.slice(0, 8).join('  ')}`);
      return parts;
    }
    parts.push(`${m.requests} REQUESTS`, `${fmtBytes(m.bytes)} RECEIVED`);
    if (m.rate > 500) parts.push(`${fmtRate(m.rate)} NOW`);
    parts.push(`${m.conns} LIVE CONNECTIONS`, `${mods.length + m.overflow.size} HOSTS`);
    const procs = [...procCounts(mods)].sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (procs.length) parts.push(procs.map(([p, n]) => `${p} ×${n}`).join('   '));
    const act = (x) => x.requests + x.conns * 6 + x.bytes / 100000;
    const top = mods.sort((a, b) => act(b) - act(a)).slice(0, 12);
    for (const mod of top) parts.push(`${mod.host}  ${mod.requests}r${mod.bytes ? ' ' + fmtBytes(mod.bytes) : ''}${mod.conns ? ' ' + mod.conns + 'c' : ''}`);
    return parts;
  }
  drawTicker(m) {
    m.tickerDirty = false;
    const t = m.ticker;
    let parts = this.tickerText(m);
    const key = parts.join('|');
    if (key === t.key) return;
    t.key = key;
    const H = 64;
    const color = '#' + m.color.clone().offsetHSL(0, 0, 0.15).getHexString();
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = 'bold 38px "Cascadia Mono", Consolas, monospace';
    const sep = '   ◆   ';
    g.font = font;
    // The strip must wrap the band a whole number of times (no seam), with letters at least 22 units tall:
    // drop the least important items from the end until it fits.
    const C = 2 * Math.PI * t.r;
    const widthOf = (ps) => Math.ceil(g.measureText(ps.join(sep) + sep).width) + 8;
    while (parts.length > 2 && (C * H) / widthOf(parts) < 22) parts = parts.slice(0, -1);
    const w = Math.min(8192, widthOf(parts));
    const copies = Math.max(1, Math.floor((C * H) / (w * t.h)));
    const bandH = (C * H) / (w * copies);
    t.band.scale.y = bandH;
    c.width = w;
    c.height = H;
    g.fillStyle = 'rgba(0, 8, 18, 0.62)';
    g.fillRect(0, 0, w, H);
    g.fillStyle = color;
    g.fillRect(0, 2, w, 2);
    g.fillRect(0, H - 4, w, 2);
    g.font = font;
    g.textBaseline = 'middle';
    let x = 4;
    parts.forEach((p, i) => {
      g.fillStyle = i === 0 ? '#ffffff' : color;
      g.fillText(p, x, H / 2 + 1);
      x += g.measureText(p).width;
      g.fillStyle = 'rgba(255,255,255,0.45)';
      g.fillText(sep, x, H / 2 + 1);
      x += g.measureText(sep).width;
    });
    const old = t.tex;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.repeat.x = copies;
    tex.offset.x = old ? old.offset.x : (hash(m.corp.id) % 100) / 100;
    t.speed = 70 / (C / copies); // ~70 world units a second, right to left
    t.tex = tex;
    t.mat.map = tex;
    t.mat.needsUpdate = true;
    old?.dispose();
  }

  // ---------------- floating screens: who is connected to this company right now
  syncScreen(m) {
    const active = m.conns > 0 || m.requests > 0;
    if (!active && !m.screen) return;
    if (!m.screen) {
      const w = Math.min(460, Math.max(280, m.half * 0.9));
      const geo = new THREE.PlaneGeometry(w, w * 0.75);
      const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide, color: 0xc4c4c4 });
      const panel = new THREE.Mesh(geo, mat);
      const a = ((hash(m.corp.id + 'scr') % 360) * Math.PI) / 180;
      const dist = m.half + 120 + w / 2;
      const y = Math.min(1500, Math.max(320, m.H * 0.38));
      panel.position.set(m.pos.x + Math.cos(a) * dist, y, m.pos.z + Math.sin(a) * dist);
      const tether = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([panel.position.clone(), new THREE.Vector3(m.pos.x + Math.cos(a) * m.half, y + 40, m.pos.z + Math.sin(a) * m.half)]),
        new THREE.LineBasicMaterial({ color: m.color, transparent: true, opacity: 0.4, fog: false })
      );
      this.group.add(panel, tether);
      m.screen = { panel, mat, tether, base: y, key: '', tex: null, target: 1 };
      panel.userData = { kind: 'screen', item: m };
      this.nearTargets.push(panel);
    }
    const sc = m.screen;
    sc.target = active ? 1 : 0;
    const rows = (m.screenRows || []).slice().sort((p, q) => q.count - p.count);
    const key = `${m.conns}|${m.requests}|${m.bytes}|${rows.map((r) => r.host + r.count + r.procs.join()).join(';')}`;
    if (key === sc.key) return;
    sc.key = key;
    const tex = new THREE.CanvasTexture(screenCanvas(m, rows));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    sc.tex?.dispose();
    sc.tex = tex;
    sc.mat.map = tex;
    sc.mat.needsUpdate = true;
  }
  updateScreen(m, dt) {
    const sc = m.screen;
    sc.mat.opacity += (sc.target - sc.mat.opacity) * (1 - Math.exp(-3 * dt));
    sc.tether.material.opacity = sc.mat.opacity * 0.4;
    sc.panel.visible = sc.tether.visible = sc.mat.opacity > 0.01;
    sc.panel.position.y = sc.base + Math.sin(this.time * 0.8 + m.spin) * 12;
    if (this.cam) {
      // turn (about the vertical) to face the viewer
      const want = Math.atan2(this.cam.x - sc.panel.position.x, this.cam.z - sc.panel.position.z);
      let d = want - sc.panel.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      sc.panel.rotation.y += d * (1 - Math.exp(-2.5 * dt));
    }
  }

  // ---------------- searchlights for live connections
  syncBeams(m) {
    const want = m.conns ? Math.min(4, 1 + Math.floor(Math.log2(m.conns))) : 0;
    if (!m.beams) {
      if (!want) return;
      const group = new THREE.Group();
      group.position.copy(m.roof);
      this.group.add(group);
      m.beams = { group, list: [], phase: (hash(m.name) % 1000) / 159 };
    }
    const b = m.beams;
    // keep beams that are still wanted; extra ones fade out and are removed in updateBeams
    for (let i = 0; i < b.list.length; i++) b.list[i].target = i < want ? 1 : 0;
    while (b.list.filter((x) => x.target > 0).length < want) {
      const mat = beamMaterial(m.color.clone().lerp(new THREE.Color(0xffffff), 0.35));
      const mesh = new THREE.Mesh(beamGeo, mat);
      mesh.frustumCulled = false;
      const pivot = new THREE.Group();
      pivot.add(mesh);
      b.group.add(pivot);
      b.list.push({ pivot, mesh, mat, target: 1, k: b.list.length });
    }
    const len = BEAM_LEN * (0.55 + 0.45 * m.beamScale);
    const width = (60 + 55 * Math.sqrt(m.conns || 1)) * m.beamScale;
    for (const x of b.list) x.mesh.scale.set(width, len, width);
  }
  updateBeams(m, dt) {
    const b = m.beams;
    const n = b.list.length;
    for (let i = n - 1; i >= 0; i--) {
      const x = b.list[i];
      const o = x.mat.uniforms.opacity;
      o.value += ((x.target ? 0.22 : 0) - o.value) * (1 - Math.exp(-2 * dt));
      if (!x.target && o.value < 0.005) {
        b.group.remove(x.pivot);
        x.mat.dispose();
        b.list.splice(i, 1);
        continue;
      }
      // each beam leans out and circles at its own pace
      const t = this.time * (0.22 + 0.05 * x.k) + b.phase + (x.k * Math.PI * 2) / Math.max(1, n);
      x.pivot.rotation.set(0.32 + 0.1 * Math.sin(t * 1.7), t, 0, 'YXZ');
    }
    if (!b.list.length) {
      this.group.remove(b.group);
      m.beams = null;
    }
  }

  // ---------------- per-site routes (tracert)
  addRoute(district, hops) {
    this.removeRoute(district);
    const g = new THREE.Group();
    const top = district.origin.clone().setY(district.H + 40);
    const dist = P.isp.distanceTo(top);
    const mid = P.isp.clone().lerp(top, 0.5).add(new THREE.Vector3(0, Math.min(1200, dist * 0.18), 0));
    const curve = new THREE.CatmullRomCurve3([P.router, P.isp, mid, top]);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getSpacedPoints(160)),
      new THREE.LineDashedMaterial({ color: 0xffaa33, dashSize: 14, gapSize: 10, transparent: true, opacity: 0.8, fog: false })
    );
    line.computeLineDistances();
    g.add(line);
    const rest = hops.filter((h) => h.n > 1);
    const targets = [];
    rest.forEach((h, i) => {
      const p = curve.getPointAt((i + 1) / rest.length);
      const ok = !!h.ip;
      const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(ok ? 12 : 6), new THREE.MeshBasicMaterial({ color: ok ? 0xffaa33 : 0x665544, fog: false }));
      mesh.position.copy(p);
      mesh.userData = { kind: 'hop', item: { ...h, host: district.data.host, hops, local: p } };
      g.add(mesh);
      targets.push(mesh);
      const lab = labelSprite(`${h.n} · ${h.name || h.ip || '* * *'}${h.ms != null ? ` · ${h.ms}ms` : ''}`, { color: ok ? '#ffcc77' : '#887766', size: 10, fog: false, maxChars: 48 });
      lab.position.copy(p).add(new THREE.Vector3(0, 24, 0));
      g.add(lab);
    });
    this.group.add(g);
    this.nearTargets.push(...targets);
    district.netRoute = { group: g, targets };
  }
  removeRoute(district) {
    const r = district.netRoute;
    if (!r) return;
    this.nearTargets = this.nearTargets.filter((t) => !r.targets.includes(t));
    r.group.traverse((o) => {
      o.geometry?.dispose();
      if (o.material) {
        o.material.map?.dispose();
        o.material.dispose();
      }
    });
    this.group.remove(r.group);
    district.netRoute = null;
  }

  // ---------------- frame
  update(dt) {
    this.time += dt;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (p.at <= this.time) {
        (p.pk || this.packets).spawn(p.curve, p.color, p.dur, !p.pk, p.bytes || 0); // replies come home; lookup pulses go out
        this.pending.splice(i, 1);
      }
    }
    for (const c of this.connTargets.values()) {
      c.acc += dt * (0.35 + 0.25 * Math.min(c.count, 8));
      while (c.acc > 1) {
        c.acc -= 1;
        this.packets.spawn(c.curve, c.color, 2.6 + Math.random() * 1.4, Math.random() < 0.6);
      }
    }
    // the PC's whole traffic streams between the computer, the router and the ISP
    if (this.pc) {
      for (const [dir, rate] of [['down', this.pc.rxRate], ['up', this.pc.txRate]]) {
        const pps = Math.min(14, 1.2 * Math.log2(1 + rate / 25000));
        this.homeAcc[dir] += dt * pps;
        while (this.homeAcc[dir] > 1) {
          this.homeAcc[dir] -= 1;
          const color = dir === 'down' ? new THREE.Color(0x66ffff) : new THREE.Color(0xffaa55);
          this.packets.spawn(this.homeCurve, color, 1.3 + Math.random() * 0.5, dir === 'down', rate / Math.max(pps, 1));
        }
      }
    }
    this.packets.update(dt);
    if (this.streetsOn !== false) for (const r of this.roads) {
      for (let s = 0; s < 2; s++) {
        r.acc[s] += dt * r.rate;
        while (r.acc[s] > 1) {
          r.acc[s] -= 1;
          this.cars.spawn(s ? r.back : r.there, s ? TAIL_COLOR : HEAD_COLOR, r.dur * (0.85 + Math.random() * 0.3), s === 1);
        }
      }
    }
    this.cars.update(dt);
    // live routing: sparks queued by the last report, released over about a second
    for (const m of this.corps.values()) {
      const s = m.bgp;
      if (s && (s.qa || s.qw)) {
        s.acc += dt * (s.qa + s.qw);
        while (s.acc > 1 && (s.qa || s.qw)) {
          s.acc -= 1;
          const w = s.qw && (!s.qa || Math.random() < s.qw / (s.qa + s.qw));
          if (w) s.qw--;
          else s.qa--;
          this.routeSpark(m, w);
        }
      }
      if (m.alert && m.alert.visible) {
        const left = m.alertUntil - this.time;
        if (left <= 0) m.alert.visible = false;
        else {
          const p = 0.5 + 0.5 * Math.sin(this.time * 6);
          m.alert.userData.mat.uniforms.opacity.value = Math.min(1, left / 10) * (0.5 + 0.5 * p);
          m.alert.userData.ring.scale.x = m.alert.userData.ring.scale.z = 660 * (1 + 0.06 * p);
        }
      }
    }
    this.bgp.update(dt);
    this.certsUpdate(dt);
    this.infraUpdate(dt);
    this.secUpdate(dt);
    this.geoUpdate(dt);
    if (this.lookPk) this.lookPk.update(dt);
    this.logUpdate(dt);
    if (this.tags) this.tags.material.opacity = 0.8 + 0.2 * Math.sin(this.time * 2.2);
    const k = Math.exp(-1.4 * dt);
    for (const f of this.flows.values()) {
      f.heat *= k;
      f.line.material.opacity = Math.min(0.95, 0.3 + 0.08 * Math.log2(1 + f.requests) + 0.4 * f.heat);
    }
    for (const d of this.delivery.values()) {
      if (!d.line) continue;
      d.heat *= k;
      d.line.material.opacity = Math.min(0.95, 0.5 + 0.06 * Math.log2(1 + d.requests) + 0.35 * d.heat);
    }
    const ek = Math.exp(-dt / 2); // data rate: 2-second moving average
    const flow = (m) => {
      m.rate = (m.rate || 0) * ek + (m.burst || 0) / 2;
      m.burst = 0;
      return Math.min(1, Math.log10(1 + m.rate / 2000) / 3); // 2 KB/s faint … 2 MB/s full
    };
    for (const m of this.corps.values()) {
      m.logo.rotation.y = m.spin + this.time * 0.7;
      if (m.ticker) m.ticker.tex.offset.x += dt * m.ticker.speed;
      m.heat *= k;
      const f = flow(m);
      const dim = this.geoOn ? m.dim ?? 1 : 1; // slow to answer: dimmer
      m.wire.material.opacity = Math.min(1, 0.4 + 0.55 * m.heat + (m.conns ? 0.1 : 0) + 0.25 * f) * dim;
      m.fill.material.opacity = (0.05 + 0.12 * m.heat + 0.12 * f) * dim;
    }
    for (const m of this.minors.values()) {
      m.heat *= k;
      const f = flow(m);
      m.wire.material.opacity = Math.min(1, 0.45 + 0.5 * m.heat + 0.25 * f) * (this.geoOn ? m.dim ?? 1 : 1);
    }
    for (const m of this.corps.values())
      for (const mod of m.modules.values()) {
        mod.heat *= k;
        mod.wire.material.opacity = 0.42 + 0.55 * mod.heat + (mod.conns ? 0.15 : 0);
        mod.fill.material.opacity = 0.07 + 0.2 * mod.heat;
        if (mod.grow < 1) {
          mod.grow = Math.min(1, mod.grow + dt * 1.8);
          mod.group.scale.y = 1 - Math.pow(1 - mod.grow, 3);
        }
      }
    for (const m of [...this.corps.values(), ...this.minors.values()]) if (m.beams) this.updateBeams(m, dt);
    for (const m of this.corps.values()) if (m.screen) this.updateScreen(m, dt);
    if (Math.floor(this.time / 1.5) !== this.tickerTick) {
      this.tickerTick = Math.floor(this.time / 1.5);
      for (const m of this.corps.values()) {
        if (m.tickerDirty) this.drawTicker(m);
        this.syncScreen(m);
      }
    }
    const pulse = 0.75 + 0.25 * Math.sin(this.time * 3);
    for (const it of Object.values(this.home)) it.wire.material.opacity = pulse;
  }

  // ---------------- descriptions for the HUD / panels
  describe(kind, item) {
    if (kind === 'mega' || kind === 'minor') {
      const hosts = [...item.hosts];
      const procs = [...item.procs];
      const traffic = `${item.requests} requests (${fmtBytes(item.bytes || 0)}) from this browser · ${item.conns} live connections on this PC${procs.length ? ' (' + procs.slice(0, 4).join(', ') + ')' : ''}`;
      const known = kind === 'minor' ? [item.rank && `#${item.rank} of the top ${SKYLINE.sites.length} sites`, item.owner && `owned by ${item.owner}`].filter(Boolean).join(' · ') : '';
      const head = kind === 'mega' ? `${formatValue(item.corp)} · ${traffic}` : known ? `${known} · ${traffic}` : traffic;
      const via = this.deliveredVia(item);
      return {
        kind: kind === 'mega' ? `CORPORATION · ${item.name}` : `BUILDING · ${item.name}`,
        text: via ? `${head} · delivered by ${via}` : head,
        sub: item.site ? `click to jack in » ${item.site}` : 'no site to visit (bare address)',
        body: [
          head,
          '',
          kind === 'mega' ? `Owns: ${item.corp.domains.slice(0, 14).join(', ')}${item.corp.domains.length > 14 ? ', …' : ''}` : '',
          '',
          hosts.length ? 'Hosts seen this session:' : 'No hosts seen yet this session.',
          ...hosts.slice(0, 22),
          ...this.relationLines(item),
          ...(kind === 'mega' ? this.interconnectLines(item) : []),
          ...(kind === 'mega' ? this.routeLines(item) : []),
          ...(kind === 'mega' ? this.certLines(item) : []),
          ...(kind === 'mega' ? this.infraLines(item) : []),
          ...this.whoLines(item),
          ...this.secLines(item),
          ...this.geoLinesFor(item),
          ...this.lookupLines(item),
        ].join('\n'),
      };
    }
    if (kind === 'ix') {
      const names = item.towerItems.map((m) => m.name);
      return {
        kind: `INTERNET EXCHANGE · ${item.name}`,
        text: `${item.city}${item.country ? ', ' + item.country : ''} · ${item.members} member networks · ${names.length} towers: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ', …' : ''}`,
        sub: item.url ? `click to jack in » ${item.url}` : 'no site listed',
        body: [
          `${item.name}, ${item.city}${item.country ? ', ' + item.country : ''}`,
          `${item.members} member networks exchange traffic here directly.`,
          '',
          `Towers present (${names.length}):`,
          ...names.map((n) => '  ' + n),
          '',
          `Source: ${INFRA.source.exchanges}`,
        ].join('\n'),
      };
    }
    if (kind === 'sky') {
      const group = item.ownerIdx >= 0 ? this.sky.entries.filter((s) => s.ownerIdx === item.ownerIdx) : [];
      const owner = item.tower ? this.corps.get(item.tower).name : item.owner;
      const cert = this.certSky.get(item.domain);
      const certText = cert && `new certificate ${clock(cert.t / 1000)} (${cert.ca})${cert.n > 1 ? `, ${cert.n} this session` : ''}`;
      return {
        kind: `SITE #${item.rank} · ${item.domain}`,
        text: `${owner ? `owned by ${owner}` : 'owner not in the map'} · #${item.rank} of the top ${this.sky.N} sites${certText ? ' · ' + certText : ''}`,
        sub: `click to jack in » https://${item.domain}`,
        body: [
          `${item.domain}: #${item.rank} of the top ${this.sky.N} sites`,
          owner ? `Owner: ${owner}${item.owner && item.owner !== owner ? ` (${item.owner})` : ''}` : 'Owner: not in the map',
          ...this.whoLines(item),
          cert ? `Latest certificate: ${clock(cert.t / 1000)} for ${cert.name}${cert.count > 1 ? ` +${cert.count - 1} more names` : ''}, issued by ${cert.ca} (${cert.n} seen this session)` : '',
          group.length > 1 ? `\n${group.length} of its owner's sites are in the top ${this.sky.N}:\n${group.slice(0, 30).map((s) => `  #${s.rank} ${s.domain}`).join('\n')}` : '',
          '',
          `Ranking: ${SKYLINE.source.ranking}`,
          `Owners: ${SKYLINE.source.owners}`,
        ].join('\n'),
      };
    }
    if (kind === 'home') {
      let lines = item.lines;
      if (item.role === 'THIS COMPUTER') {
        const byProc = procCounts(this.connList || []);
        lines = [
          ...lines,
          '',
          `Live connections: ${this.stats.conns}  ·  browser requests this session: ${this.stats.requests} to ${this.stats.hosts.size}${this.stats.hosts.size >= HOSTS_MAX ? '+' : ''} hosts (${this.stats.trackers} to trackers), ${fmtBytes(this.stats.bytes)} received`,
          ...(this.pc
            ? [
                `Network adapters now: ↓ ${fmtRate(this.pc.rxRate)}  ↑ ${fmtRate(this.pc.txRate)}`,
                `Since CYBERDECK started: ${fmtBytes(this.pc.rx)} received, ${fmtBytes(this.pc.tx)} sent (every program, LAN traffic included)`,
              ]
            : []),
          '',
          'Programs talking to the net:',
          ...[...byProc].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([p, n]) => `  ${p}: ${n}`),
        ];
      }
      return { kind: `HOME · ${item.role}`, text: lines[0] || item.role, sub: 'click for details', body: lines.join('\n') };
    }
    if (kind === 'screen') {
      const rows = (item.screenRows || []).slice().sort((p, q) => q.count - p.count);
      const byProc = procCounts(rows);
      return {
        kind: `LIVE · ${item.name}`,
        text: `${item.conns} live connections · ${item.requests} browser requests (${fmtBytes(item.bytes)})`,
        sub: 'click for the full list',
        body: [
          `${item.conns} live connections from this PC · ${item.requests} requests from this browser, ${fmtBytes(item.bytes)} received`,
          '',
          'Programs:',
          ...[...byProc].sort((a, b) => b[1] - a[1]).map(([p, n]) => `  ${p}: ${n}`),
          '',
          'Connections (remote host : port × count):',
          ...rows.map((r) => `  ${r.host}:${r.port} ×${r.count}  ${r.procs.join(', ')}`),
        ].join('\n'),
      };
    }
    if (kind === 'host') {
      const procs = [...item.procs];
      const line = `${item.requests} requests (${fmtBytes(item.bytes)}) from this browser · ${item.conns} live connections${procs.length ? ' (' + procs.join(', ') + ')' : ''}`;
      return {
        kind: `HOST · ${item.owner.name}`,
        text: item.host,
        sub: line,
        body: [item.host, '', `Owner: ${item.owner.name}`, line, '', `${item.owner.modules.size} hosts of ${item.owner.name} seen this session${item.owner.overflow.size ? ` (+${item.owner.overflow.size} not drawn)` : ''}`].join('\n'),
      };
    }
    if (kind === 'hop') {
      return {
        kind: `ROUTE HOP ${item.n} → ${item.host}`,
        text: `${item.ip || 'no reply (* * *)'}${item.name ? ' · ' + item.name : ''}${item.ms != null ? ' · ' + item.ms + ' ms' : ''}`,
        sub: 'click for the full route',
        body: [`tracert ${item.host}`, '', ...item.hops.map(fmtHop)].join('\n'),
      };
    }
    return null;
  }
}

// Skyline buildings: thin glowing edges, a faint fill, fading with distance but never fully,
// so the whole city still reads from above.
const clock = (t) => new Date(t * 1000).toLocaleTimeString([], { hour12: false });

function skylineMaterial(bary) {
  return new THREE.ShaderMaterial({
    defines: bary ? { BARY: 1 } : {},
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { fogDensity: { value: 0.0006 }, fogFloor: { value: 0.28 } },
    vertexShader: `
      varying vec3 vL; varying vec3 vS; varying vec3 vC; varying float vDepth;
      #ifdef BARY
        attribute vec3 bary;
        varying vec3 vB;
      #endif
      void main() {
        vL = position;
        #ifdef BARY
          vB = bary;
        #endif
        vS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #else
          vC = vec3(1.0);
        #endif
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float fogDensity; uniform float fogFloor;
      varying vec3 vL; varying vec3 vS; varying vec3 vC; varying float vDepth;
      #ifdef BARY
        varying vec3 vB;
      #endif
      void main() {
        #ifdef BARY
          // nearest edge of this triangle that is a real edge of the shape (not a face diagonal)
          float d = min(min(vB.x, vB.y), vB.z);
          float a = 0.035 + 0.75 * (1.0 - smoothstep(0.0, fwidth(d) * 1.6, d));
        #else
        // distance to the nearest edge of this face, in world units
        vec3 e = vec3((0.5 - abs(vL.x)) * vS.x, (0.5 - abs(vL.y - 0.5)) * vS.y, (0.5 - abs(vL.z)) * vS.z);
        float lo = min(min(e.x, e.y), e.z);
        float hi = max(max(e.x, e.y), e.z);
        float mid = e.x + e.y + e.z - lo - hi;
        float w = fwidth(mid) * 1.4 + 0.5;
        float a = 0.035 + 0.75 * (1.0 - smoothstep(0.0, w, mid));
        #endif
        float f = 1.0 - exp(-pow(fogDensity * vDepth, 2.0));
        gl_FragColor = vec4(vC, a * mix(1.0, fogFloor, f));
      }`,
  });
}

// Building shapes for the skyline and the smaller sites: unit footprint (x and z in ±0.5), standing
// on y = 0, 1 tall, scaled per building to its width and height. Low buildings can be anything;
// tall ones get shapes that still read when stretched (no squashed spheres).
const SHAPES_LOW = [['box', 46], ['pyramid', 12], ['dome', 11], ['sphere', 9], ['ziggurat', 10], ['cylinder', 6], ['octagon', 6]];
const SHAPES_TALL = [['box', 50], ['cylinder', 8], ['octagon', 8], ['tapered', 10], ['obelisk', 8], ['needle', 7], ['domed', 9]];
function shapeOf(name, aspect) {
  const list = aspect < 1.3 ? SHAPES_LOW : SHAPES_TALL;
  let r = (hash(name) >>> 11) % 100;
  for (const [s, n] of list) if ((r -= n) < 0) return s;
  return 'box';
}
const shapeCache = new Map();
function shapeGeom(shape, bary = false) {
  const key = shape + (bary ? '+b' : '');
  if (shapeCache.has(key)) return shapeCache.get(key);
  const cyl = (rt, rb, h, seg, y, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open).translate(0, y + h / 2, 0);
  const box = (w, h, y) => new THREE.BoxGeometry(w, h, w).translate(0, y + h / 2, 0);
  const cap = (r, h, y, seg) => new THREE.SphereGeometry(r, seg, Math.max(3, seg / 3), 0, Math.PI * 2, 0, Math.PI / 2).scale(1, h / r, 1).translate(0, y, 0);
  const parts = {
    box: () => [box(1, 1, 0)],
    pyramid: () => [cyl(0, Math.SQRT1_2, 1, 4, 0).rotateY(Math.PI / 4)],
    dome: () => [cyl(0.5, 0.5, 0.42, 12, 0, true), cap(0.5, 0.58, 0.42, 12)],
    sphere: () => [box(0.8, 0.12, 0), new THREE.SphereGeometry(0.5, 12, 8).scale(1, 0.88, 1).translate(0, 0.56, 0)],
    ziggurat: () => [box(1, 0.4, 0), box(0.72, 0.33, 0.4), box(0.46, 0.27, 0.73)],
    cylinder: () => [cyl(0.5, 0.5, 1, 12, 0)],
    octagon: () => [cyl(0.5, 0.5, 1, 8, 0).rotateY(Math.PI / 8)],
    tapered: () => [cyl(0.32, Math.SQRT1_2, 1, 4, 0).rotateY(Math.PI / 4)],
    obelisk: () => [cyl(0.7 * Math.SQRT1_2, Math.SQRT1_2, 0.86, 4, 0).rotateY(Math.PI / 4), cyl(0, 0.7 * Math.SQRT1_2, 0.14, 4, 0.86).rotateY(Math.PI / 4)],
    needle: () => [cyl(0.36, 0.5, 0.62, 10, 0), cyl(0, 0.36, 0.38, 10, 0.62)],
    domed: () => [cyl(0.5, 0.5, 0.8, 12, 0, true), cap(0.5, 0.2, 0.8, 12)],
  }[shape]();
  // one attribute set (position, normal, uv) on every part, then one geometry
  let g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  if (bary) g = withBary(g);
  g.computeBoundingSphere();
  shapeCache.set(key, g);
  return g;
}
// the outline of a shape, for the smaller sites' line drawings
function shapeEdges(shape) {
  const key = shape + '+e';
  if (!shapeCache.has(key)) shapeCache.set(key, new THREE.EdgesGeometry(shapeGeom(shape), 15));
  return shapeCache.get(key);
}
// Barycentric coordinates per triangle corner, so the shader can draw each triangle's edges.
// An edge shared with a neighbour in the same plane (a face's diagonal) is switched off by
// holding its coordinate at 1.
function withBary(g) {
  const pos = g.attributes.position;
  const nTri = pos.count / 3;
  const v = (i) => new THREE.Vector3().fromBufferAttribute(pos, i);
  const key = (p) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`; // -0 prints as 0
  const normals = [];
  const edges = new Map();
  for (let t = 0; t < nTri; t++) {
    const [a, b, c] = [v(3 * t), v(3 * t + 1), v(3 * t + 2)];
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    normals.push(n.length() > 1e-9 ? n.normalize() : null);
    if (!normals[t]) continue;
    const ks = [key(a), key(b), key(c)];
    for (let i = 0; i < 3; i++) {
      const e = [ks[(i + 1) % 3], ks[(i + 2) % 3]].sort().join('|');
      (edges.get(e) || edges.set(e, []).get(e)).push(t);
    }
  }
  const out = new Float32Array(pos.count * 3);
  for (let t = 0; t < nTri; t++) {
    const ks = [0, 1, 2].map((j) => key(v(3 * t + j)));
    for (let i = 0; i < 3; i++) {
      const e = [ks[(i + 1) % 3], ks[(i + 2) % 3]].sort().join('|');
      const flat = !normals[t] || (edges.get(e) || []).some((u) => u !== t && normals[u].dot(normals[t]) > 0.999);
      for (let j = 0; j < 3; j++) out[(3 * t + j) * 3 + i] = j === i || flat ? 1 : 0;
    }
  }
  g.setAttribute('bary', new THREE.BufferAttribute(out, 3));
  return g;
}

// An app-icon style badge: the logo on a light card inside a frame in the company's colour.
function badgeCanvas(img, name, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const rr = (x, y, w, h, r) => {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
  };
  rr(10, 10, 236, 236, 40);
  g.fillStyle = 'rgba(2, 10, 18, 0.9)';
  g.fill();
  g.shadowColor = color;
  g.shadowBlur = 14;
  g.lineWidth = 8;
  g.strokeStyle = color;
  g.stroke();
  g.shadowBlur = 0;
  // light card, unless the logo itself is nearly white (then a dark card so it stays visible)
  rr(30, 30, 196, 196, 28);
  g.fillStyle = img && isLightImage(img) ? '#13202c' : '#f2f6fa';
  g.fill();
  if (img) {
    const w = img.naturalWidth || 176;
    const h = img.naturalHeight || 176;
    const k = 164 / Math.max(w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 128 - (w * k) / 2, 128 - (h * k) / 2, w * k, h * k);
  } else {
    // no logo could be fetched: the name instead
    g.fillStyle = '#0a1a26';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const words = name.split(/[\s/]+/).filter(Boolean).slice(0, 3);
    let size = 64;
    g.font = `bold ${size}px Consolas, monospace`;
    while (size > 18 && Math.max(...words.map((w) => g.measureText(w).width)) > 170) g.font = `bold ${(size -= 4)}px Consolas, monospace`;
    words.forEach((w, i) => g.fillText(w, 128, 128 + (i - (words.length - 1) / 2) * size * 1.05));
  }
  return c;
}

function isLightImage(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 48;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, 48, 48);
  const d = g.getImageData(0, 0, 48, 48).data;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    n++;
  }
  return n > 40 && sum / n > 225;
}

// A floating terminal screen: programs holding connections, then the connections themselves.
function screenCanvas(m, rows) {
  const W = 640;
  const H = 480;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const color = '#' + m.color.clone().offsetHSL(0, 0, 0.12).getHexString();
  g.fillStyle = 'rgba(2, 9, 18, 0.9)';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = color;
  g.lineWidth = 4;
  g.strokeRect(2, 2, W - 4, H - 4);
  for (let y = 0; y < H; y += 4) {
    g.fillStyle = 'rgba(255,255,255,0.025)';
    g.fillRect(0, y, W, 1);
  }
  const mono = (px, bold) => `${bold ? 'bold ' : ''}${px}px "Cascadia Mono", Consolas, monospace`;
  const fit = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  g.textBaseline = 'top';
  g.font = mono(26, true);
  g.fillStyle = '#ffffff';
  g.fillText(fit(m.name, 26), 22, 18);
  g.font = mono(18);
  g.fillStyle = m.conns ? '#7dffb0' : '#6a8a98';
  g.textAlign = 'right';
  g.fillText(m.conns ? `● LIVE ${m.conns}` : '○ NO LIVE CONN', W - 22, 24);
  g.textAlign = 'left';
  g.fillStyle = color;
  g.fillRect(22, 56, W - 44, 2);
  g.font = mono(17);
  g.fillStyle = '#9fc6d4';
  g.fillText(`browser requests ${m.requests} · ${fmtBytes(m.bytes)}   ·   hosts ${m.modules.size + m.overflow.size}`, 22, 66);
  let y = 100;
  const procs = [...procCounts(rows)].sort((a, b) => b[1] - a[1]).slice(0, 4);
  g.font = mono(15, true);
  g.fillStyle = color;
  g.fillText('PROGRAM', 22, y);
  g.fillText('CONN', W - 90, y);
  y += 24;
  g.font = mono(18);
  if (!procs.length) {
    g.fillStyle = '#6a8a98';
    g.fillText('— none right now —', 22, y);
    y += 26;
  }
  for (const [p, n] of procs) {
    g.fillStyle = '#e8f6fb';
    g.fillText(fit(p, 34), 22, y);
    g.fillText(String(n), W - 90, y);
    y += 26;
  }
  y += 10;
  g.font = mono(15, true);
  g.fillStyle = color;
  g.fillText('REMOTE HOST : PORT', 22, y);
  g.fillText('×', W - 90, y);
  y += 24;
  g.font = mono(16);
  const room = Math.floor((H - 16 - y) / 23);
  rows.slice(0, room).forEach((r) => {
    g.fillStyle = '#cfe6ee';
    g.fillText(fit(`${r.host}:${r.port}`, 52), 22, y);
    g.fillText(String(r.count), W - 90, y);
    y += 23;
  });
  if (rows.length > room) {
    g.fillStyle = '#6a8a98';
    g.fillText(`+${rows.length - room} more`, 22, y);
  }
  return c;
}

// Live connections per program, summed over rows that carry { byProc: { program: count } }.
function procCounts(rows) {
  const m = new Map();
  for (const r of rows) for (const [p, n] of Object.entries(r.byProc || {})) m.set(p, (m.get(p) || 0) + n);
  return m;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

function isPrivateIp(ip) {
  return /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fe80:|f[cd])/i.test(ip);
}
function fmtHop(h) {
  return `${String(h.n).padStart(2)}  ${(h.ip || '*').padEnd(16)} ${h.ms != null ? (h.ms + ' ms').padStart(7) : '      *'}  ${h.name || ''}`;
}
