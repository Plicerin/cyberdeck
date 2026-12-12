// CYBERDECK's globe view: the session on the planet. The city sends a plain copy of what its floor
// map shows (src/globe.js): you, each timed host at its server's city, each program's live
// connection, the undersea cables and the internet exchanges, and the downtown companies at their
// head offices; this page draws them with the
// ImmersiveMap library (WebGPU). With GLOBE STREET MAPS off the map is the world overview the
// library ships (biomes, lakes, main roads), read from this app: nothing is fetched from anywhere.
import { ImmersiveMap, ImmersiveMapSettings, ImmersiveMapLayersController, ImmersiveMapCameraPosition, CameraFlightOptions } from '/lib/dist/index.js';
import { applyTheme, nightTheme, protomapsBasemapMapStyle } from '/lib/dist/style/theme.js';
import { GeoScreenProjectionFrameConstants } from '/lib/dist/geo/geo-screen-projection-math.js';

const OVERVIEW = new URL('/lib/assets/overview.pmtiles', location.href).href;
const $ = (id) => document.getElementById(id);
const mk = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
// a picture (a company's logo badge, sent by the city as a data: URL)
const img = (cls, src) => {
  const e = document.createElement('img');
  e.className = cls;
  e.src = src;
  e.alt = '';
  return e;
};
const post = (m) => window.parent.postMessage(m, '*'); // the city: only a file: page may frame this one
const geo = (lat, lon) => ({ latitude: lat, longitude: lon });
// a colour darkened: the map draws a line solid whatever its alpha, so a dim line is a dark one
const dim = (hex, f) => rgba(hex).map((v, i) => (i < 3 ? v * f : 1));
const rgba = (hex, a = 1) => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255, a];
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
const num = (n) => Math.round(n).toLocaleString('en-US');
// the city's round-trip colours: green under 10 ms to red at 300 ms and beyond (net.js latColor)
function latHex(ms) {
  const h = 0.36 * (1 - Math.min(1, Math.max(0, Math.log10(Math.max(ms, 1) / 10) / Math.log10(30))));
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const v = 0.55 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}
// a short, stable name for shapes (the map rebuilds a layer only when its identity changes)
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
// a great-circle arc, split where it crosses the date line
function arc(a, b, n = 48) {
  const r = Math.PI / 180;
  const v = (p) => [Math.cos(p.lat * r) * Math.cos(p.lon * r), Math.cos(p.lat * r) * Math.sin(p.lon * r), Math.sin(p.lat * r)];
  const A = v(a);
  const B = v(b);
  const d = Math.acos(Math.min(1, Math.max(-1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])));
  if (d < 1e-6) return [];
  const lines = [[]];
  let prev = null;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const s1 = Math.sin((1 - t) * d) / Math.sin(d);
    const s2 = Math.sin(t * d) / Math.sin(d);
    const x = s1 * A[0] + s2 * B[0];
    const y = s1 * A[1] + s2 * B[1];
    const z = s1 * A[2] + s2 * B[2];
    const p = { lat: Math.atan2(z, Math.hypot(x, y)) / r, lon: Math.atan2(y, x) / r };
    if (prev && Math.abs(p.lon - prev.lon) > 180) {
      const edge = prev.lon > 0 ? 180 : -180;
      const f = (edge - prev.lon) / (p.lon + (edge > 0 ? 360 : -360) - prev.lon);
      const lat = prev.lat + (p.lat - prev.lat) * f;
      lines[lines.length - 1].push(geo(lat, edge));
      lines.push([geo(lat, -edge)]);
    }
    lines[lines.length - 1].push(geo(p.lat, p.lon));
    prev = p;
  }
  return lines.filter((l) => l.length > 1);
}

// ------------------------------------------------------------------ what's shown
const SHOW_KEY = 'cyberdeck.globe.layers';
const LAYERS = [
  { id: 'servers', name: 'SERVERS', color: '#3cff8a', layers: ['arcs', 'hosts'] },
  { id: 'programs', name: 'PROGRAMS', color: '#b48cff', layers: ['progArcs', 'programs'] },
  { id: 'cables', name: 'CABLES', color: '#2fc8ff', layers: ['cables'] },
  { id: 'exchanges', name: 'EXCHANGES', color: '#ffc857', layers: ['exchanges'] },
  { id: 'hq', name: 'HEAD OFFICES', color: '#8fb8ff', layers: ['hq'] }, // the downtown companies', from Wikidata
  { id: 'satellites', name: 'SATELLITES', color: '#d8f6ff', layers: [] }, // drawn by the glow layer only
  { id: 'lasers', name: 'LASER LINKS', color: '#ff2a6d', layers: [] }, // Starlink's, as they're built: not published
  { id: 'names', name: 'NAMES', color: '#ffffff', layers: [] },
];
const show = (() => {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SHOW_KEY)) || {};
  } catch {}
  return Object.fromEntries(LAYERS.map((l) => [l.id, saved[l.id] !== false]));
})();

