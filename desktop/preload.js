// The only two things the web app may ask of this PC (see app/src/lib/print.ts).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getPrinters: () => ipcRenderer.invoke('printers'),
  printReceipt: (html, opts) => ipcRenderer.invoke('print', String(html), opts && opts.deviceName ? String(opts.deviceName) : ''),
});
