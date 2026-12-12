import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { buildDistrict, UP, imageAspect, setImageAspect, forgetImageAspects } from './district.js';
import { fragmentPanel } from './text.js';
import { Net, HOME, fmtBytes, fmtRate } from './net.js';
import { createGizmo } from './gizmo.js';
import { createGlobe } from './globe.js';

const $ = (id) => document.getElementById(id);
const MAX_DISTRICTS = 6;

// ------------------------------------------------------------------ scene
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
canvas.addEventListener('webglcontextlost', () => console.log('WEBGL CONTEXT LOST'));
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.autoClear = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x01030a);
scene.fog = new THREE.FogExp2(0x01030a, 0.0006);
const fragScene = new THREE.Scene(); // reading panels, drawn after post-fx so they stay crisp

const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 1, 40000);
camera.rotation.order = 'YXZ';
// start above the home block, looking toward downtown
camera.position.set(HOME.x, 1700, HOME.z + 2600);
camera.lookAt(0, 500, 0);

// endless floor grid that follows the camera
const grid = new THREE.GridHelper(8000, 160, 0x06364a, 0x041a28);
grid.material.transparent = true;
grid.material.opacity = 0.55;
scene.add(grid);

// distant star dust
{
  const n = 3500;
  const p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(2500 + Math.random() * 2500);
    v.y = Math.abs(v.y) * 0.8 + 40;
    p.set([v.x, v.y, v.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  var dust = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x6fa8ff, size: 1.6, sizeAttenuation: false, fog: false }));
  scene.add(dust);
}

