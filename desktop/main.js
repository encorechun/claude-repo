// 苔地的桌面悬浮窗：透明、无框、始终在最前面。画面和逻辑都在 pixel.html
const { app, BrowserWindow, Menu, ipcMain, screen, session } = require('electron');
const path = require('path'), fs = require('fs');
const { createUsage } = require('./usage');
const PAGE = [path.join(__dirname, 'pixel.html'), path.join(__dirname, '..', 'pixel.html')].find(p => fs.existsSync(p)); // 打包后在旁边，开发时在上一层
const SAVE = () => path.join(app.getPath('userData'), 'place.json');
let win, drag = null;

// 不联网：关掉 Chromium 自带的后台更新，再把所有域名指向无效地址
for (const k of ['disable-component-update', 'disable-background-networking', 'disable-domain-reliability', 'no-pings']) app.commandLine.appendSwitch(k);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('no-proxy-server');

// 记住的是右下角：展开和收起时右下角不动
function loadCorner() {
  try { const p = JSON.parse(fs.readFileSync(SAVE(), 'utf8')); if (Number.isFinite(p.x) && Number.isFinite(p.y)) return p; } catch {}
  const a = screen.getPrimaryDisplay().workArea;
  return { x: a.x + a.width - 24, y: a.y + a.height - 24 };
}
function saveCorner() {
  const b = win.getBounds();
  try { fs.writeFileSync(SAVE(), JSON.stringify({ x: b.x + b.width, y: b.y + b.height })); } catch {}
}
// 放在右下角 (x, y)，但不让它跑出屏幕
function place(x, y, w, h) {
  const a = screen.getDisplayNearestPoint({ x: x - 1, y: y - 1 }).workArea;
  w = Math.min(w, a.width); h = Math.min(h, a.height);
  win.setBounds({
    x: Math.round(Math.max(a.x, Math.min(a.x + a.width - w, x - w))),
    y: Math.round(Math.max(a.y, Math.min(a.y + a.height - h, y - h))), width: w, height: h });
}
function endDrag() { if (!drag) return; clearInterval(drag); drag = null; const b = win.getBounds(); place(b.x + b.width, b.y + b.height, b.width, b.height); saveCorner(); }

function create() {
  win = new BrowserWindow({
    width: 240, height: 176, show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
    maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, acceptFirstMouse: true, title: '苔地',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  win.setAlwaysOnTop(true, 'floating');
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { clearInterval(drag); drag = null; win = null; });
  const c = loadCorner(); place(c.x, c.y, 240, 176);
  win.loadFile(PAGE);
  win.once('ready-to-show', () => win.showInactive()); // 出现时不抢走输入焦点
}

// 每秒看一眼正在写的记录，每 5 秒找一次新的；有变化才告诉页面
const usage = createUsage();
let sent = '', now = null, n = 0, days = [];
// 水库大小按最近两周的用量定一次，然后锁定，只有手动重设才会变
const SCALE = () => path.join(app.getPath('userData'), 'scale.json');
const okScale = s => s && s.k > 0 && s.typical > 0 && Number.isFinite(s.k + s.typical) ? { k: s.k, typical: s.typical } : null;
let scale = null;
async function rescale() { const d = await usage.history(14); if (d.length < 3) return win && win.webContents.send('do', 'few'); days = d; scale = null; tellPage(); }
async function watch() {
  try {
    if (!n) { try { scale = okScale(JSON.parse(fs.readFileSync(SCALE(), 'utf8'))); } catch {} }
    const next = await usage.scan(n++ % 5 === 0);
    if (!scale && (!now || now.day !== next.day)) days = await usage.history(14); // 还没定刻度：启动时和每天开始时看一次
    now = next; tellPage();
  } catch {}
  setTimeout(watch, 1000);
}
function tellPage(force) { if (!win || !now) return; const m = { ...now, scale, days: scale ? [] : days }, k = JSON.stringify(m); if (force || k !== sent) { sent = k; win.webContents.send('usage', m); } }

const mine = e => win && e.sender === win.webContents;
ipcMain.on('size', (e, w, h) => {
  if (!mine(e) || !(w > 0 && h > 0)) return;
  const c = drag ? null : loadCorner(), b = win.getBounds();
  place(c ? c.x : b.x + b.width, c ? c.y : b.y + b.height, Math.ceil(w), Math.ceil(h));
});
ipcMain.on('drag', (e, on) => {
  if (!mine(e)) return;
  if (!on) return endDrag();
  if (drag) return;
  const m = screen.getCursorScreenPoint(), b = win.getBounds(), dx = m.x - b.x, dy = m.y - b.y;
  drag = setInterval(() => { const p = screen.getCursorScreenPoint(); win.setBounds({ x: p.x - dx, y: p.y - dy, width: b.width, height: b.height }); }, 12);
});
// 透明的地方让鼠标穿过去。Linux 上穿透后收不到移动事件，所以不启用
ipcMain.on('through', (e, on) => { if (mine(e) && process.platform !== 'linux') win.setIgnoreMouseEvents(!!on, { forward: true }); });
ipcMain.on('scale', (e, s) => { if (mine(e) && !scale && (scale = okScale(s))) try { fs.writeFileSync(SCALE(), JSON.stringify(scale)); } catch {} });
ipcMain.on('ready', e => { if (mine(e)) tellPage(true); });
ipcMain.on('menu', (e, s) => {
  if (!mine(e)) return;
  const go = what => () => win && win.webContents.send('do', what);
  Menu.buildFromTemplate([
    { label: s.live ? '今天的 Claude Code 用量' : '模拟演示', enabled: false },
    { label: s.live ? '看模拟演示' : '看真实用量', click: go('source') },
    { type: 'separator' },
    ...s.live ? [{ label: '按最近用量重设水库', click: () => rescale().catch(() => {}) }] : [{ label: s.playing ? '暂停' : s.done >= s.total ? '重播' : '播放', click: go('play') }, { label: `速度 ${s.speed}×`, click: go('speed') }],
    { label: s.open ? '收起' : '展开', click: go('toggle') },
    { type: 'separator' },
    { label: '放回右下角', click: () => { try { fs.rmSync(SAVE()); } catch {} const c = loadCorner(), b = win.getBounds(); place(c.x, c.y, b.width, b.height); } },
    { label: '退出', click: () => app.quit() },
  ]).popup({ window: win });
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(() => { session.defaultSession.setSpellCheckerEnabled(false); session.defaultSession.setSpellCheckerLanguages([]); create(); watch(); screen.on('display-metrics-changed', () => { if (win) { const c = loadCorner(), b = win.getBounds(); place(c.x, c.y, b.width, b.height); } }); });
  app.on('activate', () => { if (!win) create(); else win.showInactive(); });
  app.on('window-all-closed', () => app.quit());
}