let map = null;
let fx = null; // the glow layer (src/globe-fx.js), when WebGL is there
let glitch = 1; // the city's GLITCH slider, 0..1
let infra = null;
let corpById = new Map(); // the downtown companies (infra.companies) by id
let litKey = ''; // which head offices are lit, as last drawn
let snap = null;
let streetMaps = false;
let centered = false;
const TILT = 0.32; // the opening view's tilt, radians from straight down
// how far in the world map that ships with the app goes: its roads and borders stop past this, and
// a little further in there is nothing but black (streets come only with GLOBE STREET MAPS)
const OFFLINE_MAX_ZOOM = 5.5;
const taps = { layer: 0, background: 0, satellite: 0 }; // for tests
let sats = null; // globe/satellites.json, once loaded
let lastSat = null; // the satellite last clicked, as the glow layer found it
let satHitAt = 0;
const SPEEDS = [1, 60, 600]; // how fast the satellites' time runs
let speed = 0;
const shapes = {}; // layer id → { id → what it stands for }

// ------------------------------------------------------------------ talking to the city
addEventListener('message', (e) => {
  if (e.source !== window.parent || !e.data || typeof e.data !== 'object') return;
  const m = e.data;
  if (typeof m.glitch === 'number') {
    glitch = Math.max(0, Math.min(1, m.glitch));
    fx?.setGlitch(glitch);
    document.documentElement.style.setProperty('--glitch', String(glitch));
  }
  if (m.type === 'init') init(m);
  else if (m.type === 'companies' && infra && Array.isArray(m.companies)) {
    // the same companies again, with logos the city has fetched since
    infra.companies = m.companies;
    corpById = new Map(m.companies.map((c) => [c.id, c]));
    if (map && snap) drawNames();
  } else if (m.type === 'data') {
    snap = m.snap;
    if (map) drawSession();
  } else if (m.type === 'shown') {
    window.focus();
    if (fx) fx.running = true;
    map?.requestFrame();
  } else if (m.type === 'hidden' && fx) fx.running = false;
});
addEventListener('keydown', (e) => {
  if (e.code === 'KeyM' || e.code === 'Escape') {
    e.preventDefault();
    post({ type: 'close' });
  }
});
post({ type: 'hello' });

async function init(m) {
  if (map || infra) return; // once per page
  infra = m.infra;
  infra.companies ||= [];
  corpById = new Map(infra.companies.map((c) => [c.id, c]));
  streetMaps = !!m.streetMaps;
  renderLayerButtons();
  if (!navigator.gpu) return fail('this copy of Chromium has no WebGPU');
  // the night palette, on the globe too; with only the overview there's no sea to paint, so the
  // ground under the biomes is the deep blue of the city's sky
  const theme = applyTheme(nightTheme, (t) => {
    t.globeLayers = null;
    t.globeLabels = null;
    if (!streetMaps) {
      t.layers.land = t.layers.water = [0.004, 0.016, 0.04, 1];
      // the continents in the dark teal of the city's glass, a little lighter where the land is
      // open (deserts, grassland, ice) than under forest; the main roads faint cyan circuits
      for (const k of Object.keys(t.layers.biomes)) {
        if (!Array.isArray(t.layers.biomes[k])) continue; // settings among the colours
        const [r, g, b] = t.layers.biomes[k];
        const l = Math.max(0, (r + g + b) / 3 - 0.16) * 2.2;
        t.layers.biomes[k] = [0.012 + l * 0.05, 0.06 + l * 0.16, 0.085 + l * 0.2, 1];
      }
      t.layers.overviewRoads.major = [0.1, 0.55, 0.68, 1];
      t.layers.overviewRoads.minor = [0.05, 0.3, 0.38, 1];
      t.layers.overviewRoads.majorWidthPoints = 1.2;
      t.layers.overviewRoads.minorWidthPoints = 0.8;
    }
  });
  // smaller disk caches than the library's (2 GB of tiles, 512 MB of building models)
  // the globe may be tilted at any zoom (the map stands a far-out globe upright by default), so
  // the arcs can be seen rising off it and the beams standing on it
  let settings = ImmersiveMapSettings.default
    .night(true)
    .cameraSettings({ globeUprightPull: null })
    .mapStyle(protomapsBasemapMapStyle(theme))
    .tileSettings({ preparedDiskCacheSizeInBytes: 512 * 2 ** 20 })
    .modelArchiveSettings({ diskCacheSizeInBytes: 256 * 2 ** 20 });
  if (!streetMaps) settings = settings.tileArchive(OVERVIEW).modelArchive(null).zoomRange({ maximum: OFFLINE_MAX_ZOOM });
  try {
    map = await ImmersiveMap.create({
      container: $('map'),
      settings,
      camera: { center: [0, 25], zoom: 1.4 },
      layers: new ImmersiveMapLayersController({ cacheLimitBytes: 0 }), // the session's shapes are never kept on disk
    });
  } catch (e) {
    return fail(e?.message || String(e));
  }
  map.ready.catch((e) => console.log('[globe] map tiles failed:', e?.message));
  // at the offline map's limit, say why it goes no further and what would
  if (!streetMaps) setInterval(() => ($('edge').hidden = !(map.view.zoom >= OFFLINE_MAX_ZOOM - 0.05)), 250);
  map.onDeviceLost(() => console.log('[globe] graphics device lost; the map rebuilds itself'));
  map.onLayerTap((e) => {
    // a satellite just clicked wins over the ground's cables, arcs and exchanges under it
    if (performance.now() - satHitAt < 500 && !['hosts', 'programs', 'home'].includes(e.layer.id)) return;
    taps.layer++;
    openPanel(e.layer.id, e.shapeID);
  });
  // a click on the bare map closes the details: the map reports taps on shapes only, so a click
  // (a press that didn't drag) that no shape answered within a moment counts as the bare map
  let down = null;
  $('map').addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }), true); // a layer over the canvas takes the presses
  $('map').addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    const hit = show.satellites && fx?.pickSatellite(e.clientX, e.clientY);
    if (hit) {
      satHitAt = performance.now();
      lastSat = hit;
      taps.satellite++;
      return openPanel('satellite');
    }
    const seen = taps.layer;
    setTimeout(() => seen === taps.layer && (taps.background++, ($('panel').hidden = true)), 450);
  }, true);
  // tilted a little, so the arcs rise off the planet and the beams stand on it
  if (!centered) map.camera.jump(ImmersiveMapCameraPosition.make(25, 0, 1.6, 0, TILT));
  drawInfra();
  if (snap) drawSession();
  applyShow();
  console.log('[globe] up', streetMaps ? 'street maps' : 'offline world map');
  startFx();
}

