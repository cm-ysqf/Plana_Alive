const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, session, globalShortcut, screen, dialog, protocol, net, shell, powerMonitor, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { characterProfile, characterPatch, defaults, validateSettings, visibleBounds, restoreSettings, loginItemSettings } = require('./settings.cjs');
const { contains, quickBounds, statusBounds, bubbleBounds, validGeometry } = require('./geometry.cjs');
const { compareVersions, verifyManifest, downloadUpdate, installPortable, restartPortable } = require('./updater.cjs');
const {stagePatch}=require('./patch-runtime.cjs');
const { uploadHardware } = require('./hardware.cjs');
const { createDesktopAgent } = require('./ui/native-agent.js');
const { createForegroundMonitor, createProactiveController } = require('./ui/awareness.js');
const { readWindowText } = require('./ui/window-text.js');
const { createApiStore, createChatRouter } = require('./ui/custom-api.js');
const {createLiveRoom}=require('./live-room.cjs');
const { cloudCertificateVerifier } = require('./ui/cloud-tls.js');
const liveRoom=createLiveRoom({BrowserWindow});
let apiStore, routeText;
function withEnvironment(body) {
  const { environment, ...plain } = body;
  return settings?.timeAwareness ? { ...plain, environment: { localTime: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } } : plain;
}
const desktopAgent = createDesktopAgent({ app, shell, enabled: () => Boolean(settings?.agentEnabled),
  observation: currentObservation,
  context: currentWindowContext,
  memoryAllowed: () => Boolean(settings?.agentEnabled && settings.awarenessEnabled && settings.windowTextEnabled && !screenLocked && !systemSleeping && Date.now() >= proactive.pausedUntil),
  cloudChat: (body, signal) => routeText(body, signal),
  confirm: async options => (await dialog.showMessageBox(panel, { ...options, type: 'question', buttons: ['取消', '执行一次'], defaultId: 0, cancelId: 0, noLink: true })).response === 1,
  status: text => { if (panel && !panel.isDestroyed()) panel.webContents.send('panel:agent-status', text); },
  audit: result => log('desktop-agent ' + JSON.stringify(result)) });