// ------------------------------------------------------------------ post-fx
const composer = new EffectComposer(renderer);
composer.setPixelRatio(renderer.getPixelRatio());
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.7, 0.4, 0.28);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const cyber = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, glitch: { value: 0 }, amount: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; uniform float glitch; uniform float amount; varying vec2 vUv;
    float rnd(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      // amount (the GLITCH slider, 0..1) scales the tearing, colour fringes, scanlines and grain
      vec2 uv = vUv;
      float g = glitch * amount;
      float row = floor(uv.y * 48.0);
      float band = step(0.9 - g * 0.5, rnd(vec2(row, floor(time * 24.0))));
      uv.x += (rnd(vec2(row, time)) - 0.5) * 0.09 * g * band;
      vec2 d = uv - 0.5;
      float ca = (0.0016 + 0.014 * glitch) * amount;
      vec3 col = vec3(texture2D(tDiffuse, uv + d * ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d * ca).b);
      col *= 0.93 + 0.07 * amount * sin(gl_FragCoord.y * 1.7);
      col *= 1.0 - dot(d, d) * 0.85;
      col += (rnd(uv * (time + 1.0)) - 0.5) * (0.025 + glitch * 0.12) * amount;
      gl_FragColor = vec4(col, 1.0);
    }`,
});
composer.addPass(cyber);

// Field of view is set as a horizontal angle. On a 16:9 screen the default (100°) is the
// original 68° vertical view; on wider screens the vertical angle shrinks so the edges
// aren't stretched (an ultrawide at 68° vertical would see ~116° across).
const FOV_KEY = 'cyberdeck.hfov';
const FOV_DEFAULT = 100;
let hfov = Math.min(130, Math.max(40, +localStorage.getItem(FOV_KEY) || FOV_DEFAULT));
const deg = Math.PI / 180;
const vfovFor = (h, aspect) => (2 * Math.atan(Math.tan((h * deg) / 2) / aspect)) / deg;
function applyFov() {
  camera.aspect = innerWidth / innerHeight;
  // never taller than the same setting would be on 16:9, so narrow windows look as before
  camera.fov = Math.min(vfovFor(hfov, camera.aspect), vfovFor(hfov, 16 / 9));
  camera.updateProjectionMatrix();
}
function setFov(h) {
  hfov = Math.min(130, Math.max(40, h));
  if (hfov === FOV_DEFAULT) localStorage.removeItem(FOV_KEY);
  else localStorage.setItem(FOV_KEY, String(hfov));
  applyFov();
  const across = Math.round(2 * Math.atan(Math.tan((camera.fov * deg) / 2) * camera.aspect) / deg);
  hud.status(`FIELD OF VIEW ${across}° across · - narrower · = wider · 0 default`);
}
applyFov();

// GLITCH slider (TOOLS on the gizmo): 0-100% of the screen effects, remembered like the field of view
const GLITCH_KEY = 'cyberdeck.glitch';
let glitchAmount = Math.min(100, Math.max(0, +(localStorage.getItem(GLITCH_KEY) ?? 100)));
function setGlitchAmount(v) {
  glitchAmount = Math.min(100, Math.max(0, Math.round(v)));
  if (glitchAmount === 100) localStorage.removeItem(GLITCH_KEY);
  else localStorage.setItem(GLITCH_KEY, String(glitchAmount));
  cyber.uniforms.amount.value = glitchAmount / 100;
}
cyber.uniforms.amount.value = glitchAmount / 100;

addEventListener('resize', () => {
  applyFov();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

// ------------------------------------------------------------------ state
const districts = []; // in creation order
const visits = []; // history stack for "back"
let current = null;
let busy = false;
let prefetch = null;
let autopilot = null;
let glitch = 0;
let glitchTarget = 0;
const fragments = [];
const anims = [];

// The wider net: home cluster, megastructures, live traffic.
const net = new Net(scene, {
  loadLogo: (id) => window.deck.logo(id),
  resolveDistrict: (host) => {
    const h = host.replace(/^www\d?\./, '');
    if (current && current.data.host === h) return current;
    return districts.find((d) => d.data.host === h) || null;
  },
});
net.cam = camera.position; // floating screens turn to face the viewer
window.deck.onRequests((list) => net.onRequests(list));
window.deck.onConnections((list) => net.onConnections(list));
window.deck.onThroughput((t) => net.onThroughput(t));
// T shows or hides the street traffic (public interconnects); remembered between runs
const STREETS_KEY = 'cyberdeck.streets';
net.setStreetTraffic(localStorage.getItem(STREETS_KEY) !== 'off');
function toggleStreets() {
  const on = !net.streetsOn;
  net.setStreetTraffic(on);
  localStorage.setItem(STREETS_KEY, on ? 'on' : 'off');
  hud.status(`STREET TRAFFIC ${on ? 'ON' : 'OFF'} · public interconnects between towers · T toggles`);
}
// U turns the background music on or off; remembered between runs. It starts on JACK IN, loops,
// fades in and out, and rests while the window is minimized. The track ships with the app.
const MUSIC_KEY = 'cyberdeck.music';
const MUSIC_VOLUME = 0.35;
const music = new Audio('assets/music/drifting-analog-pads.mp3');
music.loop = true;
music.volume = 0;
let musicOn = localStorage.getItem(MUSIC_KEY) !== 'off';
let musicLive = false; // after JACK IN
let musicFade = 0;
// a timer, not animation frames: those stop while the window is minimized
function fadeMusic(to) {
  clearInterval(musicFade);
  if (to > 0 && music.paused) music.play().catch((e) => console.log('[music]', e?.message));
  const from = music.volume;
  const t0 = performance.now();
  const ms = to > 0 ? 2500 : 900;
  musicFade = setInterval(() => {
    const k = Math.min(1, Math.max(0, (performance.now() - t0) / ms));
    music.volume = Math.min(1, Math.max(0, from + (to - from) * k));
    if (k < 1) return;
    clearInterval(musicFade);
    if (to === 0) music.pause();
  }, 40);
}
function syncMusic() {
  if (document.hidden) {
    // minimized: rest at once (a fade would only run once the window is back)
    clearInterval(musicFade);
    music.pause();
    music.volume = 0;
    return;
  }
  fadeMusic(musicOn && musicLive ? MUSIC_VOLUME : 0);
}
document.addEventListener('visibilitychange', syncMusic);
function toggleMusic() {
  musicOn = !musicOn;
  localStorage.setItem(MUSIC_KEY, musicOn ? 'on' : 'off');
  syncMusic();
  hud.status(`MUSIC ${musicOn ? 'ON' : 'OFF'} · U toggles`);
}
// B turns the live routing feed (RIPE RIS Live BGP updates) on or off; remembered between runs
const ROUTES_KEY = 'cyberdeck.routes';
let routesOn = localStorage.getItem(ROUTES_KEY) !== 'off'; // connected on JACK IN (startSystems)
window.deck.onRoutes((r) => {
  for (const a of net.onRoutes(r)) {
    hud.status(`ROUTE ALERT · ${a.name}: ${a.prefixes} prefixes withdrawn by 3+ peers in a minute (usual ~${a.base})`, 'error');
    hud.alerts();
  }
});
function toggleRoutes() {
  routesOn = !routesOn;
  window.deck.routes(routesOn);
  localStorage.setItem(ROUTES_KEY, routesOn ? 'on' : 'off');
  hud.status(routesOn ? 'LIVE ROUTING ON · BGP updates from RIPE RIS Live (~25 KB/s) · B toggles' : 'LIVE ROUTING OFF · feed disconnected · B toggles');
}
// Who knows you: the cookie jars on this PC (scanned at launch); K scans them again
window.deck.onCookies((r) => {
  net.onCookies(r);
  hud.who();
});
window.deck.onLookups((r) => {
  net.onLookups(r);
  hud.lookups();
});
// a program's colour, the same as its threads
const procColorHex = (p) => net.procColorHex(p);
// O shows or hides the live request log wall; hidden until you ask for it, then remembered
const LOG_KEY = 'cyberdeck.reqlog';
net.setLog(localStorage.getItem(LOG_KEY) === 'on');
function toggleLog() {
  const on = !net.logOn;
  net.setLog(on);
  localStorage.setItem(LOG_KEY, on ? 'on' : 'off');
  hud.status(`REQUEST LOG ${on ? 'ON' : 'OFF'} · every request the browser makes, on the wall beside home · O toggles`);
}
// P shows or hides the program lookup threads; remembered
const LOOK_KEY = 'cyberdeck.lookups';
net.setLookups(localStorage.getItem(LOOK_KEY) !== 'off');
function toggleLookups() {
  const on = !net.lookOn;
  net.setLookups(on);
  localStorage.setItem(LOOK_KEY, on ? 'on' : 'off');
  hud.status(`PROGRAM LOOKUPS ${on ? 'ON' : 'OFF'} · threads from this PC to what each program looked up · P toggles`);
}
async function rescanCookies() {
  hud.status('SCANNING COOKIE JARS…', 'busy');
  const list = await window.deck.scanCookies();
  hud.status('COOKIE JARS · ' + list.map((s) => `${s.key}: ${s.status}${s.cookies ? ` (${s.cookies})` : ''}`).join(' · '));
}
// I shows or hides the physical infrastructure (undersea cables, internet exchanges); remembered
const INFRA_KEY = 'cyberdeck.infra';
net.setInfra(localStorage.getItem(INFRA_KEY) !== 'off');
function toggleInfra() {
  const on = !net.infraOn;
  net.setInfra(on);
  localStorage.setItem(INFRA_KEY, on ? 'on' : 'off');
  hud.status(`INFRASTRUCTURE ${on ? 'ON' : 'OFF'} · undersea cables under the floor, internet exchanges overhead · I toggles`);
}
// N turns the new-certificate feed (Certificate Transparency) on or off; remembered between runs
// G shows or hides speed and distance (server pins on the world map, lines down, dimming); remembered
const GEO_KEY = 'cyberdeck.geo';
net.setGeo(localStorage.getItem(GEO_KEY) !== 'off');
function toggleGeo() {
  const on = !net.geoOn;
  net.setGeo(on);
  localStorage.setItem(GEO_KEY, on ? 'on' : 'off');
  hud.status(`SPEED AND DISTANCE ${on ? 'ON' : 'OFF'} · each server pinned to its city on the map below, coloured by round trip · G toggles`);
}
// L shows or hides the security walls and cracks; remembered
const SEC_KEY = 'cyberdeck.security';
net.setSecurity(localStorage.getItem(SEC_KEY) !== 'off');
function toggleSecurity() {
  const on = !net.secOn;
  net.setSecurity(on);
  localStorage.setItem(SEC_KEY, on ? 'on' : 'off');
  hud.status(`SECURITY ${on ? 'ON' : 'OFF'} · walls show how each connection was encrypted, cracks show unencrypted, blocked and failed requests · L toggles`);
}
const CERTS_KEY = 'cyberdeck.certs';
let certsOn = localStorage.getItem(CERTS_KEY) !== 'off'; // connected on JACK IN (startSystems)
window.deck.onCerts((r) => net.onCerts(r));
function toggleCerts() {
  certsOn = !certsOn;
  window.deck.certs(certsOn);
  localStorage.setItem(CERTS_KEY, certsOn ? 'on' : 'off');
  hud.status(certsOn ? "NEW CERTIFICATES ON · a sample of Let's Encrypt's Certificate Transparency log (~12 KB/s) · N toggles" : 'NEW CERTIFICATES OFF · log reads stopped · N toggles');
}

// ------------------------------------------------------------------ switches
// What CYBERDECK may read on this PC and send out. They're shown on the boot screen at every
// launch and nothing starts until JACK IN; TOOLS on the gizmo brings them back. The two live feeds
// keep their own keys (B, N); the rest are remembered here. Main checks them too (deck:switches).
const SWITCH_KEY = 'cyberdeck.switches';
const SWITCHES = [
  { id: 'pc', name: 'CONNECTIONS ON THIS PC', where: 'THIS PC', what: "Every program's live internet connections and the programs' names, this PC's network settings and its total bytes in and out (netstat, tasklist, Get-NetIPConfiguration)." },
  { id: 'lookups', name: 'PROGRAM LOOKUPS', where: 'THIS PC', what: "The domain names every program on this PC looks up (other accounts' too), from Windows' DNS Client log, starting with about 1,500 already in it; tasklist names the programs. Windows keeps that log off until you turn it on with an admin command (see the README)." },
  { id: 'cookies', name: 'COOKIE JARS', where: 'THIS PC', what: 'Which companies hold cookies on you in Chrome, Edge, Brave and Firefox: each cookie\'s domain, name and dates, never its value.' },
  { id: 'rdns', name: 'ADDRESS NAMES', where: 'GOES OUT', what: 'Asks your DNS server for the name of every address your programs connect to, and of your router, your DNS servers and each router on a traced route. Your DNS server sees that list.' },
  { id: 'globetiles', name: 'GLOBE STREET MAPS', where: 'GOES OUT', off: true, what: "Street-level map tiles for the globe view (M), from the map library's own tile server (tiles.immersivemap.dev, through Cloudflare), which sees which parts of the world you look at. Off, the globe shows only the world map that ships with the app." },
  { id: 'traces', name: 'ROUTE TRACES', where: 'GOES OUT', what: 'A tracert to 1.1.1.1 and to each site you visit. Every router on the way sees the packets.' },
  { id: 'routes', name: 'LIVE ROUTING FEED', where: 'GOES OUT', key: 'B', what: "The internet's routing changes as they happen, from RIPE NCC's RIS Live (about 25 KB/s)." },
  { id: 'certs', name: 'NEW CERTIFICATES FEED', where: 'GOES OUT', key: 'N', what: "New TLS certificates from Let's Encrypt's public Certificate Transparency log, found through Google's list of logs (about 12 KB/s)." },
];
const sw = (() => {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SWITCH_KEY)) || {};
  } catch {}
  const o = {};
  for (const { id, off } of SWITCHES) if (id !== 'routes' && id !== 'certs') o[id] = off ? saved[id] === true : saved[id] !== false; // `off`: off until switched on
  return o;
})();
const swOn = (id) => (id === 'routes' ? routesOn : id === 'certs' ? certsOn : sw[id]);
let systemsStarted = false;
function flipSwitch(id) {
  if (id === 'routes') return systemsStarted ? toggleRoutes() : ((routesOn = !routesOn), localStorage.setItem(ROUTES_KEY, routesOn ? 'on' : 'off'));
  if (id === 'certs') return systemsStarted ? toggleCerts() : ((certsOn = !certsOn), localStorage.setItem(CERTS_KEY, certsOn ? 'on' : 'off'));
  sw[id] = !sw[id];
  localStorage.setItem(SWITCH_KEY, JSON.stringify(sw));
  if (systemsStarted) applySwitches({ [id]: sw[id] });
}
// tell main, then fetch what a switch that just came on makes available
async function applySwitches(changed) {
  await window.deck.switches(sw);
  if ('pc' in changed || 'rdns' in changed) {
    if (!sw.pc) net.pc = null;
    window.deck.home().then((h) => net.setHome(h)); // router and DNS names come and go with ADDRESS NAMES
  }
  if ('traces' in changed) retrace();
  else if ('rdns' in changed) retrace(true); // names on or off: finished traces redrawn, no new tracert
  if ('cookies' in changed && sw.cookies) rescanCookies();
  if ('globetiles' in changed) globe.streetMapsChanged();
  hud.lookups();
  hud.who();
}
// ROUTE TRACES changed: off removes every route from the city (the ISP's and each site's); on draws
// them again (finished traces come back from main's cache). ADDRESS NAMES changed (`cachedOnly`):
// finished traces are redrawn with or without names, and no new tracert is started.
function retrace(cachedOnly = false) {
  if (!sw.traces) {
    net.setIspRoute([], true);
    for (const d of districts) net.removeRoute(d);
    return;
  }
  window.deck.route('1.1.1.1', cachedOnly).then((hops) => sw.traces && (hops.length || !cachedOnly) && net.setIspRoute(hops));
  for (const d of districts) traceDistrict(d, cachedOnly);
}
function traceDistrict(d, cachedOnly = false) {
  window.deck.route(d.data.host, cachedOnly).then((hops) => {
    if (sw.traces && !d.disposed && hops.length) net.addRoute(d, hops);
  });
}
// JACK IN: everything switched on starts now, not before
async function startSystems() {
  systemsStarted = true;
  await window.deck.switches(sw);
  window.deck.routes(routesOn);
  window.deck.certs(certsOn);
  window.deck.home().then((h) => net.setHome(h));
  if (sw.traces) window.deck.route('1.1.1.1').then((hops) => net.setIspRoute(hops));
  else net.setIspRoute([], true);
}
function renderSwitches() {
  const box = $('switches');
  box.replaceChildren(
    ...SWITCHES.map((d) => {
      const row = mk('button', 'sw-row');
      row.type = 'button';
      const on = swOn(d.id);
      row.classList.toggle('on', !!on);
      row.classList.toggle('out', d.where === 'GOES OUT');
      const top = mk('div', 'sw-top');
      top.append(mk('b', 'sw-state', on ? 'ON' : 'OFF'), mk('span', 'sw-name', d.name), mk('em', 'sw-where', d.where + (d.key ? ` · ${d.key}` : '')));
      row.append(top, mk('div', 'sw-what', d.what));
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        flipSwitch(d.id);
        renderSwitches();
        box.children[SWITCHES.indexOf(d)]?.focus();
      });
      return row;
    })
  );
}
const bootShown = () => !$('boot').hidden;
let bootDone = null; // what the boot screen's button does (jack in, or close it mid-session)
function showSwitches() {
  $('boot').classList.add('settings');
  $('boot-go').textContent = '[ DONE ]';
  renderSwitches();
  $('boot').hidden = false;
  if (locked()) document.exitPointerLock();
  bootDone = () => {
    $('boot').hidden = true;
    hud.status('SWITCHES SAVED · TOOLS on the gizmo brings them back');
  };
}
$('boot-go').addEventListener('click', () => bootDone && bootDone());

// Forget what's stored: press twice. Deletes the cookie-jar summaries, CYBERDECK's own browsing
// profile and the image shapes you set (kept per image address); the city on screen stays.
let forgetArmed = 0;
async function forgetStored() {
  if (Date.now() - forgetArmed > 4000) {
    forgetArmed = Date.now();
    return hud.status("FORGET STORED DATA? · cookie-jar summaries, CYBERDECK's browsing profile, image shapes · press again to confirm", 'error');
  }
  forgetArmed = 0;
  hud.status('FORGETTING…', 'busy');
  const shapes = forgetImageAspects();
  const r = await window.deck.forget();
  hud.status(`FORGOTTEN · ${r.summaries} cookie-jar summaries, CYBERDECK's cookies, cache and site storage, ${shapes} image shapes deleted · its browsing profile folder goes completely when it next starts · the city on screen stays until you close the app`);
  hud.who();
}

