// Turns one page's extracted structure into a "district" of the data city.
//
//   core tower      one stacked floor per heading (the page's sectors)
//   data blocks     paragraphs orbiting the floor of the section they belong to
//   buildings       same-site links, laid out on a spiral around the core
//   uplink pylons   off-site links, one pylon per domain, one node per link
//   image panels    the page's images, hovering over the district
//   ICE             a red lattice whose strength = number of third-party hosts
import * as THREE from 'three';
import { labelSprite } from './text.js';

const GOLD = Math.PI * (3 - Math.sqrt(5));
const UP = new THREE.Vector3(0, 1, 0);
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitEdges = new THREE.EdgesGeometry(unitBox);
const octa = new THREE.OctahedronGeometry(1);
const SHARED = new Set([unitBox, unitEdges, octa]);

// Aspect ratios the user set by hand, per image URL; kept between sessions.
const ASPECT_KEY = 'cyberdeck.imageAspect';
const aspectOverrides = (() => {
  try {
    return JSON.parse(localStorage.getItem(ASPECT_KEY)) || {};
  } catch {
    return {};
  }
})();
export const imageAspect = (src) => aspectOverrides[src] || 0;
// forget: the shapes are kept per image address, so they say which pages you visited
export function forgetImageAspects() {
  const n = Object.keys(aspectOverrides).length;
  for (const k of Object.keys(aspectOverrides)) delete aspectOverrides[k];
  try {
    localStorage.removeItem(ASPECT_KEY);
  } catch {}
  return n;
}
export function setImageAspect(src, aspect) {
  if (aspect) aspectOverrides[src] = Math.min(6, Math.max(1 / 6, aspect));
  else delete aspectOverrides[src];
  try {
    localStorage.setItem(ASPECT_KEY, JSON.stringify(aspectOverrides));
  } catch {}
  return aspectOverrides[src] || 0;
}

export function hostHue(host) {
  let h = 7;
  for (const ch of host) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (h % 360) / 360;
}
const hsl = (h, s, l) => new THREE.Color().setHSL(((h % 1) + 1) % 1, s, l);
const cssOf = (c) => '#' + c.getHexString();

function shortPath(href) {
  try {
    const u = new URL(href);
    const p = decodeURIComponent(u.pathname).replace(/\/$/, '');
    return p.split('/').pop().replace(/[_-]+/g, ' ') || u.hostname;
  } catch {
    return href;
  }
}

function lineSegments(positions, colors, opacity = 1) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.LineSegments(
    g,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: opacity < 1, opacity, fog: true })
  );
}

// Box edges for many boxes merged into one draw call.
function mergedBoxEdges(boxes) {
  const src = unitEdges.attributes.position.array;
  const n = src.length / 3;
  const pos = [];
  const col = [];
  for (const b of boxes) {
    for (let v = 0; v < n; v++) {
      pos.push(src[v * 3] * b.scale.x + b.pos.x, src[v * 3 + 1] * b.scale.y + b.pos.y, src[v * 3 + 2] * b.scale.z + b.pos.z);
      col.push(b.color.r, b.color.g, b.color.b);
    }
  }
  return lineSegments(pos, col);
}

function ring(radius, color, opacity, segments = 128) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0.2, Math.sin(a) * radius));
  }
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity, fog: true })
  );
}

