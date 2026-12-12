// Builds the portable Windows release: release/CYBERDECK-<version>-win-x64.zip (unzip anywhere and
// run CYBERDECK.exe; no installer). Only what the app reads at run time goes in: the build-time
// sources in data/ (cables, exchanges, rankings, the raw DB-IP table…), tools/ and docs/ stay out.
//
//   npm run package      (builds the renderer first; needs `node tools/geo.mjs` to have run once)
import { packager } from '@electron/packager';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
for (const f of ['dist/renderer.js', 'dist/globe-fx.js', 'data/geo/city-index.bin', 'data/geo/cities.tsv']) {
  if (!fs.existsSync(path.join(root, f))) throw new Error(`${f} is missing: run npm run build and node tools/geo.mjs first`);
}

// paths are relative to the project, starting with "/"
const KEEP_SRC = /^\/src\/towerasns\.json$/; // the one source file main reads at run time
// the globe view's map library is served to the globe page as it ships (main.js serveGlobe): its
// scripts, WebAssembly and assets, without the type declarations
const MAP_LIB = '/node_modules/@artembobkin/immersive-map';
const keepMapLib = (p) =>
  ['/node_modules', '/node_modules/@artembobkin', MAP_LIB, `${MAP_LIB}/LICENSE`, `${MAP_LIB}/package.json`].includes(p) ||
  (/^\/node_modules\/@artembobkin\/immersive-map\/(dist|assets)(\/|$)/.test(p) && !/\.d\.ts$/.test(p) && !p.startsWith(`${MAP_LIB}/dist/debug`));
const ignore = [
  // three.js is bundled into dist/renderer.js and dist/globe-fx.js, and main uses only Node's and Electron's own modules,
  // so nothing else from node_modules goes in but the globe's map library (keepMapLib)
  /^\/(node_modules|tools|docs|release|shots|build|\.git|\.claude|\.github)(\/|$)/,
  /^\/package-lock\.json$/,
  /^\/data\/(cables|ixps|satellites|hq)(\/|$)/, // raw downloads: the app reads what the tools built from them
  /^\/data\/(tranco-|tracker-radar|\d{8}\.as-rel)/,
  /^\/data\/geo\/dbip-/,
  /\.map$/,
  /^\/\.gitignore$/,
];
const out = path.join(root, 'release');
const [dir] = await packager({
  dir: root,
  name: 'CYBERDECK',
  executableName: 'CYBERDECK',
  platform: 'win32',
  arch: 'x64',
  out,
  overwrite: true,
  asar: true,
  prune: false, // node_modules is left out entirely (above)
  icon: path.join(root, 'build', 'icon.ico'),
  appVersion: pkg.version,
  appCopyright: 'CYBERDECK',
  win32metadata: { ProductName: 'CYBERDECK', FileDescription: 'CYBERDECK: the live web as a city of data', CompanyName: 'CYBERDECK' },
  ignore: (p) => (keepMapLib(p) ? false : p.startsWith('/src/') ? !KEEP_SRC.test(p) && p !== '/src' : ignore.some((re) => re.test(p))),
});
const zip = path.join(out, `CYBERDECK-${pkg.version}-win-x64.zip`);
fs.rmSync(zip, { force: true });
// Windows' own tar writes zip files (-a picks the format from the name); not Git's GNU tar
execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', out, path.basename(dir)], { stdio: 'inherit' });
console.log('built', path.relative(root, zip), `${(fs.statSync(zip).size / 1e6).toFixed(0)} MB`);