// ------------------------------------------------------------------ the glow layer
// src/globe-fx.js, bundled to /fx.js: a WebGL canvas over the map's, fed the map's camera every
// frame the map draws (by way of the annotations, which the map hands its camera each frame)
async function startFx() {
  try {
    const { createFx } = await import('/fx.js');
    const c = mk('canvas');
    c.id = 'fx';
    $('map').querySelector('canvas').after(c);
    fx = createFx(c);
  } catch (e) {
    fx = null;
    return console.log('[globe] no glow layer:', e?.message || e);
  }
  fx.setGlitch(glitch);
  fx.setInfra(infra);
  drawCompanies(true);
  // the communication satellites: a snapshot of their orbits that ships with the app
  fetch('/satellites.json')
    .then((r) => r.json())
    .then((d) => {
      sats = d;
      fx.setSatellites(d);
      fx.setShow(show);
      if (snap) drawSession();
    })
    .catch((e) => console.log('[globe] no satellites:', e?.message));
  fx.setShow(show);
  if (snap) fx.setSession(fxSession());
  const ann = map.annotations;
  const drawn = ann.frameDrawn.bind(ann);
  let warned = false;
  ann.frameDrawn = (w, h, cam, pres, i) => {
    drawn(w, h, cam, pres, i);
    try {
      fx.setCamera(fxCamera(w, h, cam, pres));
    } catch (e) {
      if (!warned) (warned = true), console.log('[globe] glow layer camera:', e?.message);
    }
  };
  map.requestFrame();
}
// column-major 4×4 product
function mul(a, b) {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
// The map puts a point of the unit sphere u at R·T·u − (0, 0, R) (geo-screen-projection-math.js,
// rotatedSphereInto), so one matrix takes the glow layer's sphere to the screen, and the eye
// comes back to the sphere's frame by the inverse (T is a rotation: its inverse is its transpose).
function fxCamera(w, h, cam, pres) {
  const c = new GeoScreenProjectionFrameConstants(w, h, cam, pres);
  const R = c.globe.radius;
  const T = c.globeTransposedRotationMatrix;
  const model = mul(Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -R, 1), mul(T, Float64Array.of(R, 0, 0, 0, 0, R, 0, 0, 0, 0, R, 0, 0, 0, 0, 1)));
  const q = [cam.eye[0], cam.eye[1], cam.eye[2] + R];
  const eye = [0, 1, 2].map((r) => (T[r * 4] * q[0] + T[r * 4 + 1] * q[1] + T[r * 4 + 2] * q[2]) / R);
  // the glow is for the planet: it fades as the globe unrolls into the flat map close in
  const zoom = pres?.semanticWorldState?.cameraState?.zoom ?? map.view.zoom;
  const fade = Math.max(0, 1 - 3 * c.globe.transition) * Math.min(1, Math.max(0, (6.5 - zoom) / 2));
  return { mvp: mul(cam.matrix, model), eye, fade, zoom };
}
function fxSession() {
  return {
    home: snap.home && { lat: snap.home.lat, lon: snap.home.lon },
    servers: places.map((p) => ({ lat: p.lat, lon: p.lon, color: p.color, n: p.hosts.length, ms: p.ms, edge: p.edge })),
    programs: progPlaces.map((p) => ({ lat: p.lat, lon: p.lon, n: p.conns.length })),
    connColor: snap.connColor,
  };
}
function fail(why) {
  const f = $('fail');
  f.replaceChildren(mk('b', null, 'GLOBE UNAVAILABLE'), mk('div', null, `The globe needs WebGPU, which this graphics card or driver doesn't offer here (${String(why).slice(0, 160)}). The city works as before: M or Esc goes back.`));
  f.hidden = false;
  console.log('[globe] unavailable:', String(why).slice(0, 160));
}