export function buildDistrict(data, origin, { loadImage }) {
  const hue = hostHue(data.host);
  const group = new THREE.Group();
  group.position.copy(origin);
  const targets = [];
  const labels = []; // lazily created sprites: { pos, text, size, color, sprite, always }
  const anims = [];
  const m4 = new THREE.Matrix4();
  const q0 = new THREE.Quaternion();
  const district = { data, origin: origin.clone(), group, targets, hue };

  // ---- ground
  const base = hsl(hue, 0.9, 0.5);
  group.add(ring(100, base, 0.6), ring(300, base, 0.35), ring(345, hsl(hue + 0.45, 0.9, 0.55), 0.25));
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(300, 96),
    new THREE.MeshBasicMaterial({ color: base, transparent: true, opacity: 0.045, depthWrite: false, fog: true })
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.1;
  group.add(disc);

  // ---- core tower: one floor per heading
  const heads = (data.headings.length ? data.headings : [{ level: 1, text: data.title }]).slice(0, 24);
  const floors = [];
  let y = 0;
  heads.forEach((h, i) => {
    const fh = h.level === 1 ? 16 : h.level === 2 ? 12 : 9;
    const w = 64 * (1 - (0.45 * i) / Math.max(1, heads.length - 1)) * (h.level === 3 ? 0.88 : 1);
    const c = hsl(hue + i * 0.012, 0.9, 0.55);
    const fill = new THREE.Mesh(
      unitBox,
      new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.14, depthWrite: false, fog: true })
    );
    fill.scale.set(w, fh * 0.82, w);
    fill.position.y = y + fh / 2;
    const edges = new THREE.LineSegments(unitEdges, new THREE.LineBasicMaterial({ color: c.clone().offsetHSL(0, 0, 0.18), fog: true }));
    edges.scale.copy(fill.scale);
    edges.position.copy(fill.position);
    group.add(fill, edges);
    const floor = { ...h, index: i, y: y + fh / 2, w, h: fh, fill, color: c, hot: false };
    fill.userData = { kind: 'heading', item: floor, district };
    targets.push(fill);
    floors.push(floor);
    labels.push({ pos: new THREE.Vector3(0, y + fh / 2, 0), text: h.text, size: 4.2, color: cssOf(c.clone().offsetHSL(0, 0, 0.2)) });
    y += fh;
  });
  const H = y;
  district.H = H;
  labels.push({ pos: new THREE.Vector3(0, H + 22, 0), text: data.title, size: 13, color: '#ffffff', always: true, maxChars: 40 });
  anims.push((t) => {
    for (const f of floors) {
      f.fill.material.opacity = f.hot ? 0.5 : 0.1 + 0.1 * Math.max(0, Math.sin(t * 2.2 - f.index * 0.45));
    }
  });

  // ---- data blocks: paragraphs orbiting their section's floor
  const blocks = data.blocks.slice(0, 90);
  if (blocks.length) {
    const im = new THREE.InstancedMesh(
      unitBox,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, fog: true }),
      blocks.length
    );
    const perFloor = new Map();
    const items = blocks.map((b, i) => {
      const f = Math.max(0, Math.min(floors.length - 1, b.section));
      const k = perFloor.get(f) || 0;
      perFloor.set(f, k + 1);
      im.setColorAt(i, hsl(hue + 0.5 + (i % 5) * 0.03, 0.5, 0.62 + (i % 3) * 0.08));
      const heading = b.section >= 0 ? data.headings[b.section]?.text : '';
      return { ...b, floor: f, k, heading, size: 2.6 + Math.min(5, b.text.length / 200), hot: false, local: new THREE.Vector3() };
    });
    const p = new THREE.Vector3();
    const qq = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3();
    anims.push((t) => {
      items.forEach((b, i) => {
        const f = floors[b.floor];
        const lane = b.k % 3;
        const r = f.w * 0.71 + 12 + lane * 9;
        const a = b.k * GOLD + t * (0.12 + lane * 0.05) * (lane % 2 ? -1 : 1);
        p.set(Math.cos(a) * r, f.y + ((b.k % 5) - 2) * 1.6, Math.sin(a) * r);
        b.local.copy(p);
        e.set(t * 0.7 + i, t * 0.5 + i * 0.3, 0);
        qq.setFromEuler(e);
        s.setScalar(b.size * (b.hot ? 1.7 : 1));
        m4.compose(p, qq, s);
        im.setMatrixAt(i, m4);
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
    });
    im.userData = { kind: 'block', items, district };
    group.add(im);
    targets.push(im);
  }

  // ---- buildings: same-site links on a spiral, with data lines back to the core
  const ints = data.internal;
  if (ints.length) {
    const N = ints.length;
    const im = new THREE.InstancedMesh(
      unitBox,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.26, depthWrite: false, fog: true }),
      N
    );
    const boxes = [];
    const linePos = [];
    const lineCol = [];
    const items = ints.map((l, i) => {
      const a = i * GOLD;
      const r = 118 + 172 * Math.sqrt((i + 0.5) / N);
      const h = 16 + Math.min(60, (l.text || 'x').length * 1.4) + Math.min(l.count, 5) * 5;
      const w = l.inMain ? 12 : 8;
      const pos = new THREE.Vector3(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      const c = hsl(hue + (((i * 7) % 11) - 5) * 0.014, 0.85, l.inMain ? 0.58 : 0.4);
      m4.compose(pos, q0, new THREE.Vector3(w, h, w));
      im.setMatrixAt(i, m4);
      im.setColorAt(i, c);
      boxes.push({ pos, scale: new THREE.Vector3(w, h, w), color: c.clone().offsetHSL(0, 0, 0.18) });
      linePos.push(0, 0.4, 0, pos.x, 0.4, pos.z);
      lineCol.push(base.r * 0.25, base.g * 0.25, base.b * 0.25, c.r, c.g, c.b);
      labels.push({ pos: new THREE.Vector3(pos.x, h + 6, pos.z), text: l.text || shortPath(l.href), size: 3.6, color: cssOf(c.clone().offsetHSL(0, 0, 0.25)) });
      return { ...l, local: new THREE.Vector3(pos.x, h * 0.6, pos.z), color: c };
    });
    im.userData = { kind: 'link', items, district };
    group.add(im, mergedBoxEdges(boxes), lineSegments(linePos, lineCol, 0.5));
    targets.push(im);

    // packets streaming from the core out to the buildings
    const pts = new Float32Array(N * 3);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const packets = new THREE.Points(
      pg,
      new THREE.PointsMaterial({ color: hsl(hue, 0.6, 0.85), size: 2.4, transparent: true, opacity: 0.9, fog: true })
    );
    group.add(packets);
    anims.push((t) => {
      items.forEach((it, i) => {
        const f = (t * 0.25 + i * 0.137) % 1;
        pts[i * 3] = it.local.x * f;
        pts[i * 3 + 1] = 0.8;
        pts[i * 3 + 2] = it.local.z * f;
      });
      pg.attributes.position.needsUpdate = true;
    });
  }

  // ---- uplink pylons: off-site links grouped by domain
  const byDomain = new Map();
  for (const l of data.external) {
    if (!byDomain.has(l.host)) byDomain.set(l.host, []);
    byDomain.get(l.host).push(l);
  }
  const domains = [...byDomain.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 24);
  if (domains.length) {
    const nodeItems = [];
    const linePos = [];
    const lineCol = [];
    domains.forEach(([dom, ls], j) => {
      const a = (j / domains.length) * Math.PI * 2 + 0.3;
      const r = 352 + (j % 2) * 26;
      const n = Math.min(ls.length, 10);
      const top = 30 + n * 16;
      const c = hsl(0.83 + (j % 6) * 0.025, 0.9, 0.6);
      linePos.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(a) * r, top, Math.sin(a) * r);
      lineCol.push(c.r * 0.3, c.g * 0.3, c.b * 0.3, c.r, c.g, c.b);
      ls.slice(0, n).forEach((l, k) => {
        nodeItems.push({ ...l, external: true, domain: dom, local: new THREE.Vector3(Math.cos(a) * r, 22 + k * 16, Math.sin(a) * r), color: c });
      });
      labels.push({ pos: new THREE.Vector3(Math.cos(a) * r, top + 9, Math.sin(a) * r), text: dom, size: 5, color: cssOf(c.clone().offsetHSL(0, 0, 0.15)) });
    });
    const im = new THREE.InstancedMesh(octa, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true }), nodeItems.length);
    nodeItems.forEach((it, i) => {
      im.setColorAt(i, it.color);
      m4.compose(it.local, q0, new THREE.Vector3(3.4, 3.4, 3.4));
      im.setMatrixAt(i, m4);
    });
    im.userData = { kind: 'link', items: nodeItems, district };
    group.add(im, lineSegments(linePos, lineCol));
    targets.push(im);
  }

  // ---- images floating over the district
  data.images.forEach((img, k) => {
    const n = Math.max(6, data.images.length);
    const a = (k / n) * Math.PI * 2 + 0.5;
    const r = 205;
    const baseY = 100 + (k % 3) * 30;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x224455, transparent: true, opacity: 0.5, fog: true }));
    sprite.position.set(Math.cos(a) * r, baseY, Math.sin(a) * r);
    const item = { ...img, local: sprite.position, image: null, aspect: img.w && img.h ? img.w / img.h : 1, hot: false };
    // Panel keeps a constant area; the shape follows the picture (or the user's adjustment).
    item.fit = () => {
      const asp = imageAspect(item.src) || item.aspect;
      const k = item.hot ? 1.15 : 1;
      const side = 34 * k;
      sprite.scale.set(side * Math.sqrt(asp), side / Math.sqrt(asp), 1);
    };
    item.fit();
    sprite.userData = { kind: 'image', item, district };
    group.add(sprite);
    targets.push(sprite);
    anims.push((t) => (sprite.position.y = baseY + Math.sin(t * 0.8 + k) * 3));
    loadImage(img.src, data.url).then((tex) => {
      if (!tex || district.disposed) return tex && tex.dispose();
      sprite.material.map = tex;
      sprite.material.color.set(0xffffff);
      sprite.material.opacity = 0.95;
      sprite.material.needsUpdate = true;
      item.image = tex.image;
      // the decoded picture is the truth about its shape
      const iw = tex.image.naturalWidth || tex.image.width;
      const ih = tex.image.naturalHeight || tex.image.height;
      if (iw && ih) item.aspect = iw / ih;
      item.fit();
    });
  });

  // ---- ICE: third-party hosts wrap the core in a hostile lattice
  if (data.ice.length) {
    const R = Math.max(H * 0.62, 60) + 12;
    const strength = Math.min(0.75, 0.2 + data.ice.length * 0.035);
    const ice = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(R, data.ice.length > 12 ? 2 : 1)),
      new THREE.LineBasicMaterial({ color: 0xff3322, transparent: true, opacity: strength, fog: true })
    );
    ice.position.y = H / 2;
    group.add(ice);
    anims.push((t) => {
      ice.rotation.y = t * 0.1;
      ice.rotation.x = Math.sin(t * 0.17) * 0.25;
      ice.material.opacity = strength * (0.7 + 0.3 * Math.sin(t * 2.6));
    });
  }

  // ---- per-frame update
  let frame = 0;
  const wp = new THREE.Vector3();
  district.update = (t, camPos) => {
    for (const a of anims) a(t);
    if (frame++ % 6) return;
    let created = 0;
    for (const L of labels) {
      wp.copy(L.pos).add(group.position);
      const d = wp.distanceTo(camPos);
      if (!L.sprite && (L.always || d < 230) && created < 10) {
        L.sprite = labelSprite(L.text, { color: L.color, size: L.size, maxChars: L.maxChars });
        L.sprite.position.copy(L.pos);
        group.add(L.sprite);
        created++;
      } else if (L.sprite && !L.always && d > 300) {
        group.remove(L.sprite);
        L.sprite.material.map.dispose();
        L.sprite.material.dispose();
        L.sprite = null;
      }
    }
  };

  district.worldPos = (local) => local.clone().add(group.position);
  district.focus = origin.clone().add(new THREE.Vector3(0, Math.min(H * 0.45, 110), 0));
  district.vantage = (dir) =>
    origin.clone().addScaledVector(dir, -430).add(new THREE.Vector3(0, 120 + Math.min(H, 200) * 0.3, 0));
  district.counts = {
    sectors: floors.length,
    blocks: blocks.length,
    links: ints.length,
    uplinks: domains.reduce((s, [, ls]) => s + Math.min(ls.length, 10), 0),
    domains: domains.length,
    images: data.images.length,
    ice: data.ice.length,
  };

  district.dispose = () => {
    district.disposed = true;
    group.traverse((o) => {
      if (o.geometry && !SHARED.has(o.geometry)) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
    group.removeFromParent();
  };
  return district;
}

export { UP };
