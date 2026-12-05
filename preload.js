const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deck', {
  config: () => ipcRenderer.invoke('deck:config'),
  jack: (url) => ipcRenderer.invoke('net:jack', url),
  image: (src, referer) => ipcRenderer.invoke('net:image', src, referer),
  logo: (id, site, hint) => ipcRenderer.invoke('net:logo', id, site, hint),
  home: () => ipcRenderer.invoke('net:home'),
  route: (target) => ipcRenderer.invoke('net:route', target),
  onRequests: (cb) => ipcRenderer.on('net:requests', (_e, list) => cb(list)),
  onConnections: (cb) => ipcRenderer.on('net:connections', (_e, list) => cb(list)),
  onThroughput: (cb) => ipcRenderer.on('net:throughput', (_e, t) => cb(t)),
  onRoutes: (cb) => ipcRenderer.on('net:routes', (_e, r) => cb(r)),
  routes: (on) => ipcRenderer.send('routes:enable', on),
  onCerts: (cb) => ipcRenderer.on('net:certs', (_e, r) => cb(r)),
  certs: (on) => ipcRenderer.send('certs:enable', on),
  onLookups: (fn) => ipcRenderer.on('net:lookups', (_e, r) => fn(r)),
  onCookies: (cb) => ipcRenderer.on('net:cookies', (_e, r) => cb(r)),
  scanCookies: () => ipcRenderer.invoke('cookies:scan'),
  ready: (info) => ipcRenderer.send('deck:ready', info),
  switches: (s) => ipcRenderer.invoke('deck:switches', s),
  forget: () => ipcRenderer.invoke('deck:forget'),
  fullscreen: () => ipcRenderer.send('win:fullscreen'),
});
