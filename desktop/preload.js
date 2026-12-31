// 页面能用的只有这几件事，碰不到系统的其他部分
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mossWindow', {
  size: (w, h) => ipcRenderer.send('size', w, h),
  drag: on => ipcRenderer.send('drag', on),
  through: on => ipcRenderer.send('through', on),
  menu: state => ipcRenderer.send('menu', state),
  scale: s => ipcRenderer.send('scale', s),
  onUsage: fn => { ipcRenderer.on('usage', (_e, u) => fn(u)); ipcRenderer.send('ready'); },
  onDo: fn => ipcRenderer.on('do', (_e, what) => fn(what)),
});
