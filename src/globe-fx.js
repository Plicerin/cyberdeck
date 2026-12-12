// The globe's light: a WebGL layer over the map (globe/globe.js). The map draws with WebGPU and
// has no glow, so this layer draws what makes it cyberspace, in the city's manner, with three.js
// and the city's bloom: data arcs lifted off the planet with packets streaming home along them,
// light running down the undersea cables, beams over servers, exchanges and you, rings pulsing
// out from them, a grid shell and a field of points on the planet, communication satellites in
// their orbits (the orbit of the one clicked traced round the planet), and a cyan rim. It is screen-blended over the map (black is see-through) and never takes a click.
//
// The map hands over its camera every frame; everything here lives on a unit sphere (the globe's
// own frame: y north, (cosLat sinLon, sinLat, cosLat cosLon)) and is drawn with one matrix from
// that sphere to the screen, so it turns and zooms with the map exactly. What the planet hides
// is worked out per pixel against the sphere, and shows only as a faint ghost.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const D = Math.PI / 180;
const unit = (lat, lon) => [Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D), Math.cos(lat * D) * Math.cos(lon * D)];
const scale = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
// sRGB hex to the linear colour the shaders add up
const lin = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const CYAN = lin('#2fe6ff');

// the planet hides p when the line from the eye to p passes through the sphere first
const HIDDEN = /* glsl */ `
  uniform vec3 eye;
  float hidden(vec3 p) {
    vec3 d = p - eye;
    float a = dot(d, d), b = dot(eye, d), c = dot(eye, eye) - 1.0;
    float disc = b * b - a * c;
    if (disc <= 0.0) return 0.0;
    float s = (-b - sqrt(disc)) / a;
    return (s > 0.0 && s < 0.995) ? 1.0 : 0.0;
  }`;

