// Preload for the hidden page window. Runs before the page's own scripts.
// print() would open a modal print job that freezes the page (and with it the jack): make it
// do nothing. alert/confirm/prompt are switched off by the window's disableDialogs setting.
const { contextBridge } = require('electron');
contextBridge.executeInMainWorld({
  func: () => {
    window.print = function print() {};
  },
});