const CLOUD = 'http://8.156.38.132';
// 启用 HTTPS：把 CLOUD 改为 https://，并在下面填入服务器证书的 SHA-256 指纹
// （openssl x509 -noout -fingerprint -sha256 的输出可直接粘贴）。
// 列表为空时使用系统 CA 校验。详见 docs/transport-security.md。
const CLOUD_CERTIFICATE_SHA256 = [];
const DISPLAY = 'plana://desktop/display';
protocol.registerSchemesAsPrivileged([{ scheme: 'plana', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
let aronaDisplay, bubbleOwner, composerRole = 'plana';
const characterGeometry = new Map();
const characterWindows = () => [display, aronaDisplay].filter(w => w && !w.isDestroyed());
const roleOf = w => w === aronaDisplay ? 'arona' : 'plana';
const sourceDisplay = event => event.senderFrame?.url === DISPLAY ? characterWindows().find(w => w.webContents === event.sender) : undefined;
let pointerTimer, quickMode = false, lastNear = 0, lastTap = 0;
let quickCollapsed = false, quickBusy = false, quickAway = false, quickFinishedAt = 0, activityText = '正在发送…';
let bubble, bubbleText = '', bubbleHeight = 80, bubbleTimer, bubblePayload = '';
let display, panel, tray, cloudSession, settings, settingsFile, quitting = false, drag, saveTimer, controlTail = Promise.resolve(), configurationTail = Promise.resolve();
let checkingUpdate=false, installingUpdate=false;
let patchRestartTimer;
let shortcuts = { clickThrough: '', messages: '' };
const requests = new Map();
let observationSnapshot = null, awarenessTimer, screenLocked = false, systemSleeping = false;
let windowTextStatus = '等待下一次对话或主动判断';
let recentHistory = [];
const proactiveDeliveries = new Map();
const foregroundMonitor = createForegroundMonitor({
  idle: () => powerMonitor.getSystemIdleTime(), onChange: value => { observationSnapshot = value; },
  onError: () => log('awareness watcher unavailable') });
const proactive = createProactiveController({ settings: () => settings, observation: currentObservation,
  blocked: () => quitting ? '正在退出' : screenLocked ? '锁屏中，感知已停止' : systemSleeping ? '休眠中，感知已停止' : liveRoom.running ? '直播模式中，优先回应观众弹幕' : quickBusy || requests.size > 0 ? '正在处理当前对话' : panel?.isFocused() ? '您正在使用对话面板，暂不插话' : !display?.isVisible() ? '角色已隐藏，暂不打扰' : '',
  generate: (body, signal, options) => desktopAgent.chat(body, signal, options),
  history: () => recentHistory, onError: () => log('proactive assessment deferred'),
  deliver: answer => new Promise(resolve => {
    if (!panel || panel.isDestroyed() || liveRoom.running || quickBusy || requests.size || !currentObservation()) return resolve(false);
    const id = 'initiative-' + Date.now();
    const timer = setTimeout(() => { proactiveDeliveries.delete(id); resolve(false); }, 3000);
    proactiveDeliveries.set(id, { resolve, timer, answer });
    panel.webContents.send('panel:proactive', { id, answer, voice: settings.proactiveVoice });
  }) });
function currentObservation() {
  if (!settings?.agentEnabled || !settings.awarenessEnabled || screenLocked || systemSleeping || Date.now() < proactive.pausedUntil || !observationSnapshot || Date.now() - observationSnapshot.at > Math.max(10000, (settings.awarenessPollSeconds ?? 1) * 2000 + 2000)) return null;
  return observationSnapshot;
}
async function currentWindowContext(signal) {
  const snapshot = currentObservation();
  if (!snapshot || !settings.windowTextEnabled) return snapshot;
  const content = await readWindowText(snapshot, signal);
  const latest = currentObservation();
  if (!latest || latest.windowTarget?.handle !== snapshot.windowTarget?.handle || latest.title !== snapshot.title) return latest;
  if (!settings.windowTextEnabled) return latest;
  windowTextStatus = content.status === 'readable' ? `已读到可见文字（${content.text.length} 字${content.truncated ? '，已截断' : ''}）` : '该窗口未提供可读文字，目前仅有标题线索';
  return { ...latest, content: { ...content, source: 'windows-accessibility', at: Date.now() } };
}
function syncAwareness() {
  if (!settings?.agentEnabled || !settings.awarenessEnabled || !settings.windowTextEnabled || screenLocked || systemSleeping || Date.now() < proactive.pausedUntil || quitting) desktopAgent.clearObservationMemory();
  if (settings?.agentEnabled && settings.awarenessEnabled && !screenLocked && !systemSleeping && Date.now() >= proactive.pausedUntil && !quitting) foregroundMonitor.start(settings.awarenessPollSeconds);
  else { foregroundMonitor.stop(); proactive.interrupt(); }
}
function pauseAwareness() { proactive.pause(30); syncAwareness(); updateTray(); notifySettings(); }
function notifyAwareness() {
  if (panel && !panel.isDestroyed()) panel.webContents.send('panel:awareness-status', { ...proactive.inspect(), windowTextStatus: settings?.windowTextEnabled ? windowTextStatus : '窗口文字读取未开启' });
}
const panelURL = pathToFileURL(path.join(__dirname, 'ui/index.html')).href;
const bubbleURL = pathToFileURL(path.join(__dirname, 'ui/bubble.html')).href;
app.setAppUserModelId('PLANA.ALIVE.Desktop');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (display) { transitionCharacter(true); openPanel('chat'); } });
  app.whenReady().then(boot).catch(error => { dialog.showErrorBox('普拉娜启动失败', error.message); app.quit(); });
}
function log(message) { try { fs.appendFileSync(path.join(app.getPath('userData'), 'client.log'), `${new Date().toISOString()} ${message}\n`); } catch {} }
function save() {
  clearTimeout(saveTimer); saveTimer = setTimeout(() => {
    try { fs.writeFileSync(settingsFile + '.tmp', JSON.stringify(settings, null, 2)); fs.renameSync(settingsFile + '.tmp', settingsFile); } catch (e) { log(e.message); }
  }, 250);
}
function notifySettings() {
  if (panel && !panel.isDestroyed()) panel.webContents.send('panel:settings', { ...settings, shortcuts, awarenessPausedUntil: proactive.pausedUntil });
  for (const window of characterWindows()) window.webContents.send('display:settings', characterProfile(settings, roleOf(window)));
}
function configure(patch) {
  const result = configurationTail.then(() => applySettings(patch));
  configurationTail = result.catch(() => {}); return result;
}
async function applySettings(patch) {
  const next = validateSettings(patch, settings);
  if ('autoStart' in patch) app.setLoginItemSettings(loginItemSettings(next.autoStart, process.env, process.execPath, app.isPackaged));
  settings = next;
  syncAwareness();
  drag = null;
  if ('width' in patch || 'height' in patch) display.setSize(settings.width, settings.height);
  syncCompanionWindow();
  if (aronaDisplay && ('aronaWidth' in patch || 'aronaHeight' in patch)) aronaDisplay.setSize(settings.aronaWidth, settings.aronaHeight);
  for (const window of characterWindows()) {
    window.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver');
    window.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
    window.setBackgroundColor(settings.clickThrough ? '#00000000' : '#00000001');
    window.setMovable(!settings.windowLocked);
  }
  panel?.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver');
  bubble?.setAlwaysOnTop(settings.bubbleAlwaysOnTop, 'screen-saver', 1);
  if (!quickMode && ('panelWidth' in patch || 'panelHeight' in patch)) panel?.setSize(Math.round(settings.panelWidth), Math.round(settings.panelHeight));
  if (quickMode && (settings.clickThrough || !settings.hoverDialog)) panel.hide();
  save(); updateTray(); notifySettings();
  if ('zoom' in patch || 'x' in patch || 'y' in patch) cloudRequest('/api/control', { zoom: settings.zoom, x: settings.x, y: settings.y }, AbortSignal.timeout(5000)).catch(e => log('layout sync deferred: ' + e.message));
  notifyAwareness();
  return { ...settings, shortcuts };
}
function report(error) { log(error.message); dialog.showMessageBox({ type: 'error', title: '普拉娜', message: error.message }); }
function openPanel(tab = 'chat', character = 'plana') {
  composerRole = character;
  if (!panel) createPanel();
  quickMode = false;
  quickCollapsed = false;
  panel.setResizable(true);
  panel.setFocusable(true); panel.setIgnoreMouseEvents(false);
  panel.setMinimumSize(400, 560); panel.setSize(Math.round(settings.panelWidth), Math.round(settings.panelHeight));
  const area = screen.getDisplayMatching(panel.getBounds()).workArea;
  const bounds = panel.getBounds();
  panel.setPosition(Math.max(area.x, Math.min(bounds.x, area.x + area.width - bounds.width)), Math.max(area.y, Math.min(bounds.y, area.y + area.height - bounds.height)));
  const show = () => { panel.webContents.send('panel:tab', tab); panel.show(); panel.focus(); };
  panel.webContents.send('panel:mode', { quick: false, character: composerRole });
  if (panel.webContents.isLoading()) panel.webContents.once('did-finish-load', show); else show();
}
function menuTemplate(character = 'plana') {
  const profile = characterProfile(settings, character);
  const layout = patch => configure(characterPatch(character, patch)).catch(report);
  return [
    { label: character === 'arona' ? '向阿罗娜发送消息…' : '向普拉娜发送消息…', click: () => openPanel('chat', character) },
    { label: '问题反馈与建议…', click: () => { openPanel('settings'); panel.webContents.send('panel:feedback'); } },
    { label: '窗口与角色设置…', click: () => openPanel('settings') },
    { label: Date.now() < proactive.pausedUntil ? '恢复环境感知与主动问话' : '暂停感知与主动问话 30 分钟', enabled: Boolean(settings.awarenessEnabled), click: () => {
      if (Date.now() < proactive.pausedUntil) { proactive.resume(); syncAwareness(); updateTray(); notifySettings(); }
      else pauseAwareness();
    } },
    { type: 'separator' },
    { label: '始终置于最顶层', type: 'checkbox', checked: settings.alwaysOnTop, click: item => configure({ alwaysOnTop: item.checked }).catch(report) },
    { label: '锁定窗口位置', type: 'checkbox', checked: settings.windowLocked, click: item => configure({ windowLocked: item.checked }).catch(report) },
    { label: '靠近角色显示对话框', type: 'checkbox', checked: settings.hoverDialog, click: item => configure({ hoverDialog: item.checked }).catch(report) },
    { label: `点击穿透${shortcuts.clickThrough ? '（' + shortcuts.clickThrough + ' 切换）' : '（托盘菜单恢复）'}`, type: 'checkbox', checked: settings.clickThrough, click: item => configure({ clickThrough: item.checked }).catch(report) },
    { label: '窗口大小', submenu: [ [300, 460, '小'], [420, 640, '中'], [560, 840, '大'] ].map(([width, height, label]) => ({ label: `${label} · ${width} × ${height}`, click: () => layout({ width, height }) })) },
    { label: '角色缩放', submenu: [.75, 1, 1.25, 1.5, 2].map(zoom => ({ label: `${Math.round(zoom * 100)}%`, type: 'radio', checked: profile.zoom === zoom, click: () => layout({ zoom }) })) },
    { label: '重置角色位置与缩放', click: () => layout({ zoom: 1, x: 0, y: 0 }) },
    { label: '停止语音和字幕', click: () => { createPanel(); panel.webContents.send('panel:stop'); cloudRequest('/api/action', { action: 'stop' }).catch(report); } },
    { label: display?.isVisible() ? '隐藏角色' : '显示角色', click: () => transitionCharacter(!display.isVisible()) },
    { label: '检查更新与公告', click: () => checkUpdates(true).catch(report) },
    { label: '重新连接云端', click: () => { reconnect().catch(report); } },
    { type: 'separator' },
    { label: '退出普拉娜', click: () => app.quit() }
  ];
}
function updateTray() { if (tray) { tray.setToolTip(`普拉娜 · ${settings.clickThrough ? '点击穿透中，' + (shortcuts.clickThrough || '托盘菜单') + ' 恢复' : '右键打开菜单'}`); tray.setContextMenu(Menu.buildFromTemplate(menuTemplate())); } }
let fadeTimer, fadeEpoch = 0, exitAnimated = false;
function transitionCharacter(visible, done) {
  clearInterval(fadeTimer); const epoch = ++fadeEpoch;
  const windows = characterWindows();
  if (!windows.length) { done?.(); return; }
  if (!settings.transitionsEnabled) { windows.forEach(w => visible ? w.showInactive() : w.hide()); updateTray(); done?.(); return; }
  const starts = windows.map(w => ({ window: w, from: visible && !w.isVisible() ? 0 : w.getOpacity() })), started = Date.now();
  if (visible) starts.forEach(({window, from}) => { window.setOpacity(from); window.showInactive(); });
  else { bubble?.hide(); if (quickMode) panel?.hide(); }
  fadeTimer = setInterval(() => {
    if (epoch !== fadeEpoch) { clearInterval(fadeTimer); return; }
    const progress = Math.min(1, (Date.now() - started) / 240), eased = 1 - (1 - progress) ** 3;
    for (const {window, from} of starts) if (!window.isDestroyed()) {
      window.setOpacity(from + ((visible ? 1 : 0) - from) * eased);
      if (progress === 1 && !visible) { window.hide(); window.setOpacity(1); }
    }
    if (progress === 1) { clearInterval(fadeTimer); updateTray(); done?.(); }
  }, 16);
}