// ------------------------------------------------------------------ drawing
function drawInfra() {
  // undersea cables: one line per stretch, a tower's own in its colour, planned ones faint
  const lines = [];
  shapes.cables = {};
  let id = 1;
  infra.cables.forEach((c, ci) => {
    for (const l of c.lines) {
      shapes.cables[id] = ci;
      // dark on the ground: the glow layer's sparks running down them carry the light
      lines.push({ id: id++, coordinates: l.map(([lon, lat]) => geo(lat, lon)), style: { color: dim(c.color, c.planned ? 0.18 : c.owner ? 0.6 : 0.4), widthPoints: c.owner ? 1.6 : 1 } });
    }
  });
  map.layers.register('cables', { identity: 'cables:' + hash(JSON.stringify(infra.cables.map((c) => [c.name, c.color]))), polylines: lines });
  // internet exchanges: gold, sized by member networks
  shapes.exchanges = {};
  const ix = infra.exchanges.map((x, i) => {
    shapes.exchanges[i + 1] = i;
    return { id: i + 1, coordinate: geo(x.lat, x.lon), style: { color: rgba(infra.ixColor, 0.55), radiusPoints: 3 + Math.sqrt(x.members) / 7, strokeColor: rgba(infra.ixColor, 1), strokeWidthPoints: 1.2 } };
  });
  map.layers.register('exchanges', { identity: 'ix:' + infra.exchanges.length, points: ix });
  // the downtown companies' head offices: a small light each in its building's colour (the glow
  // layer stands a beam on it)
  shapes.hq = {};
  const hq = infra.companies.filter((c) => c.hq).map((c, i) => {
    shapes.hq[i + 1] = c.id;
    return { id: i + 1, coordinate: geo(c.lat, c.lon), style: { color: rgba(c.color, 0.35), radiusPoints: 2.5 + Math.sqrt(Math.max(1, c.value)) / 14, strokeColor: rgba(c.color, 0.95), strokeWidthPoints: 1 } };
  });
  map.layers.register('hq', { identity: 'hq:' + hq.length, points: hq });
  map.layers.set([
    { id: 'cables', source: 'cables', polylineStyle: { widthPoints: 1.1 } },
    { id: 'progArcs', source: 'progArcs', polylineStyle: { widthPoints: 1 } },
    { id: 'arcs', source: 'arcs', polylineStyle: { widthPoints: 1.4 } },
    { id: 'exchanges', source: 'exchanges' },
    { id: 'hq', source: 'hq' },
    { id: 'programs', source: 'programs' },
    { id: 'hosts', source: 'hosts' },
    { id: 'home', source: 'home' },
  ]);
}