// ------------------------------------------------------------------ the gizmo
// A solid pyramid in the lower-left corner, the deck's toolkit. Four faces: FEEDS (the live data
// feeds on and off), LOG (the request log), SCAN (the readouts from the top-right corner, which
// can be hidden there) and TOOLS. Z / X or drag or the wheel turn it; Tab or a click on the
// face toward you opens that face's panel above it.
// the top-right readouts are on the gizmo's SCAN face, so the corner starts empty; its switch
// is there too (a new key: the old one only ever recorded my test turning it back on)
const STATBOX_KEY = 'cyberdeck.cornerReadouts';
$('statbox').hidden = localStorage.getItem(STATBOX_KEY) !== 'on';
function toggleStatbox() {
  const on = $('statbox').hidden;
  $('statbox').hidden = !on;
  localStorage.setItem(STATBOX_KEY, on ? 'on' : 'off');
  hud.status(`CORNER READOUTS ${on ? 'SHOWN' : 'HIDDEN'} · they stay on the gizmo's SCAN face`);
}
const GIZMO_FACES = [
  { id: 'feeds', label: 'FEEDS', glyph: 'feeds', color: '#ffb347', title: 'DATA FEEDS' },
  { id: 'log', label: 'LOG', glyph: 'log', color: '#55ffff', title: 'REQUEST LOG' },
  { id: 'scan', label: 'SCAN', glyph: 'scan', color: '#ff55dd', title: 'READOUTS' },
  { id: 'tools', label: 'TOOLS', glyph: 'tools', color: '#7dff9a', title: 'TOOLS' },
];
const mk = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
// one line of a panel: a name, its key, and ON / OFF for a switch (an action has no state)
function gRow(name, key, act, isOn = null) {
  const row = mk('button', 'g-row');
  row.type = 'button';
  const state = mk('b', 'g-state');
  row.append(mk('span', 'g-name', name), mk('kbd', null, key), state);
  const upd = () => {
    if (!isOn) return;
    const on = !!isOn();
    row.classList.toggle('on', on);
    state.textContent = on ? 'ON' : 'OFF';
  };
  row.addEventListener('click', () => (act(), upd()));
  upd();
  return { node: row, upd };
}
// a slider line of a panel: a name, the range and its value
function gSlider(name, get, set, fmt) {
  const row = mk('label', 'g-row g-slider');
  const input = mk('input');
  Object.assign(input, { type: 'range', min: 0, max: 100, step: 1 });
  const val = mk('b', 'g-state');
  row.append(mk('span', 'g-name', name), input, val);
  const upd = () => {
    if (document.activeElement !== input) input.value = get();
    val.textContent = fmt(get());
  };
  input.addEventListener('input', () => (set(+input.value), upd()));
  input.addEventListener('change', () => input.blur()); // keys go back to flying
  upd();
  return { node: row, upd };
}
const gClock = (ms) => new Date(ms).toTimeString().slice(0, 8);
const G_PANELS = {
  feeds() {
    const rows = [
      gRow('LIVE ROUTING · BGP', 'B', toggleRoutes, () => routesOn),
      gRow('NEW CERTIFICATES', 'N', toggleCerts, () => certsOn),
      gRow('STREET TRAFFIC', 'T', toggleStreets, () => net.streetsOn),
      gRow('CABLES & EXCHANGES', 'I', toggleInfra, () => net.infraOn),
      gRow('SECURITY WALLS', 'L', toggleSecurity, () => net.secOn),
      gRow('SPEED & DISTANCE', 'G', toggleGeo, () => net.geoOn),
      gRow('PROGRAM LOOKUPS', 'P', toggleLookups, () => net.lookOn),
    ];
    return { nodes: rows.map((r) => r.node), update: () => rows.forEach((r) => r.upd()) };
  },
  log() {
    const wall = gRow('LOG WALL BESIDE HOME', 'O', toggleLog, () => net.logOn);
    const sum = mk('div', 'g-sum');
    const list = mk('div', 'g-log');
    const update = () => {
      wall.upd();
      sum.textContent = `${net.logCount || 0} requests · ${fmtBytes(net.logBytes || 0)} · ${net.logTrackers || 0} to trackers`;
      const rows = net.reqLog.slice(-16).reverse();
      list.replaceChildren(
        ...(rows.length
          ? rows.map((r) => {
              const fail = r.error && r.error !== 'canceled';
              const d = mk('div', fail ? 'fail' : r.tracker ? 'trk' : r.http ? 'http' : r.cached ? 'cached' : '');
              const what = fail ? (r.blocked ? 'BLOCKED' : 'ERR') : r.error === 'canceled' ? '—' : String(r.status || '');
              d.append(mk('i', null, gClock(r.at)), mk('em', null, what), mk('span', null, r.host + (r.path && r.path !== '/' ? r.path : '')), mk('u', null, r.cached ? 'cache' : r.bytes ? fmtBytes(r.bytes) : ''));
              return d;
            })
          : [mk('div', 'cached', 'waiting for the browser to request something…')])
      );
    };
    return { nodes: [wall.node, sum, list], update };
  },
  scan() {
    const corner = gRow('READOUTS IN THE CORNER', '', toggleStatbox, () => !$('statbox').hidden);
    const page = mk('div', 'g-grid g3');
    const netg = mk('div', 'g-grid');
    const lists = mk('div', 'g-list');
    const update = () => {
      corner.upd();
      // the same readouts the corner shows (built there, escaped there)
      page.innerHTML = $('stats').innerHTML;
      netg.innerHTML = $('netstats').innerHTML;
      lists.innerHTML = $('alerts').innerHTML + $('who').innerHTML + $('lookups').innerHTML;
    };
    return { nodes: [corner.node, page, netg, lists], update };
  },
  tools() {
    const rows = [
      gRow('JACK IN…', 'Enter', () => openAddress()),
      gRow('GLOBE VIEW', 'M', () => globe.toggle(), () => globe.open),
      gRow('BACK TO THE PREVIOUS SITE', '⌫', () => goBack()),
      gRow('OVERVIEW OF THIS SITE', 'F', () => current && flyTo(current.vantage(dirTo(current.origin)), current.focus, 1.4)),
      gRow('RELEASE GRABBED PANELS', 'R', () => releaseAllFragments()),
      gRow('RESCAN COOKIE JARS', 'K', () => rescanCookies()),
      gRow('SWITCHES · WHAT IT READS AND SENDS', '', () => showSwitches()),
      gRow('FORGET STORED DATA (PRESS TWICE)', '', () => forgetStored()),
      gRow('FIELD OF VIEW NARROWER', '-', () => setFov(hfov - 5)),
      gRow('FIELD OF VIEW WIDER', '=', () => setFov(hfov + 5)),
      gSlider('GLITCH', () => glitchAmount, setGlitchAmount, (v) => (v ? `${v}%` : 'OFF')),
      gRow('MUSIC', 'U', toggleMusic, () => musicOn),
      gRow('FULL SCREEN', 'F11', () => window.deck.fullscreen()),
      gRow('CONTROLS', 'H', () => ($('help').hidden = !$('help').hidden), () => !$('help').hidden),
    ];
    return { nodes: rows.map((r) => r.node), update: () => rows.forEach((r) => r.upd()) };
  },
};
let gPanel = null; // { update }
function showGizmoPanel(i) {
  const el = $('gizmo-panel');
  if (i < 0) {
    el.hidden = true;
    gPanel = null;
    return;
  }
  const f = GIZMO_FACES[i];
  const p = G_PANELS[f.id]();
  const head = mk('div', 'g-head');
  head.append(mk('span', null, f.title), mk('small', null, 'Z · X turn · Tab closes'));
  el.style.setProperty('--gc', f.color);
  el.replaceChildren(head, ...p.nodes);
  el.hidden = false;
  gPanel = p;
  p.update();
  if (locked()) document.exitPointerLock(); // free the mouse so the panel can be clicked
}
const gizmo = createGizmo({ canvas: $('gizmo'), faces: GIZMO_FACES, onOpen: showGizmoPanel });
// M: the globe view, over the city (src/globe.js, globe/)
const globe = createGlobe({
  net,
  streetMaps: () => sw.globetiles,
  glitch: () => glitchAmount / 100,
  onOpen: () => {
    if (locked()) document.exitPointerLock();
    keys.clear();
    setTarget(null);
  },
  onClose: () => {
    window.focus();
    clock.getDelta(); // no jump for the time the globe was up
  },
  // SHOW IN CITY on the globe: fly to the host's building
  onShow: (host) => {
    const t = net.targetFor(host);
    if (!t) return hud.status(`${host.toUpperCase()} HAS NO BUILDING IN THE CITY`);
    const a = t.anchor;
    const eye = a.clone().addScaledVector(dirTo(a), -900).setY(Math.max(300, a.y + 250));
    flyTo(eye, a, 1.6);
    hud.status(`${host} · its building in the city`);
  },
});
setInterval(() => gPanel && gPanel.update(), 500);