// ------------------------------------------------------------------ ribbons
// Lines with a width on screen and pulses running along them. Per line: colour, base brightness,
// width (CSS px), pulses (how many along it, and seconds for one to run its length), taper (fades
// toward its end, for beams) and scan (lights up where the sweep passes, for the grid).
class Ribbons {
  constructor() {
    this.a = { position: [], other: [], side: [], t: [], color: [], flow: [], look: [] };
    // look: base brightness, taper, scan, pulse brightness
    this.index = [];
    this.n = 0;
  }
  add(pts, o) {
    if (pts.length < 2) return;
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const total = len[len.length - 1] || 1;
    const pulses = o.pulses || 0;
    const speed = pulses ? pulses / (o.seconds || 2) : 0;
    const phase = o.phase ?? Math.random();
    const a = this.a;
    for (let i = 0; i < pts.length; i++) {
      const last = i === pts.length - 1;
      const other = last ? pts[i - 1] : pts[i + 1];
      for (const s of [-1, 1]) {
        a.position.push(...pts[i]);
        a.other.push(...other);
        a.side.push(last ? -s : s);
        a.t.push(len[i] / total);
        a.color.push(...o.color);
        a.flow.push(speed, pulses, phase, o.width || 2);
        a.look.push(o.base ?? 0.5, o.taper || 0, o.scan || 0, o.spark ?? 1);
      }
      if (!last) {
        const k = this.n + i * 2;
        this.index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    this.n += pts.length * 2;
  }
  mesh(uniforms) {
    const g = new THREE.BufferGeometry();
    const size = { position: 3, other: 3, side: 1, t: 1, color: 3, flow: 4, look: 4 };
    for (const [k, v] of Object.entries(this.a)) g.setAttribute(k, new THREE.Float32BufferAttribute(v, size[k]));
    g.setIndex(this.index);
    const m = new THREE.Mesh(g, ribbonMaterial(uniforms));
    m.frustumCulled = false;
    return m;
  }
}
function ribbonMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform mat4 mvp; uniform vec2 half_; uniform float dpr;
      attribute vec3 other; attribute float side; attribute float t; attribute vec3 color; attribute vec4 flow; attribute vec4 look;
      varying vec3 vPos; varying float vT; varying vec3 vColor; varying vec4 vFlow; varying vec4 vLook; varying float vSide;
      uniform float zs;
      vec3 sized(vec3 p) { // beams (tapered) keep their height on screen as you zoom
        if (look.y == 0.0) return p;
        float r = length(p);
        return p / r * (1.0 + (r - 1.0) * zs);
      }
      void main() {
        vec3 P = sized(position);
        vec4 a = mvp * vec4(P, 1.0);
        vec4 b = mvp * vec4(sized(other), 1.0);
        vec2 d = b.xy / b.w * half_ - a.xy / a.w * half_;
        float l = length(d);
        d = l > 1e-5 ? d / l : vec2(1.0, 0.0);
        a.xy += vec2(-d.y, d.x) * side * flow.w * dpr * 0.5 / half_ * a.w;
        gl_Position = a;
        vPos = P; vT = t; vColor = color; vFlow = flow; vLook = look; vSide = side;
      }`,
    fragmentShader: /* glsl */ `
      uniform float time; uniform float fade; uniform float scanY;
      varying vec3 vPos; varying float vT; varying vec3 vColor; varying vec4 vFlow; varying vec4 vLook; varying float vSide;
      ${HIDDEN}
      void main() {
        float u = fract(time * vFlow.x - vT * vFlow.y + vFlow.z);
        float pulse = vFlow.y > 0.0 ? exp(-u * vFlow.y * 9.0) * vLook.w : 0.0;
        float base = vLook.x * mix(1.0, 1.0 - vT, vLook.y);
        float scan = vLook.z * smoothstep(0.035, 0.0, abs(vPos.y - scanY));
        float edge = 1.0 - vSide * vSide;
        float k = (base + scan) * edge;
        vec3 col = vColor * k + (vColor * 1.4 + 0.5 * vLook.w) * pulse * edge;
        col *= mix(1.0, 0.1, hidden(vPos)) * fade;
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide, // flat strips: their facing depends on which way they run
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
}

// ------------------------------------------------------------------ rings
// Discs lying on the planet, with rings rippling out from their middle.
function rings(list, uniforms) {
  const pos = [], offs = [], uv = [], col = [], spd = [], index = [];
  list.forEach((r, i) => {
    const n = unit(r.lat, r.lon);
    const east = [Math.cos(r.lon * D), 0, -Math.sin(r.lon * D)];
    const north = [n[1] * east[2] - n[2] * east[1], n[2] * east[0] - n[0] * east[2], n[0] * east[1] - n[1] * east[0]];
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(...n.map((v) => v * 1.002));
      offs.push(...[0, 1, 2].map((k) => (east[k] * x + north[k] * y) * r.size));
      uv.push(x, y);
      col.push(...r.color);
      spd.push(r.speed || 0.4, Math.random());
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('offs', new THREE.Float32BufferAttribute(offs, 3));
  g.setAttribute('uv2_', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('spd', new THREE.Float32BufferAttribute(spd, 2));
  g.setIndex(index);
  const m = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        uniform mat4 mvp; uniform float zs; attribute vec3 offs; attribute vec2 uv2_; attribute vec3 color; attribute vec2 spd;
        varying vec2 vUv; varying vec3 vColor; varying vec2 vSpd; varying vec3 vPos;
        void main() {
          vec3 p = position + offs * zs; // the same size on screen at any zoom
          gl_Position = mvp * vec4(p, 1.0); vUv = uv2_; vColor = color; vSpd = spd; vPos = p;
        }`,
      fragmentShader: /* glsl */ `
        uniform float time; uniform float fade;
        varying vec2 vUv; varying vec3 vColor; varying vec2 vSpd; varying vec3 vPos;
        ${HIDDEN}
        void main() {
          float d = length(vUv);
          if (d > 1.0) discard;
          float k = 0.0;
          for (int i = 0; i < 2; i++) {
            float r = fract(time * vSpd.x + vSpd.y + float(i) * 0.5);
            k += smoothstep(0.07, 0.0, abs(d - r)) * (1.0 - r) * 0.9;
          }
          k += exp(-d * 9.0) * 0.8;
          gl_FragColor = vec4(vColor * k * fade * (1.0 - hidden(vPos)), 1.0);
        }`,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })
  );
  m.frustumCulled = false;
  return m;
}

// ------------------------------------------------------------------ the field of points
function dots(n, uniforms) {
  const p = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    p.push(Math.cos(ga * i) * r * 1.0015, y * 1.0015, Math.sin(ga * i) * r * 1.0015);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const m = new THREE.Points(
    g,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        uniform mat4 mvp; uniform float dpr; varying vec3 vPos;
        void main() { gl_Position = mvp * vec4(position, 1.0); gl_PointSize = 1.6 * dpr; vPos = position; }`,
      fragmentShader: /* glsl */ `
        uniform float time; uniform float fade; uniform float scanY; varying vec3 vPos;
        ${HIDDEN}
        void main() {
          if (hidden(vPos) > 0.5) discard;
          float tw = 0.5 + 0.5 * sin(time * 1.3 + dot(vPos, vec3(91.7, 53.3, 27.1)));
          float k = 0.09 + 0.08 * tw + 0.9 * smoothstep(0.05, 0.0, abs(vPos.y - scanY));
          gl_FragColor = vec4(vec3(${CYAN.map((c) => c.toFixed(4)).join(',')}) * k * fade, 1.0);
        }`,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })
  );
  m.frustumCulled = false;
  return m;
}

// ------------------------------------------------------------------ the rim
// a shell a little bigger than the planet, lit where the line of sight grazes it
function halo(uniforms) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(1.14, 96, 64),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `uniform mat4 mvp; varying vec3 vPos; void main() { gl_Position = mvp * vec4(position, 1.0); vPos = position; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 eye; uniform float fade; varying vec3 vPos;
        void main() {
          if (dot(vPos, eye - vPos) < 0.0) discard; // the far side of the shell
          vec3 d = normalize(vPos - eye);
          float m = length(cross(d, -eye));          // how close the line of sight comes to the centre
          float k = m > 1.0 ? exp(-(m - 1.0) * 60.0) : exp(-(1.0 - m) * 70.0) * 0.6;
          gl_FragColor = vec4(vec3(0.02, 0.45, 0.8) * k * 0.45 * fade, 1.0);
        }`,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })
  );
  m.frustumCulled = false;
  return m;
}

