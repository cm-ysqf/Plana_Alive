// Main-process only. No arbitrary command, executable path or file-content access.
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { readWeb, searchWeb } = require('./web-reader.js');
const folders = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'];
const apps = { calculator: 'calc.exe', notepad: 'notepad.exe', explorer: 'explorer.exe', task_manager: 'Taskmgr.exe', settings: null };
const labels = { time: '查询时间', system_info: '查询电脑配置', disk_space: '查询磁盘空间', processes: '查询运行程序', current_context: '查看当前应用', list_files: '查看文件夹', open_folder: '打开文件夹', open_app: '打开程序', open_url: '打开网页', search_web: '网页搜索', read_web: '阅读网页' };
// 每次执行前都要用户确认的工具。打开类操作会改变桌面状态；
// 文件名和程序名属于个人信息，读取结果会发给对话模型，所以同样先确认。
const confirmedTools = ['open_app', 'open_folder', 'open_url', 'list_files', 'processes'];
const disclosedTools = ['list_files', 'processes'];
function validateCall(call) {
  if (!call || typeof call !== 'object' || Array.isArray(call) || Object.keys(call).some(k => !['name', 'args'].includes(k)) || !Object.hasOwn(labels, call.name)) throw Error('不支持的本机工具');
  const args = call.args ?? {};
  const key = ['list_files', 'open_folder'].includes(call.name) ? 'folder' : call.name === 'open_app' ? 'app' : ['open_url', 'read_web'].includes(call.name) ? 'url' : call.name === 'search_web' ? 'query' : null;
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== (key ? 1 : 0) || (key && !Object.hasOwn(args, key))) throw Error('本机工具参数无效');
  if (key === 'folder' && !folders.includes(args.folder)) throw Error('仅支持常用文件夹');
  if (key === 'app' && !Object.hasOwn(apps, args.app)) throw Error('程序不在允许列表');
  if (['url', 'query'].includes(key) && (typeof args[key] !== 'string' || !args[key].trim() || args[key].length > (key === 'url' ? 2048 : 200) || /[\x00-\x1f\x7f]/u.test(args[key]))) throw Error('网页参数无效');
  if (key === 'url') { const url = new URL(args.url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('仅支持普通 HTTP(S) 网页'); }
  return { name: call.name, args: { ...args } };
}
function powershell(script, signal) {
  return new Promise((resolve, reject) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from("$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + script, 'utf16le').toString('base64')],
    { timeout: 8000, maxBuffer: 32000, windowsHide: true, encoding: 'utf8', signal },
    (error, stdout) => error ? reject(Error('系统查询失败或超时')) : (() => { try { resolve(JSON.parse(stdout.replace(/^\uFEFF/, ''))); } catch { reject(Error('系统查询结果无效')); } })()));
}
function launch(executable) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.once('error', () => reject(Error('程序启动失败')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
function createDesktopAgent({ app, shell, confirm, cloudChat, enabled, observation = () => null, context = async () => observation(), memoryAllowed = () => true, now = Date.now, status = () => {}, audit = () => {}, query = powershell, start = launch, readDirectory = fs.readdir, readPage = readWeb, search = searchWeb }) {
  let busy = false;
  let observedText = [];
  function clearObservationMemory() { observedText = []; }
  function previousObservations() {
    if (!enabled() || !memoryAllowed()) clearObservationMemory();
    observedText = observedText.filter(value => now() - value.content.at >= 0 && now() - value.content.at <= 10 * 60000);
    return observedText.map(value => structuredClone(value));
  }
  async function readContext(signal) {
    const value = await context(signal);
    signal.throwIfAborted();
    previousObservations();
    if (enabled() && memoryAllowed() && value?.content?.status === 'readable' && value.content.text.trim()) {
      const copy = JSON.parse(JSON.stringify(value));
      // Keep the original read time; a later failure must not erase a genuine read.
      observedText = observedText.filter(old => old.app !== copy.app || old.title !== copy.title || old.content.text !== copy.content.text);
      observedText.push(copy); observedText = observedText.slice(-3);
    }
    return value;
  }
  async function execute(raw, signal, userText) {
    const call = validateCall(raw), { name, args } = call;
    const check = () => { signal.throwIfAborted(); if (!enabled()) throw Error('本机助手已关闭'); };
    check(); status('普拉娜 · ' + labels[name] + '…');
    if (confirmedTools.includes(name)) {
      const target = args.url || args.query || args.app || args.folder || '内存占用最高的 15 个程序';
      const disclosure = disclosedTools.includes(name) ? '\n\n读取到的名称会发送给对话模型用于回答。' : '';
      const accepted = await confirm({
        title: '普拉娜 · 本机操作确认',
        message: labels[name],
        detail: `操作目标：${target}\n\n您本轮的请求：${String(userText ?? '').slice(0, 500)}\n\n仅执行这一次操作。${disclosure}`
      });
      check();
      if (!accepted) return { call, ok: false, error: '老师取消了此操作，不要再次请求或改用其他工具执行同一目标' };
    }
    let data;
    switch (name) {
      case 'current_context': data = await readContext(signal); if (!data) throw Error('环境感知未开启、已暂停或当前窗口不适合读取'); break;
      case 'time': data = { iso: new Date().toISOString(), local: new Date().toLocaleString('zh-CN'), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }; break;
      case 'system_info': {
        const cpus = os.cpus();
        data = { platform: os.platform(), release: os.release(), architecture: os.arch(), cpu: cpus[0]?.model || '未知', logicalCores: cpus.length, totalMemoryGiB: +(os.totalmem() / 2 ** 30).toFixed(2), availableMemoryGiB: +(os.freemem() / 2 ** 30).toFixed(2), uptimeHours: +(os.uptime() / 3600).toFixed(2) }; break;
      }
      case 'disk_space': data = await query("@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace) | ConvertTo-Json -Compress", signal); break;
      case 'processes': data = await query('@(Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 15 ProcessName,@{n="memoryMiB";e={[math]::Round($_.WorkingSet64/1MB,1)}}) | ConvertTo-Json -Compress', signal); break;
      case 'list_files': {
        const entries = await readDirectory(app.getPath(args.folder), { withFileTypes: true }); check();
        data = { folder: args.folder, total: entries.length, entries: entries.slice(0, 40).map(e => ({ name: e.name.slice(0, 160), type: e.isDirectory() ? 'folder' : 'file' })), truncated: entries.length > 40 }; break;
      }
      case 'open_folder': { const error = await shell.openPath(app.getPath(args.folder)); if (error) throw Error('文件夹打开失败'); data = { opened: args.folder }; break; }
      case 'open_app':
        if (args.app === 'settings') await shell.openExternal('ms-settings:');
        else await start(path.join(process.env.SystemRoot || 'C:\\Windows', args.app === 'explorer' ? '' : 'System32', apps[args.app]));
        data = { launched: args.app }; break;
      case 'open_url':
        await shell.openExternal(new URL(args.url).href);
        data = { opened: args.url };
        try { data.page = await readPage(args.url, signal); } catch { data.notice = '网页已打开，但正文读取失败；不要声称读过正文，可以换用公开来源继续查询'; }
        break;
      case 'read_web': data = await readPage(args.url, signal); break;
      case 'search_web': data = await search(args.query, signal); break;
    }
    check();
    const limit = name === 'current_context' ? 9000 : 3000;
    if (JSON.stringify(data).length > limit) data = { truncated: true, preview: JSON.stringify(data).slice(0, limit - 500) };
    return { call, ok: true, data };
  }
  async function chat(body, signal, options = {}) {
    if (!enabled()) { const { desktop, ...plain } = body; return cloudChat(plain, signal); }
    if (busy) throw Error('本机助手正在处理上一项请求');
    busy = true;
    try {
      const results = [], seen = new Set();
      const { desktop, ...plain } = body;
      const budget = 4;
      for (let round = 0; round <= budget; round++) {
        signal.throwIfAborted();
        if (!enabled()) throw Error('本机助手已关闭');
        let answer;
        const prior = previousObservations();
        const currentObservation = await readContext(signal);
        const proactive = Boolean(options.proactive);
        const capabilities = proactive ? ['time', 'system_info', 'current_context'] : Object.keys(labels);
        try { answer = await cloudChat({ ...plain, desktop: { round, budget, results, capabilities, ...(currentObservation ? { observation: currentObservation } : {}), ...(prior.length && memoryAllowed() ? { previousObservations: prior } : {}), ...(proactive ? { proactive: true } : {}) } }, signal); }
        catch (error) {
          signal.throwIfAborted();
          if (proactive) return { quiet: true };
          if (!results.length) throw error;
          // A final provider failure must not hide an action already performed.
          return { reply: '老师，本机处理结果：' + results.map(r => labels[r.call.name] + (r.ok ? '已完成' : '未完成')).join('；') + '。云端回复暂时失败，请稍后再试。', speech: '先生、端末での処理結果を表示しました。応答サービスとの接続を確認してください。', control: { emotion: 'neutral', intensity: 0.4, actions: [] } };
        }
        signal.throwIfAborted();
        if (!Array.isArray(answer.tools) || answer.tools.length > 3) throw Error('本机助手协议无效');
        if (!answer.tools.length) { const { tools, ...reply } = answer; return reply; }
        if (round === budget) throw Error('本机助手操作次数已用完');
        // Validate the entire batch before executing any member.
        const calls = answer.tools.map(validateCall);
        if (calls.some(call => !capabilities.includes(call.name))) throw Error('此轮未授权该操作');
        for (const call of calls) {
          signal.throwIfAborted();
          const key = JSON.stringify(call);
          let result;
          if (seen.has(key)) result = { call, ok: false, error: '同一轮不重复执行已处理的工具' };
          else {
            seen.add(key);
            try { result = await execute(call, signal, plain.text); }
            catch (error) { signal.throwIfAborted(); result = { call, ok: false, error: '本机查询或操作失败：' + error.message.slice(0, 200) }; }
          }
          results.push(result);
          // Keep cumulative evidence within the cloud's bounded request size.
          if (JSON.stringify(results).length > 42000) for (const old of results.slice(0,-1)) if (old.data) old.data = { preview: JSON.stringify(old.data).slice(0,1000), truncated: true };
          audit({ time: new Date().toISOString(), tool: call.name, ok: result.ok });
          status('普拉娜 · ' + labels[call.name] + (result.ok ? '已完成' : '未完成：' + result.error));
        }
      }
    } finally { busy = false; }
  }
  return { chat, execute, clearObservationMemory };
}
module.exports = { createDesktopAgent, validateCall };