function registerShortcut(candidates, callback) {
  for (const accelerator of candidates) if (globalShortcut.register(accelerator, callback)) return accelerator;
  return '';
}
function trusted(event) { return panel && event.sender === panel.webContents && event.senderFrame?.url === panelURL; }
function requirePanel(event) { if (!trusted(event)) throw new Error('来源窗口无效'); }
async function cloudRequest(route, body, signal) {
  const execute = async () => {
    const response = await cloudSession.fetch(CLOUD + route, { method: body === undefined ? 'GET' : 'POST',
      credentials: 'include', redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(210000)]) : AbortSignal.timeout(210000),
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) { const value = await response.json().catch(() => ({})); throw Object.assign(new Error(value.error || `云端请求失败（${response.status}）`), { code: response.headers.get('x-plana-error-code') }); }
    if (route === '/api/tts') return { audio: Buffer.from(await response.arrayBuffer()).toString('base64') };
    const value = await response.json();
    // The panel and display are local siblings. A dropped SSE stream must not
    // discard the state that our own control request has already confirmed.
    if (route === '/api/control') for (const window of characterWindows()) window.webContents.send('display:state', value);
    return value;
  };
  if (['/api/control', '/api/action'].includes(route)) { const result = controlTail.then(execute); controlTail = result.catch(() => {}); return result; }
  return execute();
}
function createPanel() {
  if (panel) return;
  panel = new BrowserWindow({ width: 470, height: 710, minWidth: 400, minHeight: 560, show: false, title: '普拉娜 · 消息与设置',
    frame: false, thickFrame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    icon: path.join(__dirname, 'assets/app.ico'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-panel.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  panel.setMenu(null); panel.loadFile(path.join(__dirname, 'ui/index.html'));
  panel.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver');
  panel.webContents.on('did-finish-load', () => { notifySettings(); panel.webContents.send('panel:mode', { quick: quickMode, character: composerRole }); });
  panel.webContents.on('context-menu', () => Menu.buildFromTemplate([
    { role: 'undo', label: '撤销' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' },
    { type: 'separator' }, ...menuTemplate()
  ]).popup({ window: panel }));
  panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  panel.webContents.on('will-navigate', (event, url) => { if (url !== panelURL) event.preventDefault(); });
  panel.on('close', event => { if (!quitting) { event.preventDefault(); panel.hide(); } });
  panel.on('resize', () => { if (quickMode || !settings) return; const bounds = panel.getBounds(); settings.panelWidth = bounds.width; settings.panelHeight = bounds.height; save(); });
  panel.webContents.on('render-process-gone', (_event, details) => log(`panel crashed: ${details.reason}`));
}
function createCharacterWindow(character) {
  const displays = [screen.getPrimaryDisplay(), ...screen.getAllDisplays().filter(d => d.id !== screen.getPrimaryDisplay().id)];
  const profile = characterProfile(settings, character);
  if (character === 'arona' && profile.windowX === null && display) {
    const main = display.getBounds(), area = screen.getDisplayMatching(main).workArea;
    profile.windowX = Math.max(area.x, main.x - profile.width - 16);
    profile.windowY = main.y;
  }
  const window = new BrowserWindow({ ...visibleBounds(profile, displays), title: character === 'arona' ? '阿罗娜' : '普拉娜', frame: false, transparent: true, backgroundColor: '#00000000',
    show: false, hasShadow: false, resizable: true, maximizable: false, fullscreenable: false, skipTaskbar: true,
    minWidth: 240, minHeight: 320, icon: path.join(__dirname, 'assets/app.ico'),
    webPreferences: { session: cloudSession, preload: path.join(__dirname, 'preload-display.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  window.setMenu(null);
  window.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver');
  window.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
  window.setBackgroundColor(settings.clickThrough ? '#00000000' : '#00000001');
  window.setMovable(!settings.windowLocked);
  window.on('will-move', event => { if (settings.windowLocked) event.preventDefault(); });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== DISPLAY) event.preventDefault(); });
  window.webContents.on('did-finish-load', () => { notifySettings(); if (character === 'plana') transitionCharacter(true); else if (display?.isVisible()) window.showInactive(); });
  window.webContents.on('will-redirect', event => event.preventDefault());
  window.webContents.on('context-menu', () => { if (!settings.clickThrough) Menu.buildFromTemplate(menuTemplate(character)).popup({ window }); });
  window.webContents.on('did-fail-load', (_event, code, description) => log(`display ${character}: ${code} ${description}`));
  window.webContents.on('render-process-gone', (_event, details) => log(`display ${character} crashed: ${details.reason}`));
  window.on('move', () => { const bounds = window.getBounds(); Object.assign(settings, characterPatch(character, {windowX: bounds.x, windowY: bounds.y})); save(); });
  window.on('resize', () => { const bounds = window.getBounds(); Object.assign(settings, characterPatch(character, {width: bounds.width, height: bounds.height})); save(); notifySettings(); });
  window.on('closed', () => {
    characterGeometry.delete(window);
    if (drag?.window === window) drag = null;
    if (bubbleOwner === window) { bubbleOwner = null; bubbleText = ''; bubble?.hide(); }
    if (character === 'plana') { display = null; if (!quitting) app.quit(); }
    else { aronaDisplay = null; if (!quitting && settings.duoEnabled) { settings.duoEnabled = false; save(); notifySettings(); } }
  });
  return window;
}
function syncCompanionWindow(load = true) {
  if (settings.duoEnabled && !aronaDisplay) {
    aronaDisplay = createCharacterWindow('arona');
    if (load) aronaDisplay.loadURL(DISPLAY).catch(e => log(e.message));
  } else if (!settings.duoEnabled && aronaDisplay) aronaDisplay.destroy();
}
function connectDisplay() {
  for (const window of characterWindows()) window.loadURL(DISPLAY).catch(e => log(`display connection: ${e.message}`));
}
function createBubble() {
  bubble = new BrowserWindow({ width: 240, height: 80, show: false, title: '普拉娜 · 对话气泡',
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, focusable: false,
    skipTaskbar: true, resizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload-bubble.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  bubble.setMenu(null); bubble.setIgnoreMouseEvents(true);
  bubble.setAlwaysOnTop(settings.bubbleAlwaysOnTop, 'screen-saver', 1);
  bubble.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  bubble.webContents.on('will-navigate', (event, url) => { if (url !== bubbleURL) event.preventDefault(); });
  bubble.webContents.on('did-finish-load', () => { bubblePayload = ''; updateBubble(); });
  bubble.loadFile(path.join(__dirname, 'ui/bubble.html'));
}
function updateBubble() {
  const display = bubbleOwner;
  const modelGeometry = characterGeometry.get(display);
  if (!bubble || bubble.isDestroyed() || !modelGeometry || !display || display.isDestroyed()) return;
  if (!display.isVisible() || !settings.subtitlesEnabled) { bubble.hide(); return; }
  const bounds = display.getBounds(), area = screen.getDisplayMatching(bounds).workArea;
  const maxHeight = Math.min(Math.floor(area.height * .35), Math.max(80, Math.ceil(settings.subtitleFontSize * 1.5 * settings.subtitleMaxLines + 40)));
  const width = Math.round(Math.min(320, Math.max(180, modelGeometry.model.height * .48 * settings.subtitleWidth / 55)));
  const next = bubbleBounds(bounds, modelGeometry.head, { width, height: Math.min(bubbleHeight, maxHeight) }, area, settings);
  const payload = JSON.stringify({ text: bubbleText, side: next.side, fontSize: settings.subtitleFontSize, maxHeight, maxLines: settings.subtitleMaxLines });
  if (payload !== bubblePayload && !bubble.webContents.isLoading()) { bubblePayload = payload; bubble.webContents.send('bubble:update', JSON.parse(payload)); }
  const current = bubble.getBounds();
  if (['x', 'y', 'width', 'height'].some(key => current[key] !== next[key])) {
    const { side, ...rect } = next; bubble.setBounds(rect);
  }
  if (bubbleText && !bubble.isVisible() && !bubble.webContents.isLoading()) bubble.showInactive();
}
function compactPanel() {
  panel.blur(); panel.setFocusable(false); panel.setIgnoreMouseEvents(true);
  panel.setResizable(false);
  panel.setMinimumSize(60, 22);
  panel.webContents.send('panel:mode', { quick: true, compact: true });
}
function trackDesktop() {
  if (!display || display.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  if (drag && !settings.clickThrough && !settings.windowLocked) {
    const dx = cursor.x - drag.cursor.x, dy = cursor.y - drag.cursor.y;
    if (drag.moved || Math.hypot(dx, dy) > 5) {
      drag.moved = true;
      if (!drag.window.isDestroyed()) drag.window.setPosition(drag.bounds.x + dx, drag.bounds.y + dy);
    }
  }
  let target = characterWindows().find(w => roleOf(w) === composerRole) || display;
  const canSwitch = !quickBusy && !panel?.isFocused();
  for (const window of characterWindows()) {
    const rect = window.getBounds(), pointer = { x: cursor.x - rect.x, y: cursor.y - rect.y };
    window.webContents.send('display:pointer', pointer);
    if (canSwitch && window.isVisible() && characterGeometry.has(window) && contains(pointer, characterGeometry.get(window).model, 35)) target = window;
  }
  composerRole = roleOf(target);
  const bounds = target.getBounds(), point = { x: cursor.x - bounds.x, y: cursor.y - bounds.y };
  const modelGeometry = characterGeometry.get(target);
  updateBubble();
  if (!panel || !modelGeometry) return;
  const near = contains(point, modelGeometry.model, 35);
  const overPanel = panel.isVisible() && contains(cursor, panel.getBounds());
  if (near || overPanel || panel.isFocused()) lastNear = Date.now();
  if (!target.isVisible() || settings.clickThrough || !settings.hoverDialog) { if (quickMode) panel.hide(); return; }
  if (panel.isVisible() && !quickMode) return;
  if (quickCollapsed) {
    if (!near) quickAway = true;
    if (near && quickAway && !quickBusy) {
      quickCollapsed = false; panel.setFocusable(true); panel.setIgnoreMouseEvents(false); panel.setMinimumSize(120, 32);
    } else {
      if (quickBusy || Date.now() - quickFinishedAt < 2500) {
        panel.setBounds(statusBounds(bounds, modelGeometry.model, settings, screen.getDisplayMatching(bounds).workArea, activityText));
        if (!panel.isVisible()) panel.showInactive();
      } else panel.hide();
      return;
    }
  }
  if (near && !drag && !panel.webContents.isLoading()) {
    const next = quickBounds(bounds, modelGeometry.model, settings, screen.getDisplayMatching(bounds).workArea);
    if (!quickMode) { quickMode = true; panel.setMinimumSize(120, 32); panel.webContents.send('panel:tab', 'chat'); }
    panel.webContents.send('panel:mode', { quick: true, compact: false, character: composerRole, fontSize: Math.max(11, Math.min(24, settings.dialogFontSize * modelGeometry.model.height / 560)) });
    if (!panel.isFocused()) panel.setBounds(next);
    if (!panel.isVisible()) panel.showInactive();
  } else if (quickMode && !panel.isFocused() && Date.now() - lastNear > 900) panel.hide();
}
function installDisplayProtocol() {
  const webRoot = path.join(__dirname, 'display');
  cloudSession.protocol.handle('plana', async request => {
    try {
      const url = new URL(request.url);
      if (url.host !== 'desktop') return new Response('Invalid host', { status: 403 });
      if (url.pathname.startsWith('/api/')) {
        const allowed = request.method === 'GET' ? ['/api/state', '/api/catalog', '/api/events'] : request.method === 'POST' ? ['/api/control', '/api/action'] : [];
        if (!allowed.includes(url.pathname)) return new Response('Forbidden', { status: 403 });
        return await cloudSession.fetch(CLOUD + url.pathname, { method: request.method, credentials: 'include', redirect: 'error',
          headers: request.method === 'POST' ? { 'Content-Type': 'application/json' } : {},
          body: request.method === 'POST' ? await request.text() : undefined, signal: request.signal });
      }
      if (request.method !== 'GET') return new Response('Forbidden', { status: 405 });
      const filename = path.resolve(webRoot, url.pathname === '/display' ? 'index.html' : '.' + decodeURIComponent(url.pathname));
      if (!filename.startsWith(webRoot + path.sep)) return new Response('Forbidden', { status: 403 });
      return await net.fetch(pathToFileURL(filename).href);
    } catch (e) { log(e.message); return new Response('展示页连接失败', { status: 502 }); }
  });
}
async function reconnect() {
  try { await cloudRequest('/api/control', { zoom: settings.zoom, x: settings.x, y: settings.y }, AbortSignal.timeout(12000)); }
  finally { connectDisplay(); panel?.webContents.send('panel:reconnect'); }
}
async function boot() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  apiStore = createApiStore({ filename: path.join(app.getPath('userData'), 'custom-api.json'), safeStorage });
  routeText = createChatRouter({ store: apiStore, cloudChat: (body, signal) => cloudRequest('/api/chat', body, signal),
    prompt: JSON.parse(fs.readFileSync(path.join(__dirname, 'ui/shared/plana-prompt.json'), 'utf8')).systemPrompt });
  const textRouter = routeText;
  routeText = (body, signal) => textRouter(withEnvironment(body), signal);
  try {
    const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (stored.subtitleFontSize === 24 && stored.subtitleWidth === 85 && stored.subtitleX === 0 && stored.subtitleY === 5) {
      Object.assign(stored, { subtitleFontSize: 16, subtitleWidth: 55, subtitleY: 0 });
    }
    settings = restoreSettings(stored);
  } catch { settings = { ...defaults }; }
  if (app.isPackaged) { try { app.setLoginItemSettings(loginItemSettings(settings.autoStart)); } catch (e) { log('startup: ' + e.message); } }
  cloudSession = session.fromPartition('persist:plana-cloud');
  // 只有 CLOUD 为 https:// 且配置了指纹时才接管证书校验，否则保持原有行为。
  const verifyCloudCertificate = cloudCertificateVerifier({ origin: CLOUD, fingerprints: CLOUD_CERTIFICATE_SHA256 });
  if (verifyCloudCertificate) cloudSession.setCertificateVerifyProc(verifyCloudCertificate);
  installDisplayProtocol();
  cloudSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  display = createCharacterWindow('plana');
  syncCompanionWindow(false);
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets/tray.png')));
  tray.on('double-click', () => { transitionCharacter(true); openPanel(); }); updateTray();
  shortcuts.clickThrough = registerShortcut(['Ctrl+Alt+P', 'Ctrl+Alt+Shift+P', 'Ctrl+Alt+Shift+F10'], () => configure({ clickThrough: !settings.clickThrough }).catch(report));
  shortcuts.messages = registerShortcut(['Ctrl+Alt+M', 'Ctrl+Alt+Shift+M', 'Ctrl+Alt+Shift+F9'], () => openPanel());
  updateTray();
  ipcMain.on('display:drag', (event, action) => {
    if (!sourceDisplay(event) || settings.clickThrough || settings.windowLocked) { drag = null; return; }
    if (action === 'start') drag = { window: sourceDisplay(event), cursor: screen.getCursorScreenPoint(), bounds: sourceDisplay(event).getBounds(), moved: false };
    if (action === 'end') drag = null;
  });
  const trustedDisplay = event => Boolean(sourceDisplay(event));
  ipcMain.on('display:subtitle', (event, value) => {
    if (!trustedDisplay(event) || !value || typeof value.text !== 'string' || value.text.length > 4000 || typeof value.visible !== 'boolean') return;
    const owner = sourceDisplay(event);
    if (!value.visible && bubbleOwner !== owner) return;
    if (value.visible) bubbleOwner = owner;
    bubbleText = value.visible ? value.text : ''; clearTimeout(bubbleTimer); updateBubble();
    if (!bubbleText) bubbleTimer = setTimeout(() => { if (!bubbleText) bubble?.hide(); }, 180);
  });
  ipcMain.on('bubble:resized', (event, height) => {
    if (event.sender !== bubble?.webContents || event.senderFrame?.url !== bubbleURL || !Number.isFinite(height)) return;
    bubbleHeight = Math.max(60, Math.min(2000, Math.ceil(height))); updateBubble();
  });
  ipcMain.on('panel:activity', (event, value) => {
    if (!trusted(event) || !value) return;
    if (value.phase === 'status' && typeof value.text === 'string') activityText = value.text.slice(0, 200);
    if (value.phase === 'begin') proactive.touch();
    if (value.phase === 'begin' || value.phase === 'proactive-begin') {
      quickBusy = true; quickFinishedAt = 0;
      quickMode = true; quickCollapsed = true; quickAway = false; compactPanel();
    }
    if (value.phase === 'end') { quickBusy = false; quickFinishedAt = Date.now(); }
  });
  ipcMain.on('display:geometry', (event, value) => { if (trustedDisplay(event) && validGeometry(value)) characterGeometry.set(sourceDisplay(event), value); });
  ipcMain.on('display:tap', event => {
    if (sourceDisplay(event) !== display || settings.clickThrough || drag?.moved || !settings.touchVoice || Date.now() - lastTap < 4000) return;
    lastTap = Date.now(); createPanel(); panel.webContents.send('panel:touch');
  });
  ipcMain.handle('panel:initialize', event => { requirePanel(event); return { ...settings, customApi: apiStore.publicConfig(), shortcuts, cloud: CLOUD, appVersion:app.getVersion(), awarenessPausedUntil: proactive.pausedUntil, awarenessStatus: proactive.inspect() }; });
  ipcMain.handle('panel:api-configure', async (event, patch) => {
    requirePanel(event);
    await proactive.interrupt();
    const value = apiStore.save(patch);
    for (const controller of requests.values()) controller.abort();
    desktopAgent.clearObservationMemory();
    return value;
  });
  ipcMain.handle('panel:configure', async (event, patch) => {
    requirePanel(event);
    if (patch?.windowTextEnabled === true && !settings.windowTextEnabled) {
      const accepted = await dialog.showMessageBox(panel, { type: 'question', title: '读取窗口文字', message: '允许普拉娜理解当前窗口中的可见文字？', detail: '仅在聊天或主动判断时，通过 Windows 辅助功能读取前台窗口的有限可见文字，并交给现有云端模型理解。打开对话框后会使用最近的外部窗口。不截屏、不读取剪贴板或按键，不写入本地日志。密码控件和明显的隐私窗口会跳过，但普通窗口仍可能包含私人文字。可随时关闭或暂停环境感知。图片、游戏和未提供辅助功能的界面可能无法读取。', buttons: ['取消', '开启'], defaultId: 0, cancelId: 0, noLink: true });
      if (accepted.response !== 1) throw Error('未开启窗口文字读取');
    }
    if (patch?.awarenessEnabled === true && !settings.awarenessEnabled) {
      const accepted = await dialog.showMessageBox(panel, { type: 'question', title: '开启普拉娜的环境感知', message: '允许普拉娜留意您正在使用的应用？', detail: '按设定频率在本地读取前台应用名称、窗口标题和空闲状态，默认每秒一次。聊天或主动判断时，必要线索会发送给现有云端模型。不会截屏、录音、读取按键、剪贴板或浏览器登录状态。\n\n隐私窗口会尽量过滤；窗口标题仍可能含有敏感信息。可随时从托盘暂停，锁屏或休眠时停止。', buttons: ['取消', '开启'], defaultId: 0, cancelId: 0, noLink: true });
      if (accepted.response !== 1) throw Error('未开启环境感知');
    }
    const result = await configure(patch);
    return { ...result, awarenessPausedUntil: proactive.pausedUntil };
  });
  ipcMain.handle('panel:pause-awareness', event => { requirePanel(event); pauseAwareness(); return { ...settings, shortcuts, awarenessPausedUntil: proactive.pausedUntil }; });
  ipcMain.on('panel:proactive-accepted', (event, value) => {
    if (!trusted(event) || !value || typeof value.id !== 'string') return;
    const pending = proactiveDeliveries.get(value.id); if (!pending) return;
    clearTimeout(pending.timer); proactiveDeliveries.delete(value.id);
    if (value.accepted === true) recentHistory = [...recentHistory, { role: 'assistant', content: pending.answer.reply }].slice(-20);
    pending.resolve(value.accepted === true);
  });
  ipcMain.on('panel:human-activity', event => { if (trusted(event)) proactive.touch(); });
  ipcMain.on('panel:hide', event => { if (trusted(event)) panel.hide(); });
  ipcMain.on('panel:cancel', (event, id) => { if (trusted(event)) requests.get(id)?.abort(); });
  const companionAvailable = () => Boolean(settings.duoEnabled && settings.duoEvents && !screenLocked && !systemSleeping && !quitting && !liveRoom.running && !panel?.isFocused() && display.isVisible() && powerMonitor.getSystemIdleTime() < 300 && !(settings.proactiveQuietFullscreen && currentObservation()?.fullscreen));
  ipcMain.handle('panel:companion-available', event => { requirePanel(event); return companionAvailable(); });
  ipcMain.handle('panel:live',async(event,{action,room,vision})=>{
    requirePanel(event);
    if(action==='start'){await proactive.interrupt();return liveRoom.start(room,vision);}
    if(action==='stop'){liveRoom.stop();return {running:false};}
    if(action==='show'){liveRoom.show();return;}
    if(action==='poll')return screenLocked||systemSleeping?{running:true,messages:[],error:'锁屏或休眠时暂停读取'}:liveRoom.poll();
    if(action==='frame')return screenLocked||systemSleeping?null:liveRoom.frame();
    throw Error('未知直播操作');
  });
  ipcMain.handle('panel:request', async (event, { route, body, id }) => {
    requirePanel(event);
    const gets = ['/api/state', '/api/inference/config', '/api/inference/health'];
    const posts = ['/api/control', '/api/action', '/api/chat', '/api/tts', '/api/feedback'];
    if (!(body === undefined ? gets : posts).includes(route) || typeof id !== 'string' || id.length > 100 || requests.has(id)) throw new Error('请求格式错误');
    if (body !== undefined && JSON.stringify(body).length > 100000) throw new Error('请求过大');
    const controller = new AbortController(); requests.set(id, controller);
    try {
      if (route !== '/api/chat') {
        const result = await cloudRequest(route, body, controller.signal);
        if (route === '/api/inference/config' && apiStore.publicConfig().channel === 'custom') return { ...result, chatReady: apiStore.publicConfig().ready, textChannel: 'custom' };
        return result;
      }
      body = withEnvironment(body);
      if(body.companionContext){
        if(!companionAvailable()) throw Error('双人随机事件当前不可用');
        await proactive.interrupt();
        controller.signal.throwIfAborted();
        return routeText(body, controller.signal);
      }
      if(body.liveContext){
        if(screenLocked||systemSleeping)throw Error('锁屏或休眠时暂停直播回复');
        return routeText(body,controller.signal);
      }
      if (typeof body.text === 'string' && body.text.trim()) proactive.userMessage();
      await proactive.interrupt();
      if (/^(?:普拉娜[，,。\s]*)?(?:先)?(?:安静|别打扰|不要主动说话|暂时别说话)/u.test(body.text?.trim() || '')) pauseAwareness();
      const answer = await desktopAgent.chat(body, controller.signal);
      recentHistory = [...(Array.isArray(body.history) ? body.history : []).slice(-18), { role: 'user', content: body.text }, { role: 'assistant', content: answer.reply }];
      return answer;
    } finally { requests.delete(id); }
  });
  // Establish the cookie before the display starts its EventSource connection.
  await cloudRequest('/api/control', { zoom: settings.zoom, x: settings.x, y: settings.y }, AbortSignal.timeout(12000)).catch(e => log(e.message));
  createPanel();
  createBubble();
  connectDisplay();
  pointerTimer = setInterval(trackDesktop, 33);
  for (const event of ['lock-screen', 'suspend']) powerMonitor.on(event, () => { if (event === 'lock-screen') screenLocked = true; else systemSleeping = true; syncAwareness(); });
  for (const event of ['unlock-screen', 'resume']) powerMonitor.on(event, () => { if (event === 'unlock-screen') screenLocked = false; else systemSleeping = false; proactive.touch(); syncAwareness(); });
  syncAwareness();
  awarenessTimer = setInterval(() => { syncAwareness(); proactive.tick().catch(() => log('proactive assessment deferred')); notifyAwareness(); }, 1000);
  awarenessTimer.unref();
  uploadHardware({ app, cloudSession, origin: CLOUD, signal: AbortSignal.timeout(12000) }).catch(e => log(e.message));
  checkUpdates().catch(e=>log('update check: '+e.message));
  const updateTimer=setInterval(()=>checkUpdates().catch(e=>log('update check: '+e.message)),30*60*1000);updateTimer.unref();
  log(`ready; shortcuts=${JSON.stringify(shortcuts)}`);
}
app.on('before-quit', event => { if (!exitAnimated && settings?.transitionsEnabled && display?.isVisible() && !installingUpdate) { event.preventDefault(); exitAnimated = true; quitting = true; transitionCharacter(false, () => app.quit()); return; } quitting = true; liveRoom.stop(); foregroundMonitor.stop(); proactive.interrupt(); for (const pending of proactiveDeliveries.values()) { clearTimeout(pending.timer); pending.resolve(false); } proactiveDeliveries.clear(); for (const controller of requests.values()) controller.abort(); clearTimeout(saveTimer); if (settingsFile && settings) { try { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch {} } });
app.on('will-quit', () => { clearInterval(pointerTimer); clearInterval(awarenessTimer); clearInterval(patchRestartTimer); clearTimeout(bubbleTimer); globalShortcut.unregisterAll(); tray?.destroy(); });

function restartForPatch(){
  if(patchRestartTimer)return;
  patchRestartTimer=setInterval(async()=>{
    // Finish speech and wait until the input window is no longer being edited.
    if(installingUpdate||quickBusy||requests.size||proactive.busy||panel?.isFocused()||drag)return;
    clearInterval(patchRestartTimer);patchRestartTimer=null;
    const target=process.env.PORTABLE_EXECUTABLE_FILE||app.getPath('exe');
    try{await restartPortable({target,pid:process.pid,directory:path.join(app.getPath('userData'),'patches')});app.quit();}
    catch(error){log('patch restart deferred: '+error.message);}
  },5000);
  patchRestartTimer.unref();
}
app.on('window-all-closed', () => { if (!quitting) app.quit(); });

// 关闭“自动安装小补丁”时，补丁下载前先征求同意。
// 拒绝过的版本不在后台定时检查中重复询问，用户手动检查更新时再问。
async function confirmPatch(version, manual) {
  const stateFile = path.join(app.getPath('userData'), 'update-state.json');
  let seen = {};
  try { seen = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
  if (!manual && seen.declinedPatch === version) return false;
  const result = await dialog.showMessageBox({
    type: 'question',
    title: '发现补丁 · Pre-Release',
    message: `发现补丁 ${version}，当前 ${app.getVersion()}`,
    detail: '补丁可能替换主程序代码。下载并校验签名后，会在空闲时自动重启生效。\n\n可在“窗口与角色设置 → 外观与启动”中重新开启自动安装。',
    buttons: ['安装补丁', '暂不安装'], defaultId: 0, cancelId: 1, noLink: true
  });
  const accepted = result.response === 0;
  seen.declinedPatch = accepted ? undefined : version;
  try { fs.writeFileSync(stateFile, JSON.stringify(seen)); } catch (error) { log('update state: ' + error.message); }
  return accepted;
}
async function checkUpdates(manual=false){
  if(checkingUpdate||installingUpdate)return;checkingUpdate=true;
  try{
    const response=await cloudSession.fetch(CLOUD+'/api/releases/latest',{redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error('暂时无法检查更新');
    const envelope=await response.json(),manifest=verifyManifest(envelope);
    const fullAvailable=manifest.version&&compareVersions(manifest.version,app.getVersion())>0;
    const baseRoot=global.planaPatchRuntime?.baseRoot||__dirname;
    if(!fullAvailable&&manifest.patch?.baseVersion===require(path.join(baseRoot,'package.json')).version){
      if(compareVersions(manifest.patch.version,app.getVersion())>0){
        // 补丁能替换主进程代码；关闭了自动安装的用户需要逐个确认。
        if (!settings.autoPatch && !(await confirmPatch(manifest.patch.version, manual))) return;
        try{
          const staged=await stagePatch({envelope,baseRoot,currentVersion:app.getVersion(),directory:path.join(app.getPath('userData'),'patches'),cloudSession,origin:CLOUD});
          if(staged){log('patch staged: '+staged.version);restartForPatch();}
        }catch(error){log('silent patch deferred: '+error.message);}
      }
      return;
    }
    const stateFile=path.join(app.getPath('userData'),'update-state.json');let seen={};try{seen=JSON.parse(fs.readFileSync(stateFile,'utf8'));}catch{}
    const available=manifest.version&&compareVersions(manifest.version,app.getVersion())>0;
    const announcement=manifest.announcement||{},unread=announcement.id&&announcement.id!==seen.announcement;
    if(!available&&!unread&&!manual)return;
    if(!available&&!announcement.body){if(manual)await dialog.showMessageBox({type:'info',title:'更新检查',message:'当前已是最新版本 '+app.getVersion(),detail:'更新通道：Pre-Release'});return;}
    const result=await dialog.showMessageBox({type:'info',title:available?'发现新版本 · Pre-Release':announcement.title||'软件公告',message:available?`发现 ${manifest.version}，当前 ${app.getVersion()}`:announcement.title||'软件公告',detail:[announcement.body,available?manifest.notes:'',available?'下载并校验完成后将退出当前程序，安装更新并重新启动。':''].filter(Boolean).join('\n\n'),buttons:available?['下载并更新','稍后']:['知道了'],defaultId:0,cancelId:available?1:0,noLink:true});
    if(announcement.id){seen.announcement=announcement.id;fs.writeFileSync(stateFile,JSON.stringify(seen));}
    if(!available||result.response!==0)return;
    const target=process.env.PORTABLE_EXECUTABLE_FILE;
    if(!target||!fs.existsSync(target))throw Error('自动替换适用于单文件版，请运行 Portable.exe 后再更新');
    installingUpdate=true;
    const directory=path.join(app.getPath('userData'),'updates');
    tray?.setToolTip('普拉娜 · 正在下载更新');
    const source=await downloadUpdate({manifest,cloudSession,origin:CLOUD,directory,onProgress:percent=>tray?.setToolTip(`普拉娜 · 更新下载 ${percent}%`)});
    await installPortable({source,target,pid:process.pid,sha256:manifest.sha256,directory});
    app.quit();
  }catch(error){
    if(manual||installingUpdate)await dialog.showMessageBox({type:'error',title:'更新未完成',message:error.message,detail:'当前版本仍可继续使用，可从托盘菜单重新检查更新。'});
    else log('update check: '+error.message);
  }finally{checkingUpdate=false;installingUpdate=false;updateTray();}
}