// the session: places of servers (by round trip), of programs' connections, and you
let places = [];
let progPlaces = [];
function drawSession() {
  const home = snap.home;
  // servers by city; those that answered faster than light allows from their listed city are
  // nearby copies (edge or anycast addresses), drawn at your place, as on the city's map
  const byKey = new Map();
  for (const h of snap.hosts) {
    const at = h.edge && home ? home : h;
    const key = h.edge && home ? 'edge' : `${h.lat.toFixed(2)},${h.lon.toFixed(2)}`;
    let p = byKey.get(key);
    if (!p) byKey.set(key, (p = { key, lat: at.lat, lon: at.lon, city: h.edge && home ? 'NEARBY EDGES' : h.city, region: h.edge ? '' : h.region, cc: h.edge ? '' : h.cc, edge: !!(h.edge && home), km: h.edge ? null : h.km, hosts: [] }));
    p.hosts.push(h);
  }
  places = [...byKey.values()];
  for (const p of places) {
    p.ms = median(p.hosts.map((h) => h.rtt).filter((v) => v != null));
    p.color = latHex(p.ms ?? 150);
  }
  const progKey = new Map();
  for (const c of snap.conns) {
    const key = `${c.lat.toFixed(2)},${c.lon.toFixed(2)}`;
    let p = progKey.get(key);
    if (!p) progKey.set(key, (p = { key, lat: c.lat, lon: c.lon, city: c.city, region: c.region, cc: c.cc, km: c.km, conns: [], procs: new Map() }));
    p.conns.push(c);
    for (const [pr, n] of c.procs) p.procs.set(pr, (p.procs.get(pr) || 0) + n);
  }
  progPlaces = [...progKey.values()];

  shapes.hosts = {};
  const hostPts = places.map((p, i) => {
    shapes.hosts[i + 1] = p;
    return { id: i + 1, coordinate: geo(p.lat, p.lon), style: { color: rgba(p.color, 0.9), radiusPoints: Math.min(11, 3.5 + 1.4 * Math.sqrt(p.hosts.length)), strokeColor: [1, 1, 1, 0.85], strokeWidthPoints: 1 } };
  });
  shapes.programs = {};
  const progPts = progPlaces.map((p, i) => {
    shapes.programs[i + 1] = p;
    return { id: i + 1, coordinate: geo(p.lat, p.lon), style: { color: rgba(snap.connColor, 0.18), radiusPoints: Math.min(16, 7 + 1.6 * Math.sqrt(p.conns.length)), strokeColor: rgba(snap.connColor, 0.95), strokeWidthPoints: 1.6 } };
  });
  const arcs = [];
  const progArcs = [];
  shapes.arcs = {};
  shapes.progArcs = {};
  if (home) {
    let id = 1;
    for (const p of places) if (!p.edge) for (const l of arc(home, p)) (shapes.arcs[id] = p), arcs.push({ id: id++, coordinates: l, style: { color: dim(p.color, 0.35) } }); // the ground track under the lifted arc
    id = 1;
    for (const p of progPlaces) for (const l of arc(home, p)) (shapes.progArcs[id] = p), progArcs.push({ id: id++, coordinates: l, style: { color: dim(snap.connColor, 0.3) } });
  }
  const homePts = home ? [{ id: 1, coordinate: geo(home.lat, home.lon), style: { color: [1, 1, 1, 1], radiusPoints: 5, strokeColor: [0.33, 1, 1, 1], strokeWidthPoints: 2.5 } }] : [];
  shapes.home = { 1: home };
  const reg = (name, s) => map.layers.register(name, { identity: name + ':' + hash(JSON.stringify(s)), ...s });
  reg('hosts', { points: hostPts });
  reg('programs', { points: progPts });
  reg('arcs', { polylines: arcs });
  reg('progArcs', { polylines: progArcs });
  reg('home', { points: homePts });
  drawNames();
  fx?.setSession(fxSession());
  drawCompanies();
  // the first time you're known, the globe turns to face you
  if (home && !centered) {
    centered = true;
    // looking at a point a little north of you: seen from the south, your region then faces the
    // camera instead of being squeezed toward the planet's edge
    map.camera.jump(ImmersiveMapCameraPosition.make(Math.min(70, home.lat + 8), home.lon, 1.6, 0, TILT));
  }
  const n = snap.hosts.length;
  const sub = $('sub');
  sub.replaceChildren(
    mk('div', null, `${n} server${n === 1 ? '' : 's'} in ${places.length} place${places.length === 1 ? '' : 's'} · ${snap.conns.length} live connection${snap.conns.length === 1 ? '' : 's'} · ${infra.cables.length} cable${infra.cables.length === 1 ? '' : 's'} · ${infra.exchanges.length} exchange${infra.exchanges.length === 1 ? '' : 's'} · ${infra.companies.filter((c) => c.hq).length} head offices`),
    ...(sats ? [mk('div', null, `${num(sats.sats.length)} communication satellites (${sats.groups.map((g) => `${g.name} ${num(g.count)}`).join(' · ')}), orbits as of ${sats.snapshot}`)] : []),
    mk('div', null, streetMaps ? 'STREET MAPS ON · map tiles from tiles.immersivemap.dev' : 'BUILT-IN WORLD MAP · nothing downloaded (for streets, turn on GLOBE STREET MAPS under TOOLS → SWITCHES in the city)')
  );
}