// ------------------------------------------------------------------ HUD
const hud = {
  status(msg, kind = '') {
    const el = $('status');
    el.textContent = msg;
    el.className = kind;
    clearTimeout(hud._t);
    if (kind !== 'busy' && msg) hud._t = setTimeout(() => (el.textContent = ''), 4500);
  },
  site(d) {
    if (!d) return;
    $('site-title').textContent = d.data.title;
    $('omni-url').textContent = d.data.url;
    const c = d.counts;
    $('stats').innerHTML = [
      ['SECTORS', c.sectors],
      ['DATA', c.blocks],
      ['LINKS', c.links],
      ['UPLINKS', `${c.uplinks}/${c.domains}`],
      ['IMAGES', c.images],
      ['ICE', c.ice],
    ]
      .map(([k, v]) => `<div class="${k === 'ICE' && v ? 'ice' : ''}"><span>${k}</span><b>${v}</b></div>`)
      .join('');
  },
  target(t) {
    const el = $('target');
    if (!t) return el.classList.remove('on');
    const it = t.item;
    let kind;
    let text;
    let sub = '';
    if (t.kind === 'link') {
      kind = it.external ? `UPLINK · ${it.domain}` : 'LINK';
      text = it.text || '(untitled)';
      sub = it.href;
    } else if (t.kind === 'block') {
      kind = `DATA · ${it.tag}${it.heading ? ' · ' + it.heading : ''}`;
      text = it.text.slice(0, 200) + (it.text.length > 200 ? '…' : '');
    } else if (t.kind === 'heading') {
      kind = `SECTOR H${it.level}`;
      text = it.text;
    } else if (t.kind === 'image') {
      const own = imageAspect(it.src);
      const iw = it.image ? it.image.naturalWidth || it.image.width : it.w;
      const ih = it.image ? it.image.naturalHeight || it.image.height : it.h;
      kind = `IMAGE ${iw}×${ih}${own ? ` · shape set by you ${own.toFixed(2)}:1` : ''}`;
      text = it.alt || '(no description)';
      sub = `[ narrower · ] wider · \\ reset   ${it.src}`;
    } else if (t.kind === 'fragment') {
      kind = 'FRAGMENT';
      text = 'click to release';
    } else {
      const d = net.describe(t.kind, it);
      kind = d.kind;
      text = d.text;
      sub = d.sub;
    }
    el.querySelector('.kind').textContent = kind;
    el.querySelector('.text').textContent = text;
    el.querySelector('.url').textContent = sub;
    el.classList.add('on');
  },
  net() {
    const s = net.stats;
    const g = net.geoStats();
    const pc = net.pc;
    $('netstats').innerHTML = [
      ['PC DOWN', pc ? fmtRate(pc.rxRate) : '…'],
      ['PC UP', pc ? fmtRate(pc.txRate) : '…'],
      ['LIVE CONN', s.conns],
      ['REQUESTS', s.requests],
      ['HOSTS', s.hosts.size],
      ['TRACKERS', s.trackers],
      ['WEB DATA', fmtBytes(s.bytes)],
      ['PC TOTAL', pc ? fmtBytes(pc.rx + pc.tx) : '…'],
      ['BGP UPD/S', routeRate()],
      ['ROUTE ALERTS', net.routes.alerts.length],
      ['NEW CERTS/S', certRate()],
      ['KNOW YOU', net.who ? net.who.filter((c) => c.ids || c.sites.size).length : '…'],
      ['UNENCRYPTED', s.http],
      ['FAILED', s.fails],
      ['THIS SITE', current ? net.secLabel(current) : '…'],
      ['MEDIAN RTT', g.rtt != null ? `${g.rtt < 10 ? g.rtt.toFixed(1) : Math.round(g.rtt)} ms` : '…'],
      ['FARTHEST', g.far != null ? `${g.far.toLocaleString()} km` : '…'],
      ['PROGRAMS', net.lookups.status === 'on' ? net.lookups.byProc.size : net.lookups.status === 'off' ? 'log off' : net.lookups.status === 'switched off' ? 'off' : '…'],
      ['LOOKUPS', net.lookups.status === 'on' ? net.lookups.events : '…'],
    ]
      .map(([k, v]) => `<div class="${((k === 'TRACKERS' || k === 'ROUTE ALERTS' || k === 'UNENCRYPTED') && v) || (k === 'THIS SITE' && /UNENC|REJECT|WEAK|HTTP/.test(v)) ? 'ice' : ''}"><span>${k}</span><b>${v}</b></div>`)
      .join('');
  },
  // the programs on this PC doing the most lookups
  lookups() {
    const L = net.lookups;
    const el = $('lookups');
    if (L.status === 'off' || L.status === 'unreadable' || L.status === 'switched off') {
      el.innerHTML = `<span>PROGRAM LOOKUPS</span><div><i>${L.status === 'off' ? 'DNS Client log is off · see README (one admin command)' : L.status === 'switched off' ? 'switched off on the boot screen' : 'DNS Client log unreadable'}</i></div>`;
      return;
    }
    const list = [...L.byProc.values()].sort((a, b) => b.lookups - a.lookups).slice(0, 5);
    el.innerHTML = list.length
      ? `<span>PROGRAM LOOKUPS · DNS on this PC</span>` +
        list.map((p) => `<div><b style="color:#${procColorHex(p.proc)}">■</b> ${esc(p.proc)} <i>· ${p.lookups} lookups · ${p.names.size} names</i></div>`).join('')
      : '';
  },
  // the companies holding the most identifiers on you
  who() {
    // known companies only (towers and Tracker Radar owners), not every site you've visited
    const list = (net.who || []).filter((c) => c.m || c.key.startsWith('e:')).slice(0, 5);
    $('who').innerHTML = list.length
      ? `<span>WHO KNOWS YOU · cookie IDs on this PC</span>` +
        list.map((c) => `<div>${esc(c.name)} <i>· ${c.ids} IDs${c.sites.size ? ` · code on ${c.sites.size} sites` : ''}</i></div>`).join('')
      : '';
  },
  // the latest withdrawal bursts, newest first
  alerts() {
    const list = net.routes.alerts.slice(0, 4);
    $('alerts').innerHTML = list.length
      ? `<span>ROUTE ALERTS · withdrawal bursts</span>` +
        list.map((a) => `<div><i>${new Date(a.t * 1000).toLocaleTimeString([], { hour12: false })}</i> ${esc(a.name)} · ${a.prefixes} prefixes</div>`).join('')
      : '';
  },
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function certRate() {
  const C = net.certs;
  if (!certsOn || C.status === 'off') return 'off';
  if (C.status !== 'live') return C.status;
  return C.logRate || '…';
}
function routeRate() {
  const R = net.routes;
  if (!routesOn || R.status === 'off') return 'off';
  if (R.status !== 'live') return R.status;
  return R.rate.msgs;
}

// ------------------------------------------------------------------ images
// A small file can still be a huge picture (a "decompression bomb": a 48 KB PNG that is
// 20000 × 20000). The size is read from the file's header before any pixels are decoded;
// pictures over IMG_MAX_PIXELS are skipped, and the rest are drawn no larger than IMG_MAX_SIDE.
const IMG_MAX_PIXELS = 40e6;
const IMG_MAX_SIDE = 4096;
let imageQueue = Promise.resolve();
function loadImage(src) {
  const job = imageQueue.then(async () => {
    const url = await window.deck.image(src);
    if (!url) return null;
    const img = new Image();
    img.src = url;
    // onload comes once the header is read; Chromium decodes the pixels only when it's drawn
    const ok = await new Promise((res) => ((img.onload = () => res(true)), (img.onerror = () => res(false))));
    if (!ok) return null;
    let w = img.naturalWidth || 300;
    let h = img.naturalHeight || 150; // an SVG with no size of its own
    if (w * h > IMG_MAX_PIXELS) return console.log('[image] skipped, too many pixels:', w, '×', h), null;
    const k = Math.min(1, IMG_MAX_SIDE / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    img.src = '';
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
  imageQueue = job.catch(() => null);
  return job;
}

// ------------------------------------------------------------------ input / flight
const keys = new Set();
let yaw = camera.rotation.y;
let pitch = camera.rotation.x;
const vel = new THREE.Vector3();
const locked = () => document.pointerLockElement === canvas;
const typing = () => document.activeElement === $('addr-in');

addEventListener('keydown', (e) => {
  if (bootShown()) {
    // the boot screen: Enter jacks in (or closes it mid-session), Esc closes it mid-session,
    // Space toggles the focused switch; nothing reaches the city behind it
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || (e.code === 'Escape' && $('boot').classList.contains('settings'))) {
      e.preventDefault();
      bootDone && bootDone();
    } else if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault();
      const rows = [...$('switches').children];
      const i = rows.indexOf(document.activeElement);
      rows[(i + (e.code === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
    }
    return;
  }
  if (typing()) {
    if (e.code === 'Escape') closeAddress();
    return;
  }
  // the globe is up but the key reached the city behind it: M or Esc closes it, nothing else acts
  if (globe.open) {
    if (e.code === 'KeyM' || e.code === 'Escape') globe.hide();
    return;
  }
  keys.add(e.code);
  if (e.code === 'Enter' || e.code === 'Slash') {
    e.preventDefault();
    openAddress();
  } else if (e.code === 'Backspace') goBack();
  else if (e.code === 'KeyH') $('help').hidden = !$('help').hidden;
  else if (e.code === 'KeyF') current && flyTo(current.vantage(dirTo(current.origin)), current.focus, 1.4);
  else if (e.code === 'F11') window.deck.fullscreen();
  else if (e.code === 'KeyR') releaseAllFragments();
  else if (e.code === 'KeyT') toggleStreets();
  else if (e.code === 'KeyU') toggleMusic();
  else if (e.code === 'KeyB') toggleRoutes();
  else if (e.code === 'KeyN') toggleCerts();
  else if (e.code === 'KeyI') toggleInfra();
  else if (e.code === 'KeyK') rescanCookies();
  else if (e.code === 'KeyL') toggleSecurity();
  else if (e.code === 'KeyG') toggleGeo();
  else if (e.code === 'KeyP') toggleLookups();
  else if (e.code === 'KeyO') toggleLog();
  else if (e.code === 'KeyM') globe.toggle();
  else if (e.code === 'KeyZ') gizmo.turn(-1);
  else if (e.code === 'KeyX') gizmo.turn(1);
  else if (e.code === 'Tab') gizmo.toggle();
  else if (e.code === 'Minus' || e.code === 'NumpadSubtract') setFov(hfov - 5);
  else if (e.code === 'Equal' || e.code === 'NumpadAdd') setFov(hfov + 5);
  else if (e.code === 'Digit0' || e.code === 'Numpad0') setFov(FOV_DEFAULT);
  else if (target && target.kind === 'image' && (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.code === 'Backslash')) {
    const it = target.item;
    const now = imageAspect(it.src) || it.aspect;
    const step = e.shiftKey ? 1.25 : 1.06;
    const want = e.code === 'Backslash' ? 0 : e.code === 'BracketRight' ? now * step : now / step;
    setImageAspect(it.src, want);
    // every copy of this picture (it may appear on several sites) follows
    for (const d of districts) d.group.traverse((o) => o.userData?.kind === 'image' && o.userData.item.src === it.src && o.userData.item.fit());
    hud.target(target);
  }
  if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

document.addEventListener('mousemove', (e) => {
  if (locked() && !autopilot) {
    yaw -= e.movementX * 0.0022;
    pitch = Math.max(-1.45, Math.min(1.45, pitch - e.movementY * 0.0022));
  }
});

// A click on the view while the mouse is free always captures it (mouse look); things are clicked
// with the crosshair once it is. Chromium refuses a capture for about a second after Esc freed it;
// its reason is shown, so a capture that keeps failing can be told apart.
function captureMouse() {
  Promise.resolve(canvas.requestPointerLock()).catch((e) => {
    console.log('[mouse] capture refused:', e?.name, e?.message);
    hud.status(`CLICK THE VIEW AGAIN TO CAPTURE THE MOUSE · ${(e?.message || e?.name || 'refused').slice(0, 120)}`);
  });
}
canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !$('boot').hidden) return;
  if (!locked()) captureMouse();
  else if (target) act(target);
});
document.addEventListener('pointerlockchange', () => {
  document.body.classList.toggle('locked', locked());
  if (locked() && $('status').textContent.startsWith('CLICK THE VIEW AGAIN')) hud.status(''); // captured now
});

function dirTo(point) {
  const d = new THREE.Vector3(point.x - camera.position.x, 0, point.z - camera.position.z);
  return d.lengthSq() > 1 ? d.normalize() : new THREE.Vector3(0, 0, -1);
}

function steer(dt) {
  camera.rotation.set(pitch, yaw, 0);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const want = new THREE.Vector3();
  if (keys.has('KeyW') || keys.has('ArrowUp')) want.add(fwd);
  if (keys.has('KeyS') || keys.has('ArrowDown')) want.sub(fwd);
  if (keys.has('KeyD') || keys.has('ArrowRight')) want.add(right);
  if (keys.has('KeyA') || keys.has('ArrowLeft')) want.sub(right);
  if (keys.has('KeyE') || keys.has('Space')) want.y += 1;
  if (keys.has('KeyQ') || keys.has('KeyC')) want.y -= 1;
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1100 : 140;
  if (want.lengthSq()) want.normalize().multiplyScalar(speed);
  vel.lerp(want, 1 - Math.exp(-4 * dt));
  camera.position.addScaledVector(vel, dt);
  camera.position.y = Math.max(3, camera.position.y);
}

// ------------------------------------------------------------------ autopilot
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
function lookQuat(from, at) {
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(from, at, UP));
}
function flyTo(to, lookAt, dur = 2) {
  return new Promise((resolve) => {
    const from = camera.position.clone();
    const arc = Math.min(260, from.distanceTo(to) * 0.18);
    const mid = from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, arc, 0));
    autopilot = {
      type: 'fly',
      curve: new THREE.QuadraticBezierCurve3(from, mid, to.clone()),
      q0: camera.quaternion.clone(),
      q1: lookQuat(to, lookAt),
      t: 0,
      dur,
      resolve,
    };
  });
}
function approach(point) {
  autopilot = { type: 'approach', point: point.clone() };
}
function runAutopilot(dt) {
  const ap = autopilot;
  if (ap.type === 'fly') {
    ap.t = Math.min(1, ap.t + dt / ap.dur);
    const k = ease(ap.t);
    camera.position.copy(ap.curve.getPoint(k));
    camera.quaternion.slerpQuaternions(ap.q0, ap.q1, Math.min(1, k * 1.25));
    if (ap.t >= 1) {
      const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
      yaw = e.y;
      pitch = e.x;
      vel.set(0, 0, 0);
      autopilot = null;
      ap.resolve();
    }
  } else if (ap.type === 'approach') {
    const away = camera.position.clone().sub(ap.point);
    const goal = ap.point.clone().add(away.setLength(Math.max(45, away.length() * 0.6)));
    camera.position.lerp(goal, 1 - Math.exp(-0.9 * dt));
    camera.quaternion.slerp(lookQuat(camera.position, ap.point), 1 - Math.exp(-3 * dt));
  }
}

// ------------------------------------------------------------------ targeting
const ray = new THREE.Raycaster();
ray.far = 800;
ray.camera = camera;
let target = null;
let forceCenter = false; // debug: aim with the crosshair even when the mouse is free

function pickTarget() {
  // only the crosshair aims (a free mouse's click captures it rather than clicking a thing)
  if (autopilot || !$('boot').hidden || !(locked() || forceCenter)) return setTarget(null);
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const objs = fragments.map((f) => f.mesh);
  for (const d of districts) if (d.origin.distanceTo(camera.position) < 1300) objs.push(...d.targets);
  objs.push(...net.nearTargets);
  ray.far = 900;
  let hit = ray.intersectObjects(objs, false)[0];
  if (!hit) {
    // nothing close: look for the horizon structures
    ray.far = 40000;
    hit = ray.intersectObjects(net.farTargets, false)[0];
  }
  if (!hit) return setTarget(null);
  const ud = hit.object.userData;
  const item = ud.items ? ud.items[hit.instanceId] : ud.item;
  if (target && target.item === item) return;
  setTarget({ kind: ud.kind, item, object: hit.object, instanceId: hit.instanceId, district: ud.district });
}

function highlight(t, on) {
  if (!t) return;
  if (t.kind === 'block' || t.kind === 'heading') t.item.hot = on;
  else if (t.kind === 'link' || t.kind === 'sky') {
    t.object.setColorAt(t.instanceId, on ? new THREE.Color(0xffffff) : t.item.color);
    t.object.instanceColor.needsUpdate = true;
  } else if (t.kind === 'image') {
    t.item.hot = on;
    t.item.fit();
  } else if (t.kind === 'ix') net.focusIx(t.item, on);
  if (t.kind === 'mega' || t.kind === 'minor' || t.kind === 'sky') net.focusWho(t.item, on);
}
function setTarget(t) {
  if (t === target || (t && target && t.item === target.item)) return;
  highlight(target, false);
  target = t;
  highlight(target, true);
  hud.target(target);
  document.body.classList.toggle('has-target', !!target);
}

// ------------------------------------------------------------------ actions
function act(t) {
  if (busy) return;
  const it = t.item;
  if (t.kind === 'link') return jack(it.href, t.district.worldPos(it.local), t.district);
  if (t.kind === 'fragment') return releaseFragment(it);
  if (t.kind === 'sky') return jack('https://' + it.domain, it.pos.clone().setY(it.H * 0.6), null);
  if (t.kind === 'ix') {
    const d = net.describe(t.kind, it);
    if (!it.url) return openFragment({ kind: d.kind, source: 'internet exchange', title: it.name, body: d.body });
    return jack(it.url, it.pos.clone(), null);
  }
  if (t.kind === 'mega' || t.kind === 'minor') {
    const d = net.describe(t.kind, it);
    if (!it.site) return openFragment({ kind: d.kind, source: 'live traffic', title: it.name, body: d.body });
    // fly at the building while the page loads; the site is then built on a block beside it
    return jack(it.site, it.anchor.clone(), null);
  }
  if (t.kind === 'home' || t.kind === 'hop' || t.kind === 'host' || t.kind === 'screen') {
    const d = net.describe(t.kind, it);
    return openFragment({ kind: d.kind, source: 'your connection', title: d.text, body: d.body });
  }
  const src = t.district.data.host;
  if (t.kind === 'block') {
    openFragment({ kind: `DATA · ${it.tag.toUpperCase()}`, source: src, title: it.heading || t.district.data.title, body: it.text });
  } else if (t.kind === 'heading') {
    const body = t.district.data.blocks
      .filter((b) => b.section === it.index)
      .map((b) => b.text)
      .join('\n\n');
    openFragment({ kind: `SECTOR H${it.level}`, source: src, title: it.text, body: body || '(no text in this sector)' });
  } else if (t.kind === 'image') {
    openFragment({ kind: 'IMAGE', source: src, title: it.alt || '', body: it.src, image: it.image, aspect: imageAspect(it.src) });
  }
}

function openFragment(opts) {
  while (fragments.length >= 4) releaseFragment(fragments[0]);
  const mesh = fragmentPanel({ ...opts, accent: '#5ff' });
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  mesh.position.copy(camera.position).addScaledVector(fwd, 62).addScaledVector(right, (fragments.length % 2 ? -1 : 1) * fragments.length * 6);
  mesh.lookAt(camera.position);
  mesh.scale.setScalar(0.05);
  const frag = { mesh, born: clock.elapsedTime };
  mesh.userData = { kind: 'fragment', item: frag };
  fragScene.add(mesh);
  fragments.push(frag);
  anims.push((t) => {
    const k = Math.min(1, (t - frag.born) / 0.35);
    if (!frag.leaving) mesh.scale.setScalar(0.05 + 0.95 * ease(k));
    return k >= 1;
  });
  hud.status('FRAGMENT GRABBED · click it to release · R releases all');
}

function releaseFragment(frag) {
  if (frag.leaving) return;
  frag.leaving = true;
  fragments.splice(fragments.indexOf(frag), 1);
  if (target && target.item === frag) setTarget(null);
  const start = clock.elapsedTime;
  const dir = frag.mesh.position.clone().sub(camera.position).normalize();
  anims.push((t) => {
    const k = (t - start) / 0.5;
    frag.mesh.position.addScaledVector(dir, 4 + k * 10);
    frag.mesh.material.opacity = Math.max(0, 1 - k);
    if (k >= 1) {
      fragScene.remove(frag.mesh);
      frag.mesh.geometry.dispose();
      frag.mesh.material.map.dispose();
      frag.mesh.material.dispose();
      return true;
    }
  });
}
function releaseAllFragments() {
  [...fragments].forEach(releaseFragment);
}

// ------------------------------------------------------------------ jacking in
function normalize(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href.replace(/\/$/, '');
  } catch {
    return url;
  }
}

