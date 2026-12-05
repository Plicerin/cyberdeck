// The gizmo: a solid metal pyramid floating in the lower-left corner, the deck's toolkit.
// Each of its four faces carries an etched, glowing symbol for one set of tools; turn it to
// bring a face round (Z / X, drag, or the wheel) and open that face's panel (Tab, or click
// the face that's toward you). Its own small WebGL view, separate from the city.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const A = 1; // half the base width
const H = 1.5; // full height
const CUT = 0.76; // the body stops here; the capstone floats above
const R = 1 - CUT; // top width / base width of a face
const TW = 1024; // face texture, in the face's own proportions
const TH = Math.round((TW * Math.hypot(H * CUT, A * CUT)) / (2 * A));

// ---------------------------------------------------------------- symbols (drawn on canvas)
// Each is drawn centred on (0, 0) in a box about 2s across, with the current stroke style.
const GLYPHS = {
  // a mast sending out rings: live data feeds
  feeds(g, s) {
    g.beginPath();
    g.arc(0, s * 0.18, s * 0.12, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.moveTo(0, s * 0.3);
    g.lineTo(-s * 0.22, s * 0.95);
    g.moveTo(0, s * 0.3);
    g.lineTo(s * 0.22, s * 0.95);
    g.moveTo(-s * 0.13, s * 0.66);
    g.lineTo(s * 0.13, s * 0.66);
    g.stroke();
    for (const r of [0.42, 0.66, 0.9]) {
      for (const side of [-1, 1]) {
        g.beginPath();
        g.arc(0, s * 0.18, s * r, side < 0 ? Math.PI * 0.78 : -Math.PI * 0.22, side < 0 ? Math.PI * 1.22 : Math.PI * 0.22);
        g.stroke();
      }
    }
  },
  // a framed stack of lines: the request log
  log(g, s) {
    g.strokeRect(-s * 0.78, -s * 0.82, s * 1.56, s * 1.64);
    g.beginPath();
    g.moveTo(-s * 0.78, -s * 0.5);
    g.lineTo(s * 0.78, -s * 0.5);
    g.stroke();
    const lens = [0.95, 0.6, 0.82, 0.45, 0.75, 0.55];
    lens.forEach((l, i) => g.fillRect(-s * 0.58, -s * 0.32 + i * s * 0.2, s * 1.16 * l, s * 0.08));
    g.beginPath();
    g.arc(-s * 0.58, -s * 0.66, s * 0.05, 0, Math.PI * 2);
    g.arc(-s * 0.42, -s * 0.66, s * 0.05, 0, Math.PI * 2);
    g.fill();
  },
  // rings, cross-hairs and a sweep: the readouts
  scan(g, s) {
    for (const r of [0.9, 0.55]) {
      g.beginPath();
      g.arc(0, 0, s * r, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, s * 0.9, -Math.PI * 0.5, -Math.PI * 0.18);
    g.closePath();
    g.globalAlpha *= 0.45;
    g.fill();
    g.globalAlpha /= 0.45;
    g.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      g.moveTo(Math.cos(a) * s * 0.98, Math.sin(a) * s * 0.98);
      g.lineTo(Math.cos(a) * s * 0.7, Math.sin(a) * s * 0.7);
    }
    g.stroke();
    g.beginPath();
    g.arc(0, 0, s * 0.14, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(s * 0.38, -s * 0.52, s * 0.07, 0, Math.PI * 2);
    g.fill();
  },
  // a cog around a hex key: tools
  tools(g, s) {
    const teeth = 10;
    g.beginPath();
    for (let i = 0; i < teeth * 4; i++) {
      const a = (i / (teeth * 4)) * Math.PI * 2;
      const r = s * (i % 4 < 2 ? 0.9 : 0.7);
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.stroke();
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      g.lineTo(Math.cos(a) * s * 0.36, Math.sin(a) * s * 0.36);
    }
    g.closePath();
    g.stroke();
    g.beginPath();
    g.arc(0, 0, s * 0.12, 0, Math.PI * 2);
    g.fill();
  },
};

// small machined marks along a face's edges, different on each face
function runes(g, seed, color) {
  let x = seed * 9301 + 49297;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  g.fillStyle = color;
  for (let i = 0; i < 9; i++) {
    const cx = TW * (0.2 + i * 0.075);
    const cy = TH * 0.8;
    const k = Math.floor(rnd() * 4);
    g.beginPath();
    if (k === 0) g.rect(cx - 7, cy - 7, 14, 14);
    else if (k === 1) (g.moveTo(cx, cy - 9), g.lineTo(cx + 9, cy + 7), g.lineTo(cx - 9, cy + 7));
    else if (k === 2) g.arc(cx, cy, 7, 0, Math.PI * 2);
    else (g.rect(cx - 9, cy - 2, 18, 4), g.rect(cx - 2, cy - 9, 4, 18));
    g.fill();
  }
}

// a face: the metal (colour map) and what glows (emissive map), in the face's trapezoid
function faceTextures(face, i) {
  const trap = (g, inset = 0) => {
    const k = inset;
    g.beginPath();
    g.moveTo(TW * (0.5 - R / 2) + k * 0.6, k);
    g.lineTo(TW * (0.5 + R / 2) - k * 0.6, k);
    g.lineTo(TW - k * 1.4, TH - k);
    g.lineTo(k * 1.4, TH - k);
    g.closePath();
  };
  const make = (glow) => {
    const c = document.createElement('canvas');
    c.width = TW;
    c.height = TH;
    const g = c.getContext('2d');
    if (!glow) {
      // brushed dark metal
      const grad = g.createLinearGradient(0, 0, 0, TH);
      grad.addColorStop(0, '#3a4652');
      grad.addColorStop(1, '#151c23');
      g.fillStyle = grad;
      g.fillRect(0, 0, TW, TH);
      for (let y = 0; y < TH; y += 3) {
        g.fillStyle = `rgba(255,255,255,${0.015 + 0.02 * Math.abs(Math.sin(y * 0.37 + i))})`;
        g.fillRect(0, y, TW, 1);
      }
    } else {
      g.fillStyle = '#000';
      g.fillRect(0, 0, TW, TH);
    }
    const col = glow ? face.color : 'rgba(10, 14, 18, 0.9)';
    // an engraved border and circuit traces
    g.lineWidth = 6;
    g.strokeStyle = glow ? face.color : 'rgba(0,0,0,0.55)';
    g.globalAlpha = glow ? 0.55 : 1;
    trap(g, 26);
    g.stroke();
    g.globalAlpha = glow ? 0.28 : 0.6;
    g.lineWidth = 3;
    for (let k = 0; k < 6; k++) {
      const y = TH * (0.3 + k * 0.09);
      const half = TW * (R + (1 - R) * (y / TH)) * 0.5 - 70;
      g.beginPath();
      g.moveTo(TW / 2 - half, y);
      g.lineTo(TW / 2 - half + 40 + k * 14, y);
      g.lineTo(TW / 2 - half + 60 + k * 14, y + 18);
      g.moveTo(TW / 2 + half, y);
      g.lineTo(TW / 2 + half - 40 - k * 14, y);
      g.lineTo(TW / 2 + half - 60 - k * 14, y + 18);
      g.stroke();
    }
    g.globalAlpha = 1;
    // the symbol, cut into a recessed disc
    const cx = TW / 2;
    const cy = TH * 0.5;
    const s = TH * 0.2;
    if (!glow) {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.beginPath();
      g.arc(cx, cy, s * 1.32, 0, Math.PI * 2);
      g.fill();
    } else {
      const halo = g.createRadialGradient(cx, cy, s * 0.3, cx, cy, s * 1.5);
      halo.addColorStop(0, face.color + '33');
      halo.addColorStop(1, '#0000');
      g.fillStyle = halo;
      g.fillRect(cx - s * 1.6, cy - s * 1.6, s * 3.2, s * 3.2);
    }
    g.save();
    g.translate(cx, cy);
    g.strokeStyle = g.fillStyle = col;
    g.lineWidth = s * 0.085;
    g.lineCap = g.lineJoin = 'round';
    if (glow) (g.shadowColor = face.color), (g.shadowBlur = 18);
    GLYPHS[face.glyph](g, s);
    g.restore();
    // the face's name
    g.font = `bold ${Math.round(TH * 0.075)}px Consolas, "Cascadia Mono", monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = col;
    if (glow) (g.shadowColor = face.color), (g.shadowBlur = 10);
    g.fillText(face.label.split('').join(' '), cx, TH * 0.9);
    g.shadowBlur = 0;
    runes(g, i + 3, glow ? face.color + 'aa' : 'rgba(0,0,0,0.5)');
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { map: make(false), emissiveMap: make(true) };
}

// one face of the body: a trapezoid from the base edge up to the cut, textured in place
function faceGeometry() {
  const bl = new THREE.Vector3(-A, 0, A);
  const br = new THREE.Vector3(A, 0, A);
  const tr = new THREE.Vector3(A * R, H * CUT, A * R);
  const tl = new THREE.Vector3(-A * R, H * CUT, A * R);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...bl.toArray(), ...br.toArray(), ...tr.toArray(), ...bl.toArray(), ...tr.toArray(), ...tl.toArray()], 3));
  const u0 = 0.5 - R / 2;
  const u1 = 0.5 + R / 2;
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, u1, 1, 0, 0, u1, 1, u0, 1], 2));
  g.computeVertexNormals();
  return g;
}

export function createGizmo({ canvas, faces, onOpen, onTurn }) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  camera.position.set(0, 1.7, 6.3);
  camera.lookAt(0, 0.5, 0);
  scene.add(new THREE.AmbientLight(0x88aacc, 0.35));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(2.5, 4, 5);
  scene.add(key);
  const rim = new THREE.PointLight(0x55ffff, 18, 12);
  rim.position.set(-2.4, 2.2, -2);
  scene.add(rim);

  const spin = new THREE.Group(); // turns to bring a face round
  const body = new THREE.Group(); // bobs and leans toward you
  body.add(spin);
  scene.add(body);
  body.rotation.x = 0.1;

  const faceGeo = faceGeometry();
  const meshes = faces.map((f, i) => {
    const tex = faceTextures(f, i);
    const mat = new THREE.MeshStandardMaterial({ map: tex.map, emissiveMap: tex.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0.5, metalness: 0.75, roughness: 0.32 });
    const m = new THREE.Mesh(faceGeo, mat);
    m.rotation.y = (i * Math.PI) / 2; // face i points out along its own side
    m.userData.face = i;
    spin.add(m);
    return m;
  });
  // the base and the flat top of the body
  const plate = (y, w, up) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, w * 2), new THREE.MeshStandardMaterial({ color: 0x10171d, metalness: 0.8, roughness: 0.4 }));
    m.rotation.x = up ? -Math.PI / 2 : Math.PI / 2;
    m.position.y = y;
    spin.add(m);
  };
  plate(0, A, false);
  plate(H * CUT, A * R, true);
  // lit edges along the corners
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0x9ffcff });
  const rod = (p, q, r = 0.018) => {
    const d = new THREE.Vector3().subVectors(q, p);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 6), edgeMat);
    m.position.copy(p).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    spin.add(m);
  };
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const c = (r, y) => new THREE.Vector3(Math.sin(a) * r * Math.SQRT2, y, Math.cos(a) * r * Math.SQRT2);
    const b = (i + 1) % 4;
    const a2 = (b * Math.PI) / 2 + Math.PI / 4;
    const c2 = (r, y) => new THREE.Vector3(Math.sin(a2) * r * Math.SQRT2, y, Math.cos(a2) * r * Math.SQRT2);
    rod(c(A, 0), c(A * R, H * CUT));
    rod(c(A, 0), c2(A, 0), 0.014);
    rod(c(A * R, H * CUT), c2(A * R, H * CUT), 0.012);
  }
  // the capstone, floating and turning on its own
  const capH = H * (1 - CUT);
  const cap = new THREE.Mesh(
    new THREE.ConeGeometry(A * R * Math.SQRT2, capH, 4, 1).rotateY(Math.PI / 4).translate(0, capH / 2, 0),
    new THREE.MeshStandardMaterial({ color: 0x9ffcff, emissive: 0x2fd6c4, emissiveIntensity: 0.9, metalness: 0.3, roughness: 0.2, flatShading: true })
  );
  cap.position.y = H * CUT + 0.1;
  body.add(cap);
  // a glowing ring it floats over
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.025, 8, 64), new THREE.MeshBasicMaterial({ color: 0x2fd6c4, transparent: true, opacity: 0.7 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.22;
  scene.add(ring);
  const ticks = new THREE.Group();
  for (let i = 0; i < 24; i++) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.01, i % 6 ? 0.08 : 0.18), new THREE.MeshBasicMaterial({ color: i % 6 ? 0x1d8f86 : 0x9ffcff }));
    const a = (i / 24) * Math.PI * 2;
    t.position.set(Math.sin(a) * 1.6, -0.22, Math.cos(a) * 1.6);
    t.rotation.y = a;
    ticks.add(t);
  }
  scene.add(ticks);

  // ---------------------------------------------------------------- state and input
  let facing = 0; // the face toward you
  let yaw = 0; // shown rotation
  let drag = null;
  let open = false;
  let hover = -1;
  const n = faces.length;
  const targetYaw = () => (-facing * Math.PI) / 2;
  const wrap = (i) => ((i % n) + n) % n;
  const turn = (k) => {
    facing = wrap(facing + k);
    onTurn && onTurn(facing, open);
  };
  const setOpen = (on) => {
    open = on;
    onOpen && onOpen(open ? facing : -1);
  };
  const ray = new THREE.Raycaster();
  const pick = (e) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObjects([...meshes, cap], false)[0];
    return hit ? (hit.object === cap ? 'cap' : hit.object.userData.face) : null;
  };
  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, yaw, moved: false };
    canvas.setPointerCapture(e.pointerId);
    e.stopPropagation();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 4) drag.moved = true;
      if (drag.moved) yaw = drag.yaw + dx * 0.012;
      return;
    }
    const h = pick(e);
    hover = typeof h === 'number' ? h : -1;
    canvas.style.cursor = h === null ? 'default' : 'pointer';
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.moved) {
      // settle on the face nearest to where it was let go
      facing = wrap(Math.round(-yaw / (Math.PI / 2)));
      onTurn && onTurn(facing, open);
      if (open) onOpen && onOpen(facing);
      return;
    }
    const h = pick(e);
    if (h === 'cap') return setOpen(false);
    if (typeof h !== 'number') return;
    if (h === facing) return setOpen(!open);
    // a side face: bring it round, the short way, and open it
    const k = wrap(h - facing) === 3 ? -1 : wrap(h - facing);
    turn(k);
    setOpen(true);
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    turn(e.deltaY > 0 ? 1 : -1);
    if (open) onOpen && onOpen(facing);
  }, { passive: false });

  // ---------------------------------------------------------------- animation
  const capTint = new THREE.Color();
  let last = performance.now();
  let t = 0;
  const size = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  };
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    size();
    // ease toward the chosen face, the short way round
    if (!drag) {
      let goal = targetYaw();
      while (goal - yaw > Math.PI) goal -= Math.PI * 2;
      while (goal - yaw < -Math.PI) goal += Math.PI * 2;
      yaw += (goal - yaw) * Math.min(1, dt * 7);
    }
    spin.rotation.y = yaw + 0.38 + Math.sin(t * 0.45) * 0.1; // three-quarter view, gently swaying
    body.position.y = Math.sin(t * 1.3) * 0.04;
    cap.rotation.y += dt * (open ? 1.6 : 0.5);
    capTint.set(faces[facing].color);
    cap.material.emissive.lerp(capTint, Math.min(1, dt * 4));
    cap.material.color.lerp(capTint, Math.min(1, dt * 4));
    cap.position.y = H * CUT + 0.1 + Math.sin(t * 2.1) * 0.03 + (open ? 0.08 : 0);
    ring.rotation.z += dt * 0.15;
    ticks.rotation.y -= dt * 0.1;
    meshes.forEach((m, i) => {
      const want = i === facing ? (open ? 1.9 : 1.25) : i === hover ? 0.9 : 0.4;
      m.material.emissiveIntensity += (want - m.material.emissiveIntensity) * Math.min(1, dt * 6);
    });
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  return {
    turn: (k) => (turn(k), open && onOpen && onOpen(facing)),
    toggle: () => setOpen(!open),
    open: (i) => {
      if (i != null) facing = wrap(i);
      setOpen(true);
    },
    close: () => setOpen(false),
    get facing() {
      return facing;
    },
    get isOpen() {
      return open;
    },
  };
}