// names beside the lights (the map fades them out behind the planet's edge)
// the head offices' beams: lit for the companies your traffic has reached (redrawn only when that
// changes, so their light keeps running smoothly)
function drawCompanies(force) {
  if (!fx) return;
  const corps = snap?.corps || {};
  const key = Object.entries(corps).map(([id, a]) => `${id}:${Math.round(a.heat * 4)}`).sort().join(',');
  if (key === litKey && !force) return;
  litKey = key;
  fx.setCompanies(infra.companies, corps);
}
// the logos of the companies that own a place's hosts (up to three, the busiest first)
function ownerBadges(list) {
  const n = new Map();
  for (const h of list) if (h.corp) n.set(h.corp, (n.get(h.corp) || 0) + 1);
  return [...n.keys()].sort((a, b) => n.get(b) - n.get(a)).map((id) => corpById.get(id)?.badge).filter(Boolean).slice(0, 3);
}
const corpName = (id) => (id && corpById.get(id)?.name) || null;
function drawNames() {
  const items = [];
  const edges = places.find((p) => p.edge);
  if (show.servers) for (const p of places) if (!p.edge) items.push({ key: 'h:' + p.key, lat: p.lat, lon: p.lon, cls: '', c: p.color, text: p.edge ? 'NEARBY EDGES' : `${p.city}, ${p.cc}`, small: `${p.hosts.length} · ${p.ms != null ? Math.round(p.ms) + ' ms' : '—'}`, badges: ownerBadges(p.hosts) });
  // programs' places: only the six busiest are named (a click on any light gives its details)
  const busiest = new Set([...progPlaces].sort((a, b) => b.conns.length - a.conns.length).slice(0, 6));
  if (show.programs) for (const p of progPlaces) if (busiest.has(p) && (!show.servers || !places.some((q) => q.key === p.key))) items.push({ key: 'p:' + p.key, lat: p.lat, lon: p.lon, cls: '', c: snap.connColor, text: `${p.city}, ${p.cc}`, small: `${p.conns.length} live` });
  // nearby edges stand at your place: they share your name tag
  // the head offices of the companies your traffic has reached, with their logos
  if (show.hq) {
    for (const [id, a] of Object.entries(snap.corps || {})) {
      const c = corpById.get(id);
      if (c?.hq && (a.requests || a.conns)) items.push({ key: 'c:' + id, lat: c.lat, lon: c.lon, cls: 'corp', c: c.color, text: c.name, small: a.requests ? `${num(a.requests)} request${a.requests === 1 ? '' : 's'}` : `${a.conns} live`, badge: c.badge });
    }
  }
  if (snap.home) items.push({ key: 'home', lat: snap.home.lat, lon: snap.home.lon, cls: 'home', c: edges && show.servers ? edges.color : '#ffffff', text: 'YOU', small: edges && show.servers ? `+ ${edges.hosts.length} nearby edge${edges.hosts.length === 1 ? '' : 's'} · ${edges.ms != null ? Math.round(edges.ms) + ' ms' : '—'}` : '' });
  // the tags are click-through (globe.css .names), so a click on a light reaches the map
  map.annotations.overlayElement?.classList.add('names');
  map.annotations.set(show.names ? items : [], {
    id: (it) => it.key,
    anchor: { x: 0, y: 0.5 }, // the tag's left middle on the light; the tag itself starts beside it
    coordinate: (it) => geo(it.lat, it.lon),
    equals: (a, b) => a.text === b.text && a.small === b.small && a.c === b.c && a.badge === b.badge && String(a.badges) === String(b.badges),
    render: (it) => {
      const e = mk('div', 'tag ' + it.cls, it.text);
      e.style.setProperty('--c', it.c);
      if (it.badge) e.prepend(img('badge', it.badge));
      if (it.small) e.append(mk('small', null, it.small));
      for (const b of it.badges || []) e.append(img('own', b));
      return e;
    },
  });
}

// ------------------------------------------------------------------ layer switches (top right)
function renderLayerButtons() {
  $('layers').replaceChildren(
    ...LAYERS.map((l) => {
      const b = mk('button', show[l.id] ? 'on' : '');
      b.type = 'button';
      b.style.setProperty('--c', l.color);
      b.append(mk('i'), mk('span', null, l.name));
      b.addEventListener('click', () => {
        show[l.id] = !show[l.id];
        localStorage.setItem(SHOW_KEY, JSON.stringify(show));
        b.classList.toggle('on', show[l.id]);
        applyShow();
      });
      return b;
    }),
    timeButton()
  );
}
// how fast the satellites' time runs: the clock, or a minute or ten a second
function timeButton() {
  const b = mk('button', 'time on');
  b.type = 'button';
  b.title = "how fast the satellites' time runs";
  const label = () => b.replaceChildren(mk('span', null, speed ? `ORBITS ×${SPEEDS[speed]}` : 'ORBITS REAL TIME'));
  label();
  b.hidden = !show.satellites;
  b.addEventListener('click', () => {
    speed = (speed + 1) % SPEEDS.length;
    if (fx) fx.timeScale = SPEEDS[speed];
    label();
  });
  return b;
}
function applyShow() {
  if (!map) return;
  for (const l of LAYERS) for (const id of l.layers) map.layers.setVisible(id, show[l.id]);
  fx?.setShow(show);
  const tb = document.querySelector('#layers .time');
  if (tb) tb.hidden = !show.satellites;
  if (snap) drawNames();
  map.requestFrame();
}