function addTrail(d, from) {
  const to = d.origin.clone().add(new THREE.Vector3(0, 2, 0));
  const mid = from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 220, 0));
  const curve = new THREE.QuadraticBezierCurve3(from.clone(), mid, to);
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(curve.getPoints(80)),
    new THREE.LineBasicMaterial({ color: 0x9ff7ff, transparent: true, opacity: 0.45, fog: true })
  );
  const pts = new Float32Array(12 * 3);
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  const packets = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xffffff, size: 3.5, fog: true }));
  const holder = new THREE.Group();
  holder.add(line, packets);
  scene.add(holder);
  const p = new THREE.Vector3();
  d.trail = {
    holder,
    update(t) {
      for (let i = 0; i < 12; i++) {
        curve.getPoint((t * 0.12 + i / 12) % 1, p);
        pts.set([p.x, p.y, p.z], i * 3);
      }
      pg.attributes.position.needsUpdate = true;
    },
  };
}

function disposeDistrict(d) {
  net.removeRoute(d);
  net.releaseSite(d.block);
  d.dispose();
  if (d.trail) {
    d.trail.holder.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    scene.remove(d.trail.holder);
  }
  districts.splice(districts.indexOf(d), 1);
  for (let i = visits.length - 1; i >= 0; i--) if (visits[i] === d) visits.splice(i, 1);
}