// ------------------------------------------------------------------ shapes on the sphere
// a great circle from a to b lifted off the planet in the middle: higher for farther places
function liftedArc(a, b, n = 72) {
  const A = unit(a.lat, a.lon);
  const B = unit(b.lat, b.lon);
  const d = Math.acos(Math.min(1, Math.max(-1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])));
  if (d < 1e-4) return [];
  const h = 0.015 + 0.24 * Math.sqrt(d / Math.PI);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const s1 = Math.sin((1 - t) * d) / Math.sin(d);
    const s2 = Math.sin(t * d) / Math.sin(d);
    out.push(scale([s1 * A[0] + s2 * B[0], s1 * A[1] + s2 * B[1], s1 * A[2] + s2 * B[2]], 1 + h * Math.sin(Math.PI * t)));
  }
  return out;
}
const beam = (lat, lon, h) => {
  const u = unit(lat, lon);
  return [scale(u, 1.001), scale(u, 1 + h * 0.5), scale(u, 1 + h)];
};
const circle = (f, n = 180) => Array.from({ length: n + 1 }, (_, i) => f((i / n) * 360));

// ------------------------------------------------------------------ satellites
// Each satellite moves along its orbit from CelesTrak's mean elements (globe/satellites.json,
// built by tools/satellites.mjs): Kepler's equation, with the turning of the orbit that the
// Earth's bulge causes (J2) and the orbit's slow decay, then the Earth's rotation under it. Not
// the full SGP4 model the elements are made for: close enough for a picture, and the elements
// are a snapshot anyway, so a low satellite drifts further from its real place every day.
const MU = 398600.4418; // km³/s²
const RE = 6378.137; // the equator's radius, km
const J2 = 1.08262668e-3;
const R_GLOBE = 6371; // the globe's radius, km
const TAU = Math.PI * 2;
// the Greenwich sidereal angle: how far the Earth has turned
const gmst = (ms) => (((280.46061837 + 360.98564736629 * (ms / 86400000 + 2440587.5 - 2451545)) % 360) + 360) % 360 * D;
function orbit(s) {
  const [, , , , epoch, mm, e, inc, raan, argp, m0, ndot] = s;
  const n = (mm * TAU) / 86400; // rad/s
  const a = Math.cbrt(MU / (n * n));
  const p = a * (1 - e * e);
  const i = inc * D;
  const k = 0.75 * n * J2 * (RE / p) ** 2;
  return {
    epoch, e, a, cosI: Math.cos(i), sinI: Math.sin(i), ndot,
    raan: raan * D, argp: argp * D, m0: m0 * D,
    dRaan: -2 * k * Math.cos(i),
    dArgp: k * (5 * Math.cos(i) ** 2 - 1),
    dM: n + k * Math.sqrt(1 - e * e) * (3 * Math.cos(i) ** 2 - 1),
  };
}
// where the satellite is at ms, in the globe's frame (Earth radii), written into out at j
function place(o, ms, theta, out, j) {
  const dt = (ms - o.epoch) / 1000;
  const days = dt / 86400;
  const M = o.m0 + o.dM * dt + TAU * o.ndot * days * days;
  let E = M;
  for (let it = 0; it < 4; it++) E -= (E - o.e * Math.sin(E) - M) / (1 - o.e * Math.cos(E));
  const nu = 2 * Math.atan2(Math.sqrt(1 + o.e) * Math.sin(E / 2), Math.sqrt(1 - o.e) * Math.cos(E / 2));
  const r = o.a * (1 - o.e * Math.cos(E));
  const u = o.argp + o.dArgp * dt + nu;
  const W = o.raan + o.dRaan * dt;
  const cu = Math.cos(u), su = Math.sin(u), cW = Math.cos(W), sW = Math.sin(W);
  const x = r * (cW * cu - sW * su * o.cosI);
  const y = r * (sW * cu + cW * su * o.cosI);
  const z = r * su * o.sinI;
  const ct = Math.cos(theta), st = Math.sin(theta);
  out[j] = (-x * st + y * ct) / R_GLOBE; // the globe's x: towards 90° east
  out[j + 1] = z / R_GLOBE; // north
  out[j + 2] = (x * ct + y * st) / R_GLOBE; // towards 0° east
  return r;
}