// ------------------------------------------------------------------ details (click a light)
function openPanel(layer, id) {
  const panel = $('panel');
  const rows = [];
  let kind;
  let logo = null;
  let title;
  let facts;
  let color;
  const row = (text, em, emColor, host) => {
    const r = mk('div', 'row');
    r.append(mk('span', null, text));
    if (em) {
      const e = mk('em', null, em);
      if (emColor) e.style.setProperty('--rc', emColor);
      r.append(e);
    }
    if (host) {
      const b = mk('button', null, 'CITY');
      b.type = 'button';
      b.title = 'fly to its building in the city';
      b.addEventListener('click', () => post({ type: 'show', host }));
      r.append(b);
    }
    return r;
  };
  const where = (p) => [p.city, p.region, p.cc].filter(Boolean).join(', ');
  const km = (v) => (v != null ? `${num(v)} km from you` : null);
  if (layer === 'hosts' || layer === 'arcs') {
    const p = shapes[layer]?.[id];
    if (!p) return;
    kind = 'SERVERS · SPEED AND DISTANCE';
    title = p.edge ? 'NEARBY EDGES' : where(p);
    color = p.color;
    facts = [
      `${p.hosts.length} host${p.hosts.length === 1 ? '' : 's'}`,
      p.ms != null ? `median round trip ${Math.round(p.ms)} ms` : 'not timed yet',
      p.edge ? 'answered faster than light could reach their listed cities: nearby copies (edge or anycast addresses)' : km(p.km),
    ];
    const list = [...p.hosts].sort((a, b) => (a.rtt ?? 1e9) - (b.rtt ?? 1e9));
    for (const h of list.slice(0, 40)) rows.push(row(corpName(h.corp) ? `${h.host} · ${corpName(h.corp)}` : h.host, h.rtt != null ? `${Math.round(h.rtt)} ms` : '—', latHex(h.rtt ?? 150), h.host));
    if (list.length > 40) rows.push(mk('div', 'more', `… and ${list.length - 40} more`));
  } else if (layer === 'programs' || layer === 'progArcs') {
    const p = shapes[layer]?.[id];
    if (!p) return;
    kind = 'LIVE CONNECTIONS · PROGRAMS ON THIS PC';
    title = where(p);
    color = snap.connColor;
    facts = [`${p.conns.length} connection${p.conns.length === 1 ? '' : 's'}`, km(p.km), `by ${[...p.procs].sort((a, b) => b[1] - a[1]).map(([pr, n]) => (n > 1 ? `${pr} ×${n}` : pr)).join(', ')}`, 'place as listed (not timed: Windows times only its own browser)'];
    for (const c of p.conns.slice(0, 40)) rows.push(row(`${c.name}${c.name !== c.ip ? ` (${c.ip})` : ''}:${c.port}${corpName(c.corp) ? ` · ${corpName(c.corp)}` : ''}`, c.procs.map(([pr]) => pr).join(', '), null, c.name));
    if (p.conns.length > 40) rows.push(mk('div', 'more', `… and ${p.conns.length - 40} more`));
  } else if (layer === 'hq') {
    const c = corpById.get(shapes.hq?.[id]);
    if (!c) return;
    const a = snap?.corps?.[c.id];
    kind = 'HEAD OFFICE';
    title = c.name;
    color = c.color;
    logo = c.badge;
    // where its servers answered you: the session's places with its hosts or connections
    const at = places.filter((p) => p.hosts.some((h) => h.corp === c.id));
    const progAt = progPlaces.filter((p) => p.conns.some((x) => x.corp === c.id));
    facts = [
      `${[c.place, c.country].filter(Boolean).join(', ')}${c.exact ? '' : ' (the city: no address given)'}`,
      `${c.worth} · ${c.kind}`,
      a && (a.requests || a.conns) ? `your session: ${num(a.requests)} request${a.requests === 1 ? '' : 's'} to ${a.hosts} host${a.hosts === 1 ? '' : 's'}${a.conns ? `, ${a.conns} live connection${a.conns === 1 ? '' : 's'}` : ''}` : "your session hasn't reached it yet",
      at.length || progAt.length ? 'a head office is where a company is run from, not where your data goes: its servers that answered you are below' : 'a head office is where a company is run from, not where your data goes',
      `head office from Wikidata (${c.item})`,
    ];
    for (const p of at) {
      const hs = p.hosts.filter((h) => h.corp === c.id);
      const ms = median(hs.map((h) => h.rtt).filter((v) => v != null));
      rows.push(row(`${p.edge ? 'NEARBY EDGE' : where(p)} · ${hs.length} host${hs.length === 1 ? '' : 's'}`, ms != null ? `${Math.round(ms)} ms` : '—', latHex(ms ?? 150), hs[0].host));
    }
    for (const p of progAt) {
      const cs = p.conns.filter((x) => x.corp === c.id);
      rows.push(row(`${where(p)} · ${cs.length} live connection${cs.length === 1 ? '' : 's'}`, [...new Set(cs.flatMap((x) => x.procs.map(([pr]) => pr)))].join(', '), snap.connColor, cs[0].name));
    }
  } else if (layer === 'exchanges') {
    const x = infra.exchanges[shapes.exchanges?.[id]];
    if (!x) return;
    kind = 'INTERNET EXCHANGE';
    title = x.name;
    color = infra.ixColor;
    facts = [`${x.city}, ${x.country}`, `${num(x.members)} member networks`, x.towers.length ? `among them the city's ${x.towers.join(', ')}` : null];
  } else if (layer === 'cables') {
    const c = infra.cables[shapes.cables?.[id]];
    if (!c) return;
    kind = c.planned ? 'UNDERSEA CABLE · PLANNED' : 'UNDERSEA CABLE';
    title = c.name;
    color = c.color;
    facts = [[c.len, c.rfs ? `${c.planned ? 'planned for ' : 'in service since '}${c.rfs}` : null].filter(Boolean).join(' · '), c.owners ? `${c.owners} owner${c.owners === 1 ? '' : 's'}${c.owner ? `, among them ${c.owner}` : ''}` : null, c.ownerList ? c.ownerList.slice(0, 300) : null];
  } else if (layer === 'satellite') {
    const s = lastSat;
    if (!s) return;
    const days = Math.max(0, (Date.now() - s.epoch) / 86400000);
    kind = `SATELLITE · ${s.group}`;
    title = s.name;
    color = s.color;
    facts = [
      s.operator !== 'various' ? `operated by ${s.operator}` : null,
      `${num(s.altKm)} km up · once round in ${s.periodMin >= 1000 ? (s.periodMin / 60).toFixed(1) + ' h' : Math.round(s.periodMin) + ' min'} · orbit tilted ${s.inclination.toFixed(1)}°`,
      `over ${Math.abs(s.lat).toFixed(1)}°${s.lat >= 0 ? 'N' : 'S'}, ${Math.abs(s.lon).toFixed(1)}°${s.lon >= 0 ? 'E' : 'W'}${speed ? ` at ×${SPEEDS[speed]} time` : ' now'}, as moved from its orbit`,
      `NORAD ${s.norad} · ${s.intl}`,
      s.group === 'STARLINK' && show.lasers ? "its laser links are drawn the way Starlink's are built (two along its own orbit, two to the orbits beside it): SpaceX doesn't publish which satellites are really linked" : null,
      `orbit as measured ${new Date(s.epoch).toISOString().slice(0, 10)} (${days < 1 ? 'today' : Math.round(days) === 1 ? 'a day ago' : Math.round(days) + ' days ago'}), from a snapshot that ships with the app: a low satellite drifts further from its real place each day`,
    ];
  } else if (layer === 'home') {
    const h = snap?.home;
    if (!h) return;
    kind = 'YOU';
    title = where(h);
    color = '#55ffff';
    facts = ["where the city table (DB-IP) lists your provider's first public router: a nearby city, not your address"];
    const edges = places.find((p) => p.edge);
    if (edges) {
      facts.push(`${edges.hosts.length} nearby edge${edges.hosts.length === 1 ? '' : 's'}: servers that answered faster than light could reach their listed cities, so copies near you (edge or anycast addresses)`);
      for (const e of [...edges.hosts].sort((a, b) => (a.rtt ?? 1e9) - (b.rtt ?? 1e9)).slice(0, 40)) rows.push(row(e.host, e.rtt != null ? `${Math.round(e.rtt)} ms` : '—', latHex(e.rtt ?? 150), e.host));
    }
  } else return;
  panel.style.setProperty('--pc', color);
  const f = mk('div', 'facts');
  for (const line of facts.filter(Boolean)) f.append(mk('div', null, line));
  const x = mk('button', 'x', '×');
  x.type = 'button';
  x.title = 'close';
  x.addEventListener('click', () => (panel.hidden = true));
  panel.replaceChildren(x, mk('div', 'kind', kind), ...(logo ? [img('logo', logo)] : []), mk('h3', null, title), f, ...rows);
  panel.hidden = false;
  fx?.selectSatellite(layer === 'satellite' ? lastSat?.index : null); // trace its orbit while its details are up
}
// details closed (the ×, the bare map, back to the city): no orbit traced
new MutationObserver(() => $('panel').hidden && fx?.selectSatellite(null)).observe($('panel'), { attributes: true, attributeFilter: ['hidden'] });