async function jack(url, fromPoint, fromDistrict) {
  if (busy) return;
  const existing = districts.find((d) => normalize(d.data.url) === normalize(url));
  if (existing) {
    hud.status(`RE-ENTERING ${existing.data.host}`);
    visit(existing);
    return flyTo(existing.vantage(dirTo(existing.origin)), existing.focus, 1.8);
  }
  busy = true;
  setTarget(null);
  document.body.classList.add('jacking');
  hud.status(`JACKING IN » ${url}`, 'busy');
  glitchTarget = 0.35;
  approach(fromPoint);
  let res;
  if (prefetch && prefetch.url === url) {
    res = await prefetch.p;
    prefetch = null;
  } else res = await window.deck.jack(url);
  if (!res.ok) {
    autopilot = null;
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    yaw = e.y;
    pitch = e.x;
    busy = false;
    glitchTarget = 0;
    document.body.classList.remove('jacking');
    hud.status(`CONNECTION REFUSED · ${res.error}`, 'error');
    return;
  }
  const data = res.data;
  console.log(
    `jacked ${data.url} :: h${data.headings.length} b${data.blocks.length} int${data.internal.length} ext${data.external.length} img${data.images.length} ice${data.ice.length}`
  );
  // recycle the oldest site first so its block can be reused
  while (districts.length >= MAX_DISTRICTS) disposeDistrict(districts[0]);
  // the city decides where the site goes: a free block beside its owner's building
  const spot = net.placeSite(data.host);
  const origin = spot.origin;
  // arrive from the far side, so the owner's building stands behind the site
  const toOwner = spot.near.clone().sub(origin).setY(0);
  const dir = toOwner.lengthSq() > 1 ? toOwner.normalize() : dirTo(origin);
  const d = buildDistrict(data, origin, { loadImage });
  d.block = spot.block;
  d.owner = spot.owner;
  scene.add(d.group);
  districts.push(d);
  if (fromDistrict || districts.length > 1) addTrail(d, fromPoint);
  visit(d);
  // trace the real route to this site; drawn when tracert finishes (if ROUTE TRACES is still on)
  traceDistrict(d);
  glitchTarget = 0.9;
  setTimeout(() => (glitchTarget = 0), 450);
  hud.status(`ENTERING ${data.host}`, 'busy');
  await flyTo(d.vantage(dir), d.focus, districts.length > 1 ? 2.4 : 3.2);
  busy = false;
  document.body.classList.remove('jacking');
  hud.status(`${data.host} · ${d.counts.links} links · ${d.counts.blocks} data blocks`);
  return d;
}

function visit(d) {
  if (visits[visits.length - 1] !== d) visits.push(d);
  current = d;
  hud.site(d);
}

function goBack() {
  if (busy || visits.length < 2) return hud.status('NO PREVIOUS NODE');
  visits.pop();
  const d = visits[visits.length - 1];
  current = d;
  hud.site(d);
  hud.status(`BACK » ${d.data.host}`);
  flyTo(d.vantage(dirTo(d.origin)), d.focus, 1.8);
}

// ------------------------------------------------------------------ address bar
function toUrl(input) {
  const s = input.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[^\s]+\.[a-z]{2,}(\/\S*)?$/i.test(s)) return 'https://' + s;
  return 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(s);
}
function openAddress() {
  if (busy) return;
  document.exitPointerLock();
  const f = $('addr');
  f.hidden = false;
  const inp = $('addr-in');
  inp.value = current ? current.data.url : '';
  inp.focus();
  inp.select();
}
function closeAddress() {
  $('addr').hidden = true;
  $('addr-in').blur();
}
$('addr').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = toUrl($('addr-in').value);
  closeAddress();
  if (!url) return;
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).setY(0).normalize();
  const from = camera.position.clone().addScaledVector(fwd, 200).setY(0);
  jack(url, from, null);
});
$('omni').addEventListener('mousedown', (e) => {
  e.stopPropagation();
  openAddress();
});
$('chips').addEventListener('mousedown', (e) => {
  const url = e.target.dataset?.url;
  if (!url) return;
  e.preventDefault();
  $('addr-in').value = url;
  $('addr').requestSubmit();
});

