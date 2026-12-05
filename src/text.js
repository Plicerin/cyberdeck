// Canvas-drawn text: floating labels (sprites) and "fragment" reading panels.
import * as THREE from 'three';

export const FONT = '"Cascadia Mono", Consolas, "Courier New", monospace';

function toTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function labelSprite(text, { color = '#8ff', size = 5, maxChars = 46, bg = 'rgba(0,12,24,0.6)', fog = true } = {}) {
  const t = text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text;
  const px = 40;
  const pad = 14;
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = `${px}px ${FONT}`;
  const w = Math.ceil(g.measureText(t).width) + pad * 2;
  const h = Math.ceil(px * 1.5);
  c.width = w;
  c.height = h;
  if (bg) {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = color;
    g.globalAlpha = 0.55;
    g.lineWidth = 2;
    g.strokeRect(1, 1, w - 2, h - 2);
    g.globalAlpha = 1;
  }
  g.font = `${px}px ${FONT}`;
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(t, pad, h / 2 + 2);
  const mat = new THREE.SpriteMaterial({ map: toTexture(c), transparent: true, depthWrite: false, fog });
  const s = new THREE.Sprite(mat);
  s.scale.set((size * w) / h, size, 1);
  s.renderOrder = 10;
  return s;
}

function wrap(g, text, maxW) {
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    const words = para.split(' ');
    for (let word of words) {
      // Break words that are wider than a line (URLs, CJK runs).
      while (g.measureText(word).width > maxW) {
        let cut = word.length;
        while (cut > 1 && g.measureText(word.slice(0, cut)).width > maxW) cut--;
        if (line) lines.push(line), (line = '');
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const next = line ? line + ' ' + word : word;
      if (g.measureText(next).width > maxW && line) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

// A readable panel: header (kind + source), title, wrapped body, optional image.
export function fragmentPanel({ kind = 'FRAGMENT', source = '', title = '', body = '', image = null, aspect = 0, accent = '#5ff' }) {
  const W = 1024;
  const pad = 36;
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const inner = W - pad * 2;

  g.font = `bold 34px ${FONT}`;
  const titleLines = title ? wrap(g, title, inner).slice(0, 3) : [];
  g.font = `26px ${FONT}`;
  let bodyLines = body ? wrap(g, body, inner) : [];
  const maxBody = image ? 6 : 30;
  if (bodyLines.length > maxBody) bodyLines = bodyLines.slice(0, maxBody).concat('…');

  // fit the picture inside inner × 560 without changing its shape
  let imgH = 0;
  let imgW = 0;
  if (image) {
    const asp = aspect || (image.naturalWidth || image.width) / (image.naturalHeight || image.height);
    imgW = inner;
    imgH = Math.round(inner / asp);
    if (imgH > 560) {
      imgH = 560;
      imgW = Math.round(560 * asp);
    }
  }
  const H = Math.round(pad + 40 + titleLines.length * 44 + (imgH ? imgH + 20 : 0) + bodyLines.length * 36 + pad);
  c.width = W;
  c.height = H;

  g.fillStyle = 'rgba(2,14,26,0.86)';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = accent;
  g.lineWidth = 3;
  g.strokeRect(2, 2, W - 4, H - 4);
  // corner brackets
  g.lineWidth = 7;
  for (const [x, y, dx, dy] of [[6, 6, 1, 1], [W - 6, 6, -1, 1], [6, H - 6, 1, -1], [W - 6, H - 6, -1, -1]]) {
    g.beginPath();
    g.moveTo(x + dx * 40, y);
    g.lineTo(x, y);
    g.lineTo(x, y + dy * 40);
    g.stroke();
  }
  // scanlines
  g.fillStyle = 'rgba(120,255,255,0.035)';
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);

  let y = pad;
  g.textBaseline = 'top';
  g.font = `22px ${FONT}`;
  g.fillStyle = accent;
  g.fillText(`${kind}${source ? '  //  ' + source : ''}`.slice(0, 70), pad, y);
  y += 40;
  g.font = `bold 34px ${FONT}`;
  g.fillStyle = '#ffffff';
  for (const l of titleLines) g.fillText(l, pad, y), (y += 44);
  if (imgH) {
    const ix = pad + (inner - imgW) / 2;
    g.drawImage(image, ix, y, imgW, imgH);
    g.strokeStyle = accent;
    g.lineWidth = 2;
    g.strokeRect(ix, y, imgW, imgH);
    y += imgH + 20;
  }
  g.font = `26px ${FONT}`;
  g.fillStyle = '#cfeff5';
  for (const l of bodyLines) g.fillText(l, pad, y), (y += 36);

  const worldW = 64;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(worldW, (worldW * H) / W),
    new THREE.MeshBasicMaterial({
      map: toTexture(c),
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  mesh.renderOrder = 20;
  return mesh;
}