// for tests: how much is on the planet
window.__globe = {
  get state() {
    return { taps, pointerTarget: window.__pd, up: !!map, streetMaps, places: places.length, hosts: snap?.hosts.length ?? 0, progPlaces: progPlaces.length, cables: infra?.cables.length ?? 0, exchanges: infra?.exchanges.length ?? 0, home: !!snap?.home, view: map && { zoom: +map.view.zoom.toFixed(2) }, fx: fx ? fx.frames : null, fxInfo: fx?.info(), satellites: fx ? fx.satellites : 0, lasers: fx ? fx.lasers : 0, traced: fx ? fx.traced : null, hq: infra && { companies: infra.companies.length, offices: infra.companies.filter((c) => c.hq).length, logos: infra.companies.filter((c) => c.badge).length, reached: Object.keys(snap?.corps || {}).length, ownedHosts: (snap?.hosts || []).filter((h) => h.corp).length } };
  },
  fly: (lat, lon, zoom, bearing = 0, pitch = 0) => map.camera.fly(ImmersiveMapCameraPosition.make(lat, lon, zoom, bearing, pitch), CameraFlightOptions.make(1.2)),
  tap: (layer, id) => openPanel(layer, id),
  // centre the camera on a server place, without saying where it is
  focusPlace: (i, zoom = 5) => {
    const p = places.filter((q) => !q.edge)[i];
    if (!p) return false;
    map.camera.jump(ImmersiveMapCameraPosition.make(p.lat, p.lon, zoom));
    return true;
  },
  pickSat: (x, y) => fx?.pickSatellite(x, y) || null,
  panel: () => ($('panel').hidden ? null : { kind: $('panel').querySelector('.kind')?.textContent, rows: $('panel').querySelectorAll('.row').length }),
};