// ------------------------------------------------------------------ loop
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  if (globe.open) {
    // the globe covers the city: it keeps gathering, but nothing moves or is drawn
    net.update(dt);
    requestAnimationFrame(frame);
    return;
  }
  if (autopilot) runAutopilot(dt);
  else steer(dt);

  for (const d of districts) {
    if (d.origin.distanceTo(camera.position) < 2600) d.update(t, camera.position);
    d.trail?.update(t);
  }
  for (let i = anims.length - 1; i >= 0; i--) if (anims[i](t)) anims.splice(i, 1);
  for (const f of fragments) f.mesh.position.y += Math.sin(t * 1.3 + f.born) * 0.012;
  net.update(dt);
  if (Math.floor(t * 4) !== frame.l) {
    frame.l = Math.floor(t * 4);
    net.moduleLabels(camera.position);
  }
  if (Math.floor(t * 2) !== frame.h) {
    frame.h = Math.floor(t * 2);
    hud.net();
  }

  grid.position.set(Math.round(camera.position.x / 50) * 50, 0, Math.round(camera.position.z / 50) * 50);
  dust.position.copy(camera.position);

  // the current district is the nearest one
  if (!busy && districts.length && Math.floor(t * 4) !== frame.q) {
    frame.q = Math.floor(t * 4);
    let best = current;
    for (const d of districts) if (d.origin.distanceTo(camera.position) < best.origin.distanceTo(camera.position) - 150) best = d;
    if (best !== current) visit(best);
  }

  pickTarget();
  glitch += (glitchTarget - glitch) * (1 - Math.exp(-8 * dt));
  cyber.uniforms.time.value = t;
  cyber.uniforms.glitch.value = glitch + (busy ? 0.08 + 0.06 * Math.sin(t * 13) : 0);

  renderer.clear();
  composer.render(dt);
  renderer.clearDepth();
  renderer.render(fragScene, camera);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot
(async () => {
  const cfg = await window.deck.config();
  requestAnimationFrame(frame);
  // Nothing is read or sent until JACK IN: the boot screen lists what will start, with a switch
  // for each, and the first page only begins loading when you jack in.
  $('boot-first').textContent = cfg.startUrl;
  renderSwitches();
  const begin = async () => {
    bootDone = null;
    $('boot').hidden = true;
    $('boot').classList.remove('settings');
    await startSystems();
    if (!cfg.shot) (musicLive = true), syncMusic();
    hud.status(`ESTABLISHING LINK » ${cfg.startUrl}`, 'busy');
    if (!cfg.shot) captureMouse();
    const d = await jack(cfg.startUrl, new THREE.Vector3(), null);
    window.deck.ready({ url: d?.data.url });
  };
  if (cfg.shot) begin();
  else bootDone = begin;
})();