// ------------------------------------------------------------------ the layer
export function createFx(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 1);
  const dpr = Math.min(2, devicePixelRatio || 1);
  renderer.setPixelRatio(dpr);
  const scene = new THREE.Scene();
  const cam = new THREE.Camera(); // unused: every shader draws with the map's own matrix
  const uniforms = {
    mvp: { value: new THREE.Matrix4() },
    eye: { value: new THREE.Vector3(0, 0, 4) },
    half_: { value: new THREE.Vector2(1, 1) },
    dpr: { value: dpr },
    time: { value: 0 },
    fade: { value: 0 },
    scanY: { value: 0 },
    zs: { value: 1 }, // rings and beams shrink as you zoom in, to stay the same size on screen
  };
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(dpr);
  composer.addPass(new RenderPass(scene, cam));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 1.0, 0.45, 0.12);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  // the city's colour fringes and grain, by the GLITCH slider (no tearing: the map under it is steady)
  const cyber = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, time: { value: 0 }, amount: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform float time; uniform float amount; varying vec2 vUv;
      float rnd(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){
        vec2 d = vUv - 0.5;
        float ca = 0.004 * amount;
        vec3 col = vec3(texture2D(tDiffuse, vUv + d * ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - d * ca).b);
        col += max(0.0, rnd(vUv * (time + 1.0)) - 0.5) * 0.045 * amount;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  composer.addPass(cyber);

  // always there: the grid shell, the points, the orbits and the rim
  const frame = new Ribbons();
  for (let lat = -75; lat <= 75; lat += 15) frame.add(circle((lon) => scale(unit(lat, lon), 1.0025)), { color: CYAN, base: lat === 0 ? 0.16 : 0.07, width: 1, scan: 1.1 });
  for (let lon = -180; lon < 180; lon += 15) frame.add(Array.from({ length: 61 }, (_, i) => scale(unit(-80 + (i * 160) / 60, lon), 1.0025)), { color: CYAN, base: 0.07, width: 1, scan: 1.1 });
  const always = new THREE.Group();
  always.add(frame.mesh(uniforms), dots(9000, uniforms), halo(uniforms));
  scene.add(always);

  const groups = { servers: new THREE.Group(), programs: new THREE.Group(), cables: new THREE.Group(), exchanges: new THREE.Group(), satellites: new THREE.Group(), lasers: new THREE.Group(), hq: new THREE.Group() };
  for (const g of Object.values(groups)) scene.add(g);
  const clear = (g) => {
    for (const c of [...g.children]) {
      g.remove(c);
      c.geometry.dispose();
      c.material.dispose();
    }
  };

  // the downtown companies at their head offices: a beam each in its building's colour, as tall
  // as its value makes its building downtown, dim until your traffic reaches the company; then
  // bright, with light running up it and a ring rippling out (faster the busier it is now)
  function setCompanies(list, active = {}) {
    clear(groups.hq);
    const b = new Ribbons();
    const lit = [];
    for (const c of list) {
      if (!c.hq) continue;
      const a = active[c.id];
      const col = lin(c.color);
      const h = 0.025 + Math.sqrt(Math.max(1, c.value)) / 900;
      if (a) {
        b.add(beam(c.lat, c.lon, h * 1.15), { color: col.map((v) => v * 1.3), base: 1.1, taper: 1, width: 3, pulses: 2, seconds: 2.4 - 1.2 * a.heat, spark: 0.8 });
        lit.push({ lat: c.lat, lon: c.lon, size: 0.035, color: col, speed: 0.25 + 0.5 * a.heat });
      } else b.add(beam(c.lat, c.lon, h), { color: col, base: 0.3, taper: 1, width: 1.6 });
    }
    groups.hq.add(b.mesh(uniforms));
    if (lit.length) groups.hq.add(rings(lit, uniforms));
  }

  // the undersea cables and the exchanges, once: light runs down every cable in service, one
  // spark per ~2,500 km, each crossing that in about 3 seconds
  function setInfra(infra) {
    clear(groups.cables);
    clear(groups.exchanges);
    const c = new Ribbons();
    for (const cable of infra.cables) {
      if (cable.planned) continue;
      const col = lin(cable.color).map((v) => v * (cable.owner ? 1.4 : 1));
      for (const l of cable.lines) {
        const pts = l.map(([lon, lat]) => scale(unit(lat, lon), 1.0018));
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
        const pulses = Math.max(1, Math.round(len / 0.4));
        c.add(pts, { color: col, base: 0, width: cable.owner ? 1.6 : 1.2, pulses, seconds: pulses * 3, spark: cable.owner ? 0.45 : 0.25 });
      }
    }
    groups.cables.add(c.mesh(uniforms));
    const ix = new Ribbons();
    const gold = lin(infra.ixColor);
    for (const x of infra.exchanges) ix.add(beam(x.lat, x.lon, 0.02 + Math.sqrt(x.members) / 650), { color: gold, base: 0.9, taper: 1, width: 2.5, pulses: 1, seconds: 2.2 });
    groups.exchanges.add(ix.mesh(uniforms), rings(infra.exchanges.map((x) => ({ lat: x.lat, lon: x.lon, size: 0.03 + Math.sqrt(x.members) / 900, color: gold, speed: 0.25 })), uniforms));
  }

  // the session: arcs from each server's city home to you, packets on them (slower for slower
  // servers), a beam over each place (taller for more servers), and you
  let lastSession = '';
  function setSession(s) {
    const key = JSON.stringify(s);
    if (key === lastSession) return;
    lastSession = key;
    clear(groups.servers);
    clear(groups.programs);
    const sv = new Ribbons();
    const svRings = [];
    for (const p of s.servers) {
      const col = lin(p.color);
      if (s.home && !p.edge) {
        const pulses = 1 + Math.min(4, Math.round(Math.log2(1 + p.n)));
        sv.add(liftedArc(p, s.home), { color: col, base: 0.28, width: 2, pulses, seconds: (1.2 + (p.ms ?? 150) / 120) * pulses });
      }
      if (!p.edge) {
        sv.add(beam(p.lat, p.lon, 0.03 + 0.02 * Math.log2(1 + p.n)), { color: col, base: 1, taper: 1, width: 3, pulses: 1, seconds: 1.6 });
        svRings.push({ lat: p.lat, lon: p.lon, size: 0.05, color: col, speed: 0.5 });
      }
    }
    if (s.home) {
      sv.add(beam(s.home.lat, s.home.lon, 0.14), { color: [0.85, 1, 1], base: 1.2, taper: 1, width: 4, pulses: 2, seconds: 2 });
      svRings.push({ lat: s.home.lat, lon: s.home.lon, size: 0.1, color: CYAN, speed: 0.45 });
    }
    groups.servers.add(sv.mesh(uniforms));
    if (svRings.length) groups.servers.add(rings(svRings, uniforms));
    const pr = new Ribbons();
    const violet = lin(s.connColor);
    for (const p of s.programs) {
      const pulses = 1 + Math.min(4, Math.round(Math.log2(1 + p.n)));
      if (s.home) pr.add(liftedArc(p, s.home), { color: violet, base: 0.2, width: 1.6, pulses, seconds: 2.4 * pulses });
      pr.add(beam(p.lat, p.lon, 0.025 + 0.015 * Math.log2(1 + p.n)), { color: violet, base: 0.9, taper: 1, width: 2.5 });
    }
    if (pr.n) groups.programs.add(pr.mesh(uniforms), rings(s.programs.map((p) => ({ lat: p.lat, lon: p.lon, size: 0.04, color: violet, speed: 0.35 })), uniforms));
  }

  // the satellites: a point each, moved every frame; time can run faster (timeScale)
  let sat = null;
  let lastMove = 0;
  let timeScale = 1;
  let simMs = Date.now();
  function setSatellites(data) {
    clear(groups.satellites);
    chosen = null;
    const n = data.sats.length;
    const orbits = data.sats.map(orbit);
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const groupCols = data.groups.map((g) => lin(g.color));
    data.sats.forEach((s, i) => {
      const g = data.groups[s[0]];
      // Starlink's thousands as a faint shimmering shell, the few others brighter
      col.set(groupCols[s[0]].map((v) => v * (g.id === 'starlink' ? 0.3 : 1.1)), i * 3);
      size[i] = g.id === 'starlink' ? 1.4 : g.id === 'geo' ? 2.6 : 2.3;
    });
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
    const pts = new THREE.Points(
      geo,
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          uniform mat4 mvp; uniform float dpr; attribute vec3 color; attribute float size;
          varying vec3 vColor; varying vec3 vPos;
          void main() { gl_Position = mvp * vec4(position, 1.0); gl_PointSize = size * dpr; vColor = color; vPos = position; }`,
        fragmentShader: /* glsl */ `
          uniform float fade; varying vec3 vColor; varying vec3 vPos;
          ${HIDDEN}
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            if (d > 1.0) discard;
            gl_FragColor = vec4(vColor * (1.0 - d * d) * mix(1.0, 0.05, hidden(vPos)) * fade, 1.0);
          }`,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      })
    );
    pts.frustumCulled = false;
    groups.satellites.add(pts);
    sat = { data, orbits, pos, posAttr, radius: new Float32Array(n) };
    setupLasers(data);
    moveSatellites();
  }
  function moveSatellites() {
    if (!sat || !groups.satellites.visible) return;
    const th = gmst(simMs);
    for (let i = 0; i < sat.orbits.length; i++) sat.radius[i] = place(sat.orbits[i], simMs, th, sat.pos, i * 3);
    sat.posAttr.needsUpdate = true;
    moveLasers();
    traceOrbit();
  }

  // The orbit of the satellite clicked, traced round the planet in its constellation's colour,
  // with sparks running the way it travels and a marker on it. Traced where the orbit lies now:
  // the planet turns beneath it, so against the map it slowly swings round (as a real one does).
  const TRACE = 241;
  let chosen = null;
  function selectSatellite(i) {
    if (chosen) groups.satellites.remove(chosen.line, chosen.mark), chosen.line.geometry.dispose(), chosen.mark.geometry.dispose();
    chosen = null;
    if (i == null || !sat || !sat.orbits[i]) return;
    const color = lin(sat.data.groups[sat.data.sats[i][0]].color);
    const r = new Ribbons();
    const ring = Array.from({ length: TRACE }, (_, k) => unit(0, (k * 360) / (TRACE - 1)));
    const period = TAU / sat.orbits[i].dM; // s
    r.add(ring, { color: color.map((v) => v * 1.6), base: 0.5, width: 2.4, pulses: 4, seconds: Math.min(40, Math.max(14, period / 400)), spark: 0.9, phase: 0 });
    const line = r.mesh(uniforms);
    for (const k of ['position', 'other']) line.geometry.attributes[k].setUsage(THREE.DynamicDrawUsage);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    const mark = new THREE.Points(
      mg,
      new THREE.ShaderMaterial({
        uniforms: { ...uniforms, tint: { value: new THREE.Vector3(...color) } },
        vertexShader: /* glsl */ `
          uniform mat4 mvp; uniform float dpr; varying vec3 vPos;
          void main() { gl_Position = mvp * vec4(position, 1.0); gl_PointSize = 22.0 * dpr; vPos = position; }`,
        fragmentShader: /* glsl */ `
          uniform float fade; uniform float time; uniform vec3 tint; varying vec3 vPos;
          ${HIDDEN}
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            if (d > 1.0) discard;
            float ring = smoothstep(0.12, 0.0, abs(d - 0.55 - 0.3 * fract(time * 0.8))) * (1.0 - fract(time * 0.8));
            float core = exp(-d * d * 28.0) * 1.6;
            gl_FragColor = vec4((tint * ring + (tint + 0.4) * core) * mix(1.0, 0.15, hidden(vPos)) * fade, 1.0);
          }`,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      })
    );
    line.frustumCulled = mark.frustumCulled = false;
    groups.satellites.add(line, mark);
    chosen = { i, line, mark, period, pts: new Float32Array(TRACE * 3) };
    traceOrbit();
  }
  function traceOrbit() {
    if (!chosen) return;
    const { i, period, pts, line, mark } = chosen;
    const o = sat.orbits[i];
    const th = gmst(simMs);
    // one period back to now, in the frame of this moment: the last point is the satellite
    for (let k = 0; k < TRACE; k++) place(o, simMs - period * 1000 * (1 - k / (TRACE - 1)), th, pts, k * 3);
    const pos = line.geometry.attributes.position.array;
    const oth = line.geometry.attributes.other.array;
    for (let k = 0; k < TRACE; k++) {
      const n = k === TRACE - 1 ? k - 1 : k + 1;
      for (const v of [0, 1]) {
        pos.set(pts.subarray(k * 3, k * 3 + 3), (k * 2 + v) * 3);
        oth.set(pts.subarray(n * 3, n * 3 + 3), (k * 2 + v) * 3);
      }
    }
    line.geometry.attributes.position.needsUpdate = true;
    line.geometry.attributes.other.needsUpdate = true;
    mark.geometry.attributes.position.array.set(sat.pos.subarray(i * 3, i * 3 + 3));
    mark.geometry.attributes.position.needsUpdate = true;
  }

  // Starlink's laser links. SpaceX doesn't publish which satellites are linked, so these are
  // drawn the way the network is built: each satellite has four laser terminals, two to the
  // satellites ahead of and behind it in its own orbit, two to the orbits beside it. The
  // satellites in operating orbits (330–620 km up) are sorted into orbital planes (the same
  // tilt and the same turn of the orbit, the node, within a degree); in each plane every one is
  // linked to the next round it, and to the one in the next plane east nearest its place
  // round the orbit. The mesh is worked out again every 5 simulated minutes, and a link fades
  // out as its two ends drift too far apart for it.
  let laser = null;
  function setupLasers(data) {
    clear(groups.lasers);
    const star = [];
    data.sats.forEach((s, i) => data.groups[s[0]].id === 'starlink' && star.push(i));
    const cap = star.length * 2;
    const pos = new Float32Array(cap * 6);
    const lt = new Float32Array(cap * 2);
    const ph = new Float32Array(cap * 2);
    const la = new Float32Array(cap * 2);
    for (let k = 0; k < cap; k++) {
      lt[k * 2 + 1] = 1;
      ph[k * 2] = ph[k * 2 + 1] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    const laAttr = new THREE.BufferAttribute(la, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', posAttr);
    g.setAttribute('lt', new THREE.BufferAttribute(lt, 1));
    g.setAttribute('ph', new THREE.BufferAttribute(ph, 1));
    g.setAttribute('la', laAttr);
    g.setDrawRange(0, 0);
    const lines = new THREE.LineSegments(
      g,
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          uniform mat4 mvp; attribute float lt; attribute float ph; attribute float la;
          varying float vT; varying float vPh; varying float vA; varying vec3 vPos;
          void main() { gl_Position = mvp * vec4(position, 1.0); vT = lt; vPh = ph; vA = la; vPos = position; }`,
        fragmentShader: /* glsl */ `
          uniform float time; uniform float fade; varying float vT; varying float vPh; varying float vA; varying vec3 vPos;
          ${HIDDEN}
          void main() {
            // a faint web, with a spark running each link now and then
            float u = fract(time * 0.45 + vPh - vT * 0.3);
            float k = vA * (0.022 + 0.5 * exp(-u * 30.0));
            // thinner toward the planet's edge, where the links seen edge-on pile up
            float facing = dot(normalize(vPos), normalize(eye - vPos));
            k *= smoothstep(0.0, 0.55, facing) * (1.0 - hidden(vPos));
            gl_FragColor = vec4(vec3(1.0, 0.12, 0.38) * k * fade, 1.0);
          }`,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      })
    );
    lines.frustumCulled = false;
    groups.lasers.add(lines);
    laser = { star, pairs: new Uint32Array(cap * 2), n: 0, pos, posAttr, la, laAttr, geo: g, builtAt: -Infinity };
  }
  const wrap = (a) => ((a % TAU) + TAU) % TAU;
  function buildLasers() {
    const t = simMs;
    const byTilt = new Map();
    for (const i of laser.star) {
      const alt = sat.radius[i] - R_GLOBE;
      if (!(alt > 330 && alt < 620)) continue; // still climbing, or coming down
      const o = sat.orbits[i];
      const dt = (t - o.epoch) / 1000;
      const tilt = Math.round(Math.acos(o.cosI) / D);
      const node = wrap(o.raan + o.dRaan * dt);
      const along = wrap(o.argp + o.dArgp * dt + o.m0 + o.dM * dt); // place round the orbit (they're near circular)
      if (!byTilt.has(tilt)) byTilt.set(tilt, []);
      byTilt.get(tilt).push({ i, node, along });
    }
    const pairs = laser.pairs;
    let n = 0;
    const link = (a, b) => {
      if (n * 2 + 1 < pairs.length) (pairs[n * 2] = a), (pairs[n * 2 + 1] = b), n++;
    };
    const gap = (a, b) => Math.abs(((b - a + Math.PI * 3) % TAU) - Math.PI);
    for (const sats of byTilt.values()) {
      // planes: runs of nodes less than a degree apart
      sats.sort((a, b) => a.node - b.node);
      const planes = [];
      for (const s of sats) {
        const p = planes[planes.length - 1];
        if (p && s.node - p[p.length - 1].node < 1 * D) p.push(s);
        else planes.push([s]);
      }
      if (planes.length > 1 && planes[0][0].node + TAU - planes[planes.length - 1].at?.(-1).node < 1 * D) planes[0].unshift(...planes.pop());
      for (const p of planes) p.sort((a, b) => a.along - b.along);
      planes.forEach((p, pi) => {
        if (p.length < 2) return;
        // round the plane
        for (let k = 0; k < p.length; k++) {
          const a = p[k], b = p[(k + 1) % p.length];
          if (a !== b && gap(a.along, b.along) < 0.7) link(a.i, b.i);
        }
        // to the next plane east, if it's a neighbour (within 12° of node)
        const q = planes[(pi + 1) % planes.length];
        if (q === p || q.length < 2 || gap(p[0].node, q[0].node) > 12 * D) return;
        for (const a of p) {
          let lo = 0, hi = q.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (q[mid].along < a.along) lo = mid + 1;
            else hi = mid;
          }
          const c1 = q[lo % q.length], c2 = q[(lo - 1 + q.length) % q.length];
          const b = gap(a.along, c1.along) < gap(a.along, c2.along) ? c1 : c2;
          if (gap(a.along, b.along) < 0.35) link(a.i, b.i);
        }
      });
    }
    laser.n = n;
    laser.builtAt = t;
    laser.geo.setDrawRange(0, n * 2);
  }
  function moveLasers() {
    if (!laser || !groups.lasers.visible) return;
    if (Math.abs(simMs - laser.builtAt) > 300000) buildLasers();
    const { pairs, pos, la } = laser;
    const sp = sat.pos;
    for (let k = 0; k < laser.n; k++) {
      const a = pairs[k * 2] * 3, b = pairs[k * 2 + 1] * 3;
      pos[k * 6] = sp[a], pos[k * 6 + 1] = sp[a + 1], pos[k * 6 + 2] = sp[a + 2];
      pos[k * 6 + 3] = sp[b], pos[k * 6 + 4] = sp[b + 1], pos[k * 6 + 5] = sp[b + 2];
      // up to ~2,600 km a link holds; it fades out from there to ~3,200 km
      const d = Math.hypot(sp[a] - sp[b], sp[a + 1] - sp[b + 1], sp[a + 2] - sp[b + 2]);
      la[k * 2] = la[k * 2 + 1] = Math.min(1, Math.max(0, (0.5 - d) / 0.09));
    }
    laser.posAttr.needsUpdate = true;
    laser.laAttr.needsUpdate = true;
  }
  // the satellite nearest a point of the canvas (CSS px), within a few pixels, on the near side
  function pickSatellite(x, y) {
    if (!sat || !groups.satellites.visible || uniforms.fade.value < 0.3) return null;
    const r = canvas.getBoundingClientRect();
    const m = uniforms.mvp.value.elements;
    const e = uniforms.eye.value;
    let best = null;
    let bestD = 7 * 7;
    for (let i = 0; i < sat.orbits.length; i++) {
      const px = sat.pos[i * 3], py = sat.pos[i * 3 + 1], pz = sat.pos[i * 3 + 2];
      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (!(w > 0)) continue; // behind the camera (or no position)
      const sx = r.left + (((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) / 2) * r.width;
      const sy = r.top + ((1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) / 2) * r.height;
      const d2 = (sx - x) ** 2 + (sy - y) ** 2;
      if (d2 >= bestD) continue;
      // hidden behind the planet?
      const dx = px - e.x, dy = py - e.y, dz = pz - e.z;
      const a = dx * dx + dy * dy + dz * dz, b = e.x * dx + e.y * dy + e.z * dz, c = e.x * e.x + e.y * e.y + e.z * e.z - 1;
      const disc = b * b - a * c;
      if (disc > 0) {
        const s = (-b - Math.sqrt(disc)) / a;
        if (s > 0 && s < 0.995) continue;
      }
      bestD = d2;
      best = i;
    }
    if (best == null) return null;
    const s = sat.data.sats[best];
    const g = sat.data.groups[s[0]];
    const p = sat.pos.subarray(best * 3, best * 3 + 3);
    return {
      index: best,
      name: s[1], norad: s[2], intl: s[3], epoch: s[4], group: g.name, operator: g.operator, color: g.color,
      altKm: sat.radius[best] - R_GLOBE,
      inclination: s[7],
      periodMin: 1440 / s[5],
      lat: (Math.asin(p[1] / Math.hypot(p[0], p[1], p[2])) / D),
      lon: (Math.atan2(p[0], p[2]) / D),
      at: simMs,
    };
  }

  function setShow(show) {
    for (const k of Object.keys(groups)) groups[k].visible = !!show[k];
    groups.lasers.visible = !!(show.lasers && show.satellites); // links between satellites need the satellites
    moveSatellites();
  }

  // the map's camera, as globe.js reads it each frame
  let have = false;
  function setCamera(c) {
    uniforms.mvp.value.fromArray(c.mvp);
    uniforms.eye.value.fromArray(c.eye);
    uniforms.zs.value = Math.min(1, Math.max(0.04, 2 ** (1.4 - c.zoom)));
    target = c.fade;
    have = true;
  }

  let w = 0, h = 0;
  function resize() {
    const r = canvas.getBoundingClientRect();
    if (r.width === w && r.height === h) return;
    w = r.width;
    h = r.height;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    uniforms.half_.value.set((w * dpr) / 2, (h * dpr) / 2);
  }

  let running = true;
  let target = 0;
  let frames = 0;
  const t0 = performance.now();
  let last = t0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (!running || !have) return;
    resize();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t = (now - t0) / 1000;
    uniforms.time.value = t;
    simMs += dt * 1000 * timeScale;
    if (timeScale === 1) simMs += (Date.now() - simMs) * 0.05; // at ×1, back to the clock
    // in real time a satellite creeps well under a pixel a second: 5 moves a second will do
    if (timeScale > 1 || now - lastMove > 200) (lastMove = now), moveSatellites();
    uniforms.fade.value += (target - uniforms.fade.value) * (1 - Math.exp(-6 * dt));
    uniforms.scanY.value = Math.sin(t * 0.22) * 1.02;
    cyber.uniforms.time.value = t;
    composer.render(dt);
    frames++;
  }
  requestAnimationFrame(loop);

  return {
    setInfra,
    setSession,
    setShow,
    setCamera,
    setSatellites,
    pickSatellite,
    selectSatellite,
    setCompanies,
    get traced() {
      return chosen ? chosen.i : null;
    },
    set timeScale(v) {
      timeScale = v;
    },
    get satellites() {
      return sat ? sat.orbits.length : 0;
    },
    get lasers() {
      if (!laser) return 0;
      let lit = 0;
      for (let k = 0; k < laser.n; k++) if (laser.la[k * 2] > 0.5) lit++;
      return { links: laser.n, lit };
    },
    setGlitch: (a) => (cyber.uniforms.amount.value = Math.max(0, Math.min(1, a))),
    set running(v) {
      running = v;
    },
    get frames() {
      return frames;
    },
    // for tests: what's in the scene and whether every shader compiled
    info: () => ({
      groups: Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, g.children.length + (g.visible ? '' : ' hidden')])),
      always: always.children.length,
      calls: renderer.info.render.calls,
      programs: renderer.info.programs.map((p) => (p.diagnostics && !p.diagnostics.runnable ? (p.diagnostics.vertexShader.log + ' | ' + p.diagnostics.fragmentShader.log + ' | ' + p.diagnostics.programLog).slice(0, 400) : 'ok')),
    }),
  };
}
