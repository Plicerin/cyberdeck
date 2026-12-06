// Fetches each downtown company's icon (src/corps.js) into assets/logos/, which ships with the
// app, so CYBERDECK itself never downloads logos. Run once, by whoever builds the app, through
// Electron's own browser engine (some company sites turn away anything that isn't a browser):
//
//   npx electron tools/logos.mjs            fetch the logos that are missing
//   npx electron tools/logos.mjs <id> ...   fetch these again (ids from src/corps.js)
//
// Each icon comes from the company's own home page (<link rel=icon / apple-touch-icon>, its
// web-app manifest, or a hint in corps.js), the largest it offers, preferring SVG. It starts with
// no cookies; any a site sets are kept in memory and gone when it ends. The files are the
// companies' own icons (their trademarks), used to label them.
import { app, session } from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CORPS } from '../src/corps.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'assets', 'logos');
const EXT = { 'image/png': 'png', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp' };
const MAX = 3 * 1024 * 1024;
let ses;

const get = (url, ms) => ses.fetch(url, { signal: AbortSignal.timeout(ms) });

async function fetchImage(url) {
  try {
    if (!/^https?:\/\//.test(url)) return null;
    const res = await get(url, 10000);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX) return null;
    const type = sniff(buf);
    return type ? { type, buf } : null;
  } catch {
    return null;
  }
}
// What an image file really is, from its first bytes: servers often label icons wrongly (a PNG
// sent as favicon.ico, a WebP called .png), and some send damaged files (one PNG arrived with its
// line endings rewritten, which no browser can show). Anything else isn't an image we can use.
function sniff(b) {
  const ascii = (at, s) => b.toString('latin1', at, at + s.length) === s;
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 'GIF8')) return 'image/gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  if (ascii(4, 'ftypavif') || ascii(4, 'ftypavis')) return 'image/avif';
  if (b.length > 6 && b.readUInt32BE(0) === 0x00000100) return 'image/x-icon';
  if (ascii(0, 'BM') && b.length > 26) return 'image/bmp';
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(b.toString('utf8', 0, 4000))) return 'image/svg+xml';
  return null;
}
// A logo kept as a CSS background image: "https://site/x.css#class-name".
async function logoFromCss(ref) {
  try {
    const [url, cls] = ref.split('#');
    const res = await get(url, 12000);
    const css = await res.text();
    const esc = cls.replace(/[^\w-]/g, '');
    const m = css.match(new RegExp(String.raw`\.` + esc + String.raw`\s*\{[^}]*?background-image:\s*url\((['"]?)(.*?)\1\)`));
    if (!m) return null;
    const d = m[2].match(/^data:([^;,]+)(?:;charset=[^;,]+)?(;base64)?,(.*)$/s);
    if (d) {
      const buf = d[2] ? Buffer.from(d[3], 'base64') : Buffer.from(decodeURIComponent(d[3]), 'utf8');
      const type = sniff(buf);
      return type ? { type, buf } : null;
    }
    return fetchImage(new URL(m[2], res.url || url).href);
  } catch {
    return null;
  }
}
// Icons listed in a web-app manifest (often the only large ones a site has).
async function manifestIcons(url) {
  try {
    const res = await get(url, 8000);
    if (!res.ok) return [];
    const m = JSON.parse(await res.text());
    return (Array.isArray(m.icons) ? m.icons : [])
      .filter((i) => i && typeof i.src === 'string')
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
  if (hint) {
    const img = /\.css#/.test(hint) ? await logoFromCss(hint) : await fetchImage(hint);
    if (img) return img;
    console.log('  hint failed', hint);
  }
  const cands = [];
  const manifests = new Set();
  try {
    const res = await get(site, 12000);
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
    for (const m of manifests) cands.push(...(await manifestIcons(m)));
  } catch (e) {
    console.log('  page failed', site, e.message);
    cands.push({ url: new URL('/apple-touch-icon.png', site).href, score: 170 }, { url: new URL('/favicon.ico', site).href, score: 16 });
  }
  cands.sort((a, b) => b.score - a.score);
  for (const c of cands) {
    const img = await fetchImage(c.url);
    if (img) return img;
  }
  return null;
}

app.whenReady().then(async () => {
  ses = session.fromPartition('cyberdeck-logo-build'); // in memory only
  ses.setUserAgent(ses.getUserAgent().replace(/\s(cyberdeck|Electron)\/\S+/g, ''));
  app.on('select-client-certificate', (e, _wc, _url, _list, cb) => (e.preventDefault(), cb()));
  fs.mkdirSync(OUT, { recursive: true });
  const have = new Set(fs.readdirSync(OUT).map((f) => f.slice(0, f.lastIndexOf('.'))));
  const asked = process.argv.slice(2).filter((a) => /^[a-z0-9-]+$/.test(a));
  const todo = CORPS.filter((c) => (asked.length ? asked.includes(c.id) : !have.has(c.id)));
  const missing = [];
  // four at a time
  const queue = [...todo];
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      for (let c; (c = queue.shift()); ) {
        const img = await findLogo(c.site, c.logo);
        if (!img) {
          missing.push(c.id);
          console.log('none  ', c.id);
          continue;
        }
        for (const f of fs.readdirSync(OUT)) if (f.slice(0, f.lastIndexOf('.')) === c.id) fs.rmSync(path.join(OUT, f));
        fs.writeFileSync(path.join(OUT, `${c.id}.${EXT[img.type]}`), img.buf);
        console.log('saved ', c.id, EXT[img.type], img.buf.length);
      }
    })
  );
  console.log(`${todo.length - missing.length} of ${todo.length} saved${missing.length ? '; none for ' + missing.join(', ') : ''}`);
  app.quit();
});