// debug hooks (used by shot mode)
window.__deck = {
  switches: (o) => {
    for (const [k, v] of Object.entries(o || {})) if (swOn(k) !== v) flipSwitch(k);
    renderSwitches();
    return { ...sw, routes: routesOn, certs: certsOn };
  },
  forget: () => ((forgetArmed = Date.now()), forgetStored()),
  globe: () => (globe.toggle(), globe.open),
  get state() {
    return {
      districts: districts.map((d) => ({ url: d.data.url, counts: d.counts })),
      current: current?.data.url,
      cam: camera.position.toArray().map(Math.round),
      target: target && { kind: target.kind, text: target.item.text || target.item.alt },
      fragments: fragments.length,
    };
  },
  // Aim the camera at the nth item of a kind in the current district and select it.
  aim(kind, n = 0) {
    forceCenter = true;
    const d = current;
    const obj = d.targets.find((o) => o.userData.kind === kind && (o.userData.items || o.userData.item));
    const list = d.targets.filter((o) => o.userData.kind === kind);
    let item;
    let object = obj;
    let instanceId;
    if (obj?.userData.items) {
      item = obj.userData.items[n];
      instanceId = n;
    } else {
      object = list[n];
      item = object?.userData.item;
    }
    if (!item) return 'none';
    const wp = d.worldPos(item.local || object.position);
    const eye = wp.clone().add(new THREE.Vector3(0, 25, 90));
    camera.position.copy(eye);
    camera.lookAt(wp);
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    yaw = e.y;
    pitch = e.x;
    setTarget({ kind, item, object, instanceId, district: d });
    return item.text || item.href || item.alt || 'ok';
  },
  act: () => target && act(target),
  // Place the camera at (x,y,z) looking at (tx,ty,tz).
  look(x, y, z, tx, ty, tz) {
    forceCenter = true;
    camera.position.set(x, y, z);
    camera.lookAt(tx, ty, tz);
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    yaw = e.y;
    pitch = e.x;
    return 'ok';
  },
  // Look at a corporation's floating screen from in front (debug / screenshots).
  screen(id, dist = 520) {
    const m = net.corps.get(id);
    if (!m?.screen) return 'none';
    const p = m.screen.panel.position;
    const out = p.clone().sub(m.pos).setY(0).normalize();
    const side = new THREE.Vector3(-out.z, 0, out.x);
    const eye = p.clone().addScaledVector(out, dist * 0.55).addScaledVector(side, dist * 0.8);
    this.look(eye.x, p.y + 30, eye.z, p.x, p.y, p.z);
    return 'ok';
  },
  // image panels of the current district: probe ratio, decoded ratio, drawn ratio, user override
  images: () =>
    (current?.targets || [])
      .filter((o) => o.userData.kind === 'image')
      .map((o) => {
        const it = o.userData.item;
        const im = it.image;
        const r = (x) => +x.toFixed(3);
        return { probe: r(it.w / it.h), decoded: im ? r((im.naturalWidth || im.width) / (im.naturalHeight || im.height)) : null, drawn: r(o.scale.x / o.scale.y), own: imageAspect(it.src) && r(imageAspect(it.src)) };
      }),
  music: () => ({ on: musicOn, live: musicLive, paused: music.paused, volume: +music.volume.toFixed(2), time: +music.currentTime.toFixed(1), loop: music.loop, error: music.error?.code ?? null }),
  toggleMusic: () => toggleMusic(),
  musicSeek: (t) => (music.currentTime = t),
  streets: () => toggleStreets() || { on: net.streetsOn, roadsVisible: net.roadLines.visible, carsVisible: net.cars.points.visible, cars: net.cars.list.length },
  // live routing state: feed status, per-tower counts, alerts; fake(alert) injects a test burst
  routes: () => ({
    on: routesOn,
    status: net.routes.status,
    rate: net.routes.rate,
    totals: net.routes.totals,
    sparks: net.bgp.list.length,
    towers: [...net.corps.values()].filter((m) => m.bgp).map((m) => [m.corp.id, m.bgp.ann, m.bgp.wd]).sort((a, b) => b[1] + b[2] - a[1] - a[2]),
    alerts: net.routes.alerts.length,
  }),
  toggleRoutes: () => (toggleRoutes(), routesOn),
  certs: () => {
    const C = net.certs;
    return {
      on: certsOn,
      status: C.status,
      rate: C.rate,
      perMin: C.minute.length,
      log: C.log,
      logRate: C.logRate,
      sample: C.sample,
      kb: Math.round(C.bytes / 1024),
      totals: C.totals,
      places: C.places,
      byCA: [...C.byCA].sort((a, b) => b[1] - a[1]).slice(0, 8),
      recent: C.recent.slice(0, 6).map((c) => `${c.where} · ${c.ca}`),
      towers: [...net.corps.values()].filter((m) => m.ct).map((m) => [m.corp.id, m.ct.n]).sort((a, b) => b[1] - a[1]).slice(0, 10),
      sky: [...net.certSky].slice(-6).map(([d, c]) => `${d} ← ${c.name} (${c.ca})`),
      labels: net.certLabels.length,
      ring: net.suburbRing && [Math.min(...net.suburbRing.map((b) => b.d)), Math.max(...net.suburbRing.map((b) => b.d))],
    };
  },
  toggleCerts: () => (toggleCerts(), certsOn),
  infra: () => ({
    on: net.infraOn,
    exchanges: net.exchanges.length,
    cables: net.cableCurves.length,
    conduits: net.conduits.length,
    packets: net.cablePk.list.length,
    owned: [...net.ownedCables].map(([id, l]) => `${id}:${l.length}`),
    ix: (name) => {
      const x = net.exchanges.find((e) => e.name.includes(name));
      return x && { pos: x.pos.toArray().map(Math.round), r: Math.round(x.r), d: net.describe('ix', x) };
    },
  }),
  toggleInfra: () => (toggleInfra(), net.infraOn),
  // security: counts, plus towers only (never the sites you visited)
  security: () => {
    const all = [...net.sec.values()];
    const grades = {};
    for (const s of all) grades[s.grade || 'none'] = (grades[s.grade || 'none'] || 0) + 1;
    return {
      on: net.secOn,
      buildings: all.length,
      grades,
      walls: net.walls?.count || 0,
      crackSegments: (net.cracks?.geometry.attributes.position?.count || 0) / 2,
      http: net.stats.http,
      fails: net.stats.fails,
      thisSite: current ? net.secLabel(current) : null,
      towers: all.filter((s) => s.item.kind === 'mega').map((s) => `${s.item.name}: ${s.grade} · ${[...s.tls.values()].map((t) => `${t.protocol}/${t.group}`).filter((v, i, a) => a.indexOf(v) === i).join(' ')}${s.http ? ' http ' + s.http : ''}${s.fails.size ? ' fail ' + [...s.fails.keys()].join('/') : ''}`),
    };
  },
  secPanel: (id) => net.secLines(net.corps.get(id) || net.minors.get(id)),
  minorAt: (id) => net.minors.get(id) && { pos: net.minors.get(id).pos.toArray().map(Math.round), H: Math.round(net.minors.get(id).size) },
  toggleSecurity: () => (toggleSecurity(), net.secOn),
  // speed and distance: counts and towers only; never your own location
  geo: () => {
    const hs = [...net.geoHosts.values()];
    return {
      on: net.geoOn,
      homeKnown: !!net.homeGeo,
      hosts: hs.length,
      located: hs.filter((h) => h.geo).length,
      places: net.geoPlaces?.size || 0,
      connPlaces: net.connPlaces?.size || 0,
      connsLocated: (net.connList || []).filter((c) => c.geo).length,
      conns: (net.connList || []).length,
      edges: hs.filter((h) => h.edge).length,
      lines: (net.geoSegs?.geometry.attributes.position?.count || 0) / 2,
      stats: net.geoStats(),
      towers: hs.filter((h) => h.item?.kind === 'mega').slice(0, 12).map((h) => `${h.host} @${h.geo ? h.geo.city + ',' + h.geo.cc : '?'} rtt ${h.rtt?.toFixed(1)} ttfb ${h.ttfb.slice().sort((a, b) => a - b)[h.ttfb.length >> 1]}${h.edge ? ' EDGE' : ''}`),
    };
  },
  geoPanel: (id) => net.geoLinesFor(net.corps.get(id)),
  // camera under the floor, looking across the map from your pin (coordinates stay in the page)
  lookFromHome: (back = 9000, up = 2200) => {
    const g = net.homeGeo;
    if (!g) return false;
    const x = g.lon * (33000 / 180);
    const z = -(g.lat - 10) * (33000 / 180);
    __deck.look(x, -1600 + up, z + back, x, -1600, z - back * 0.4);
    return true;
  },
  geoShape: () => {
    const hs = [...net.geoHosts.values()];
    const kinds = {};
    for (const h of hs) kinds[h.item?.kind || (h.item ? 'district' : 'none')] = (kinds[h.item?.kind || (h.item ? 'district' : 'none')] || 0) + 1;
    const wm = net.corps.get('wikimedia');
    return { kinds, wikimediaHosts: hs.filter((h) => h.item === wm).length, wikimediaPanelLines: net.geoLinesFor(wm).length, dims: [...net.minors.values()].filter((m) => m.dim != null && m.dim < 0.95).length };
  },
  toggleGeo: () => (toggleGeo(), net.geoOn),
  // program lookups: counts only (no names, no programs)
  lookups: () => ({
    on: net.lookOn,
    status: net.lookups.status,
    events: net.lookups.events,
    names: net.lookups.names.length,
    programs: net.lookups.byProc.size,
    threads: net.lookThreads?.size || 0,
    buildings: [...net.corps.values(), ...net.minors.values()].filter((m) => m.looked?.size).length,
    towers: [...net.corps.values()].filter((m) => m.looked?.size).length,
    namedConns: (net.connList || []).filter((c) => c.looked).length,
    conns: (net.connList || []).length,
  }),
  toggleLookups: () => (toggleLookups(), net.lookOn),
  homePos: () => net.homePos(),
  // the gizmo: open a face's panel (0 feeds, 1 log, 2 scan, 3 tools), close it, or read it
  gizmo: {
    open: (i) => (gizmo.open(i), { facing: gizmo.facing, open: gizmo.isOpen }),
    close: () => gizmo.close(),
    turn: (k) => gizmo.turn(k),
    state: () => ({ facing: gizmo.facing, open: gizmo.isOpen, panelRows: $('gizmo-panel').querySelectorAll('.g-row').length, logWall: net.logOn }),
  },
  // building shapes in the skyline: counts per shape, meshes, and one sample of each (for a look)
  skyShapes: () => {
    const n = {};
    const at = {};
    for (const s of net.sky.entries) {
      n[s.shape] = (n[s.shape] || 0) + 1;
      if (!at[s.shape] && s.rank < 400) at[s.shape] = [Math.round(s.pos.x), Math.round(s.H), Math.round(s.pos.z)];
    }
    return { n, at, meshes: net.sky.meshes.length };
  },
  // request log: counts only
  reqLog: () => {
    const L = net.reqLog;
    const kinds = {};
    for (const r of L) kinds[r.type || '?'] = (kinds[r.type || '?'] || 0) + 1;
    return { on: net.logOn, rows: L.length, total: net.logCount || 0, bytes: net.logBytes || 0, trackers: L.filter((r) => r.tracker).length, failed: L.filter((r) => r.error && r.error !== 'canceled').length, withSize: L.filter((r) => r.bytes > 0).length, withMs: L.filter((r) => r.ms != null).length, withOwner: L.filter((r) => r.owner).length, kinds, errors: L.reduce((a, r) => (r.error && (a[r.error] = (a[r.error] || 0) + 1), a), {}) };
  },
  lookAtLog: () => {
    const p = net.logWall?.panel.position;
    if (!p) return false;
    __deck.look(p.x + 200, p.y + 40, p.z + 1500, p.x, p.y, p.z);
    return true;
  },
  toggleLog: () => (toggleLog(), net.logOn),
  who: () => ({
    sources: net.cookieReport?.sources.map((s) => `${s.key}: ${s.status} ${s.cookies}`),
    companies: net.who?.length,
    tags: net.tags?.count,
    top: (net.who || []).filter((c) => c.m || c.tracker).slice(0, 12).map((c) => `${c.name}${c.m ? ' [tower]' : ''}${c.tracker ? ' [tracker]' : ''}: ${c.ids} ids, ${c.sites.size} sites`),
    anchored: (net.who || []).filter((c) => c.anchor).length,
  }),
  aimIx: (name) => {
    const x = net.exchanges.find((e) => e.name.includes(name));
    if (!x) return 'none';
    setTarget({ kind: 'ix', item: x, object: null });
    return x.name;
  },
  // test only: show a made-up burst on a tower, to check the alert visuals
  fakeAlert: (id) => {
    const R = net.routes;
    for (const a of net.onRoutes({ ...R, towers: {}, recent: {}, alerts: [{ t: Date.now() / 1000, tower: id, prefixes: 42, total: 50, base: 1.2 }] })) hud.status(`ROUTE ALERT · ${a.name}: TEST`, 'error');
    hud.alerts();
    return R.alerts.length;
  },
  // the top-sites skyline: counts, a site's description, framing
  skyline: (domain) => {
    const s = net.sky.byDomain.get(domain);
    return { sites: net.sky.entries.length, meshes: net.sky.meshes.length, ring: net.suburbRing.length && Math.min(...net.suburbRing.map((b) => b.d)), site: s && { ...net.describe('sky', s), promoted: !!s.promoted, pos: s.pos.toArray(), H: s.H } };
  },
  // a tower's hover line and panel text
  panel: (id) => net.describe('mega', net.corps.get(id)),
  // page-to-company flows and which networks delivered which sites
  flows: () => ({
    flows: [...net.flows.values()].sort((p, q) => q.requests - p.requests).map((f) => ({ from: f.from.name, to: f.to.name, requests: f.requests, bytes: f.bytes, trackers: f.trackers })),
    delivery: [...net.delivery.values()].sort((p, q) => q.requests - p.requests).map((d) => ({ site: d.site.name, network: d.as.name, asn: d.as.asn, tower: d.net ? d.net.name : null, requests: d.requests, line: !!d.line })),
  }),
  // traffic volume: browser bytes, PC throughput, busiest buildings
  volume: () => ({
    bytes: net.stats.bytes,
    requests: net.stats.requests,
    pc: net.pc,
    packets: net.packets.list.length,
    biggest: net.packets.list.reduce((a, p) => Math.max(a, p.size), 0),
    top: [...net.corps.values(), ...net.minors.values()]
      .filter((m) => m.bytes)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 8)
      .map((m) => `${m.name}: ${fmtBytes(m.bytes)} · ${fmtRate(m.rate || 0)}`),
  }),
  modules: () => [...net.corps.values()].filter((m) => m.modules.size).map((m) => `${m.corp.id}:${m.modules.size}${m.overflow.size ? '+' + m.overflow.size : ''}`),
  net: () => ({
    stats: { ...net.stats, hosts: net.stats.hosts.size },
    corps: [...net.corps.values()].filter((m) => m.requests || m.conns).map((m) => `${m.name}:${m.requests}r/${m.conns}c`),
    sites: districts.map((d) => `${d.data.host}@${d.block.bx},${d.block.bz}${d.owner ? ' by ' + d.owner.name : ''}`),
    minors: net.minors.size,
    home: net.homeInfo,
    isp: net.ispName,
    routes: districts.map((d) => !!d.netRoute),
  }),
  jack: (url) => jack(url, camera.position.clone().setY(0), current),
  // Corporation buildings: id, block, height.
  city: () => [...net.corps.values()].map((m) => `${m.corp.id}@${m.block.bx},${m.block.bz} h${Math.round(m.H)}`),
  logos: () => [...net.corps.values()].filter((m) => !m.hasLogo).map((m) => m.corp.id),
  // Look at a corporation's building from a distance (debug / screenshots).
  corp(id, dist = 2200, h = 0.6) {
    const m = net.corps.get(id);
    if (!m) return 'none';
    const dir = camera.position.clone().sub(m.pos).setY(0).normalize();
    const eye = m.pos.clone().addScaledVector(dir, dist).setY(m.H * h);
    this.look(eye.x, eye.y, eye.z, m.pos.x, m.H * 0.45, m.pos.z);
    setTarget(null);
    camera.updateMatrixWorld();
    pickTarget();
    return `${m.name} h${Math.round(m.H)}`;
  },
};
