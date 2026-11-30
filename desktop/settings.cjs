const defaults = { width: 420, height: 640, alwaysOnTop: true, clickThrough: false, windowLocked: false,
  autoStart: false, autoPatch: true, transitionsEnabled: true, bubbleAlwaysOnTop: true, timeAwareness: true,
  renderScale: 1.5, panelWidth: 520, panelHeight: 760, panelOpacity: .96,
  duoEnabled: false, duoEvents: false, duoInterval: 600, chatVoice: true,
  liveProbability: 25, liveInterval: 30, liveVision: false, liveRoom: '',
  mouseTracking: true, headpat: true, touchVoice: true, hoverDialog: true, agentEnabled: false,
  awarenessEnabled: false, proactiveEnabled: false, proactiveVoice: false, proactiveQuietFullscreen: true, proactiveInterval: 45,
  awarenessPollSeconds: 1, proactiveCooldown: 180, windowTextEnabled: false,
  dialogWidth: 340, dialogFontSize: 13, dialogX: 0, dialogY: 12,
  subtitleFontSize: 16, subtitleX: 0, subtitleY: 0, subtitleWidth: 55,
  subtitlesEnabled: true, subtitleMaxLines: 3, subtitleSilentSeconds: 6, subtitleTailSeconds: .8,
  aronaWidth: 420, aronaHeight: 640, aronaZoom: 1, aronaX: 0, aronaY: 0, aronaWindowX: null, aronaWindowY: null,
  zoom: 1, x: 0, y: 0, windowX: null, windowY: null };
function validateSettings(value, previous = defaults) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('设置格式错误');
  const result = { ...previous };
  for (const [key, entry] of Object.entries(value)) {
    if (!Object.hasOwn(defaults, key)) throw new Error('未知设置');
    if (['autoStart', 'autoPatch', 'transitionsEnabled', 'bubbleAlwaysOnTop', 'timeAwareness', 'duoEnabled', 'duoEvents', 'chatVoice', 'liveVision', 'alwaysOnTop', 'clickThrough', 'windowLocked', 'mouseTracking', 'headpat', 'touchVoice', 'hoverDialog', 'agentEnabled', 'awarenessEnabled', 'proactiveEnabled', 'proactiveVoice', 'proactiveQuietFullscreen', 'windowTextEnabled', 'subtitlesEnabled'].includes(key)) {
      if (typeof entry !== 'boolean') throw new Error('开关设置错误');
    } else if (key === 'liveRoom') {
      if (typeof entry !== 'string' || entry.length > 100 || /[\x00-\x1f]/u.test(entry)) throw new Error('直播间设置错误');
    } else if (['windowX', 'windowY', 'aronaWindowX', 'aronaWindowY'].includes(key)) {
      if (entry !== null && (!Number.isInteger(entry) || Math.abs(entry) > 100000)) throw new Error('窗口位置错误');
    } else {
      const [min, max] = ({ renderScale: [1, 2], panelWidth: [400, 1200], panelHeight: [560, 1400], panelOpacity: [.75, 1], duoInterval: [180, 3600], liveProbability: [5, 100], liveInterval: [15, 300], width: [240, 1800], height: [320, 2000], zoom: [.5, 2.5], x: [-1, 1], y: [-1, 1],
        dialogWidth: [240, 650], dialogFontSize: [11, 24], dialogX: [-1000, 1000], dialogY: [-1000, 1000],
        subtitleFontSize: [12, 64], subtitleX: [-40, 40], subtitleY: [-40, 90], subtitleWidth: [30, 95], subtitleMaxLines: [2, 8], subtitleSilentSeconds: [2, 15], subtitleTailSeconds: [0, 5], proactiveInterval: [15, 1800], awarenessPollSeconds: [1, 10], proactiveCooldown: [60, 1800] })[key.startsWith('arona') ? key[5].toLowerCase() + key.slice(6) : key];
      if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < min || entry > max || (['width', 'height', 'aronaWidth', 'aronaHeight', 'subtitleMaxLines'].includes(key) && !Number.isInteger(entry))) throw new Error('设置超出范围');
    }
    result[key] = entry;
  }
  return result;
}
function migrateAwarenessSettings(stored) {
  // .006 had no sampling/cooldown controls. Replace only its old default delay.
  if (stored.awarenessPollSeconds === undefined && stored.proactiveInterval === 300) return { ...stored, proactiveInterval: defaults.proactiveInterval };
  return { ...stored };
}
function visibleBounds(settings, displays) {
  const primary = displays[0].workArea;
  const width = Math.min(settings.width, primary.width), height = Math.min(settings.height, primary.height);
  let x = settings.windowX ?? primary.x + primary.width - width - 32;
  let y = settings.windowY ?? primary.y + primary.height - height - 24;
  if (!displays.some(({ workArea: a }) => x + width > a.x + 48 && x < a.x + a.width - 48 && y + height > a.y + 48 && y < a.y + a.height - 48)) {
    x = primary.x + primary.width - width; y = primary.y + primary.height - height;
  }
  return { x, y, width, height };
}
// Recover each valid preference independently when an old or corrupt entry exists.
function restoreSettings(stored) {
  let result = { ...defaults };
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return result;
  for (const [key, value] of Object.entries(migrateAwarenessSettings(stored))) {
    try { result = validateSettings({ [key]: value }, result); } catch {}
  }
  return result;
}
function loginItemSettings(enabled, env = process.env, executable = process.execPath, packaged = true) {
  const target = env.PORTABLE_EXECUTABLE_FILE || executable;
  if (enabled && !packaged) throw new Error('开机自启动仅支持打包后的客户端');
  return { openAtLogin: enabled, path: target, args: [] };
}
function characterProfile(settings, character) {
  const result = { ...settings, fixedCharacter: character };
  if (character === 'arona') for (const key of ['width', 'height', 'zoom', 'x', 'y', 'windowX', 'windowY']) result[key] = settings['arona' + key[0].toUpperCase() + key.slice(1)];
  return result;
}
function characterPatch(character, patch) {
  return Object.fromEntries(Object.entries(patch).map(([key, value]) => [character === 'arona' ? 'arona' + key[0].toUpperCase() + key.slice(1) : key, value]));
}
module.exports = { characterProfile, characterPatch, defaults, validateSettings, visibleBounds, migrateAwarenessSettings, restoreSettings, loginItemSettings };
