import { Conversation, startPlayback } from './shared/conversation.js';
import { AudioDriver } from './shared/audio.js';
import { ReplyLifetime } from './shared/reply-lifetime.js';
import { SpeechMouth } from './shared/speech-performance.js';
import {createLiveController} from './live-controller.js';
import {createCompanionController} from './companion-controller.js';
const $ = id => document.getElementById(id);
const bridge = window.plana, player = $('audio');
const switches = ['autoStart', 'autoPatch', 'transitionsEnabled', 'bubbleAlwaysOnTop', 'timeAwareness', 'duoEnabled', 'duoEvents', 'alwaysOnTop', 'clickThrough', 'windowLocked', 'subtitlesEnabled', 'hoverDialog', 'mouseTracking', 'headpat', 'touchVoice', 'agentEnabled', 'awarenessEnabled', 'windowTextEnabled', 'proactiveEnabled', 'proactiveVoice', 'proactiveQuietFullscreen'];
const layoutKeys = ['dialogWidth', 'dialogFontSize', 'dialogX', 'dialogY', 'subtitleMaxLines', 'subtitleSilentSeconds', 'subtitleTailSeconds', 'subtitleFontSize', 'subtitleWidth', 'subtitleX', 'subtitleY'];
let state, config, objectURL, sequence = 0, patchTimer, pendingPatch = {}, sending = false, ready = false, inputEpoch = 0, touchController, statusError = false;
let appVersion='0.3.8.001';
let subtitleTiming = { silentMaxMs: 6000, audioTailMs: 800 };
let apiSettings = { channel: 'cloud' };
// Group the existing controls without cloning inputs or losing their handlers.
const settingsPage = $('settings-page'), settingsGroups = [];
let group;
for (const child of [...settingsPage.children]) {
  if (child.tagName === 'H2') {
    group = document.createElement('details'); group.className = 'settings-card';
    const summary = document.createElement('summary'); summary.textContent = child.textContent;
    if (child.id) summary.id = child.id;
    group.append(summary); child.replaceWith(group); settingsGroups.push(group);
  } else if (group && child.id !== 'settings-status') group.append(child);
}
settingsGroups[0].open = true;
const filterSettings = () => {
  const query = $('settings-search').value.trim().toLocaleLowerCase(); let count = 0;
  for (const item of settingsGroups) {
    if (query && !item.dataset.searchOpen) item.dataset.searchOpen = String(item.open);
    item.hidden = !item.textContent.toLocaleLowerCase().includes(query);
    if (query && !item.hidden) item.open = true;
    if (!query && item.dataset.searchOpen) { item.open = item.dataset.searchOpen === 'true'; delete item.dataset.searchOpen; }
    if (!item.hidden) count++;
  }
  $('settings-empty').hidden = count > 0;
};
$('settings-search').oninput = filterSettings;
for (const item of settingsGroups) {
  const button = document.createElement('button'); button.textContent = item.firstElementChild.textContent;
  button.onclick = () => { $('settings-search').value = ''; filterSettings(); item.open = true; item.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  $('settings-shortcuts').append(button);
}
const say = text => {
  $('status').textContent = text; $('message').title = text; $('send').title = text;
  $('quick-status').textContent = text;
  statusError = /失败|未配置|无法|超时|连接失败/.test(text);
  $('quick-status').classList.toggle('error', statusError);
  bridge.activity({ phase: 'status', text });
};
bridge.onAgentStatus?.(text => { say(text); $('agent-status').textContent = text; });
function renderAwarenessStatus(value) {
  $('awareness-status').textContent = value.reason;
  const age = value.lastObservationAt ? Math.max(0, Math.round((Date.now() - value.lastObservationAt) / 1000)) + ' 秒前' : '暂无';
  $('awareness-detail').textContent = `最近观察：${age} · 已判断 ${value.checks} 次 · 主动开口 ${value.spoken} 次${Number.isInteger(value.unanswered) ? ` · 未获回应 ${value.unanswered}/${value.unansweredLimit} 次` : ''}${value.lastOutcome ? ' · ' + value.lastOutcome : ''}${value.windowTextStatus ? ' · ' + value.windowTextStatus : ''}`;
}
bridge.onAwarenessStatus?.(renderAwarenessStatus);
const request = async (route, body, signal) => {
  const id = `request-${++sequence}`;
  const cancel = () => bridge.cancel(id);
  signal?.throwIfAborted(); signal?.addEventListener('abort', cancel, { once: true });
  try { const value = await bridge.request(route, body, id); signal?.throwIfAborted(); return value; }
  finally { signal?.removeEventListener('abort', cancel); }
};
const applyState = next => {
  if (state && next.revision < state.revision) return;
  lifetime.observe(state, next); state = next;
};
const pose = async (value, signal) => {
  if (value.character && value.character !== state?.character) { clearTimeout(patchTimer); pendingPatch = {}; mouth.reset(); }
  applyState(await request('/api/control', value, signal)); if (value.subtitle) lifetime.refreshSubtitle();
};
const lifetime = new ReplyLifetime({ readState: () => state, pose, timing: () => subtitleTiming, onError: error => say(error.message) });
const mouth = new SpeechMouth();
const audio = new AudioDriver({
  mouth: (amount, features) => { if (state?.mouthMode === 'auto') queuePose(mouth.sample(state, amount, features, performance.now())); },
  meter: () => {}, status: () => {}
});
function queuePose(value) { Object.assign(pendingPatch, value); clearTimeout(patchTimer); patchTimer = setTimeout(flush, 30); }
async function flush() {
  if (sending || !Object.keys(pendingPatch).length) return;
  sending = true; const patch = pendingPatch; pendingPatch = {};
  try { await pose(patch); } catch (e) { say(e.message); }
  finally { sending = false; if (Object.keys(pendingPatch).length) flush(); }
}
function stopLocal() {
  touchController?.abort(); touchController = null;
  conversation?.cancel(); lifetime.cancel(); lifetime.audioEnded(); mouth.reset(); player.pause(); audio.stop();
}
function addEntry(user, reply) {
  const welcome = $('chat-log').querySelector('.welcome'); welcome?.remove();
  const entry = document.createElement('div'); entry.className = 'chat-entry';
  for (const [label, text] of user === '（双人闲聊）' ? [[(state?.character === 'arona' ? '阿罗娜' : '普拉娜') + ' · 闲聊', reply]] : user === '（普拉娜主动问话）' ? [['普拉娜 · 主动', reply]] : [[user.startsWith('直播弹幕：')?'观众':'老师',user.startsWith('直播弹幕：')?user.slice(5):user], [state?.character === 'arona' ? '阿罗娜' : '普拉娜', reply]]) {
    const paragraph = document.createElement('p'), name = document.createElement('strong'); name.textContent = label + '：';
    paragraph.append(name, document.createTextNode(text)); entry.append(paragraph);
  }
  $('chat-log').append(entry);
  while ($('chat-log').children.length > 30) $('chat-log').firstElementChild.remove();
  $('chat-log').scrollTop = $('chat-log').scrollHeight;
}
const conversation = new Conversation({ request, pose, prepare: () => audio.ensureContext(), stop: stopLocal,
  begin: voice => { if (voice) lifetime.expectAudio(); },
  failed: () => { statusError = true; lifetime.audioEnded(); }, status: say, reply: addEntry,
  play: async (value, signal, onStarted, waitForEnd) => {
    if (objectURL) URL.revokeObjectURL(objectURL);
    const bytes = Uint8Array.from(atob(value.audio), c => c.charCodeAt(0));
    objectURL = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })); player.src = objectURL;
    await audio.file(player); signal.throwIfAborted();
    await startPlayback(player, signal, onStarted, waitForEnd);
  }
});
let liveAbort,liveHistory=[],liveControls=[];
const live=createLiveController({
  poll:()=>bridge.live({action:'poll'}),frame:()=>bridge.live({action:'frame'}),
  blocked:()=>!ready||!!conversation.controller||!!liveAbort||duo.inspect().busy||touchPlaying||!player.paused||$('send').disabled||!!$('message').value.trim(),
  changed:value=>{$('live-status').textContent=(value.enabled?`已读取 ${value.received} 条新弹幕 · 已回复 ${value.replied} 次`:'直播模式已停止')+(value.error?' · '+value.error:'')+(value.enabled&&value.chatFound===false?' · 等待新弹幕，或在直播间完成登录':'');},
  reply:async context=>{
    liveAbort=new AbortController();const controller=liveAbort,epoch=++inputEpoch;
    $('send').disabled=true;bridge.activity({phase:'begin'});
    try{
      const answer=await request('/api/chat',{text:'直接回答这位观众的弹幕。',character:'plana',history:liveHistory.slice(-8),liveContext:{...context,performanceVersion:1,recentControls:liveControls}},controller.signal);
      controller.signal.throwIfAborted();
      liveHistory=[...liveHistory,{role:'user',content:context.message},{role:'assistant',content:answer.reply}].slice(-8);
      await pose({character:'plana'},controller.signal);
      await conversation.run('直播弹幕：'+context.message,'plana',true,$('voice-enabled').checked,{answer});
      controller.signal.throwIfAborted();
      liveControls=[...liveControls,...(answer.segments?.some(part=>part.control)?answer.segments.filter(part=>part.control).map(part=>part.control):[answer.control]).filter(Boolean)].slice(-4);
    }finally{if(liveAbort===controller)liveAbort=null;if(epoch===inputEpoch){$('send').disabled=!ready;bridge.activity({phase:'end'});}}
  }
});
const duo = createCompanionController({
  blocked: () => !ready || live.inspect().enabled || !!conversation.controller || !!liveAbort || touchPlaying || !player.paused || $('send').disabled || !!$('message').value.trim(),
  available: () => bridge.companionAvailable(),
  status: text => { $('duo-status').textContent = text; },
  speak: async ({ character, topic, previous }, signal) => {
    const epoch = ++inputEpoch; statusError = false; $('send').disabled = true; bridge.activity({ phase: 'begin' });
    const cancel = () => stopLocal(); signal.addEventListener('abort', cancel, { once: true });
    try {
      const answer = await request('/api/chat', { text: '与另一位角色自然接话。', character, history: [], companionContext: { topic, previous } }, signal);
      signal.throwIfAborted();
      await pose({ character }, signal);
      await conversation.run('（双人闲聊）', character, true, $('voice-enabled').checked, { answer });
      signal.throwIfAborted();
      if (statusError) throw Error('本轮播放未完成');
      if (!$('voice-enabled').checked) await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, lifetime.textDelay(answer.reply));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      });
      return answer.reply;
    } finally { signal.removeEventListener('abort', cancel); if (epoch === inputEpoch) { $('send').disabled = !ready; bridge.activity({ phase: 'end' }); } }
  }
});
const duoTimer = setInterval(() => duo.tick(), 5000);
$('live-start').onclick=async()=>{
  duo.touch();
  $('live-start').disabled=true;
  liveControls=[];
  try{await bridge.configure({liveRoom:$('live-room').value,liveVision:$('live-vision').checked,liveProbability:Number($('live-probability').value),liveInterval:Number($('live-interval').value)});inputEpoch++;live.stop();liveAbort?.abort();liveHistory=[];stopLocal();$('send').disabled=!ready;bridge.activity({phase:'end'});await bridge.live({action:'start',room:$('live-room').value,vision:$('live-vision').checked});live.start({probability:Number($('live-probability').value)/100,interval:Number($('live-interval').value)});}
  catch(e){$('live-status').textContent=e.message;}finally{$('live-start').disabled=false;}
};
$('live-stop').onclick=()=>{inputEpoch++;live.stop();liveAbort?.abort();stopLocal();$('send').disabled=!ready;bridge.activity({phase:'end'});bridge.live({action:'stop'}).catch(e=>say(e.message));};
$('live-show').onclick=()=>bridge.live({action:'show'}).catch(e=>say(e.message));
setInterval(()=>live.tick(),2000);
bridge.onProactive?.(async ({ id, answer, voice }) => {
  const accepted = !live.inspect().enabled && !$('live-start').disabled && ready && config?.chatReady && !conversation.controller && !touchPlaying && player.paused && !$('message').value.trim() && $('send').disabled === false;
  bridge.proactiveAccepted(id, Boolean(accepted));
  if (!accepted) return;
  const epoch = ++inputEpoch;
  bridge.activity({ phase: 'proactive-begin' });
  try {
    await pose({character:'plana'});
    await conversation.run('', 'plana', true, Boolean(voice), { answer, proactive: true });
  } finally { if (epoch === inputEpoch) { $('send').disabled = !ready; bridge.activity({ phase: 'end' }); } }
});
player.onplaying = () => lifetime.audioStarted();
player.onended = () => { audio.stop(); lifetime.audioEnded(); say('播放结束'); };
player.onerror = () => { audio.stop(); lifetime.audioEnded(); say('语音播放失败，请重试'); };
async function stop() { inputEpoch++; liveAbort?.abort(); stopLocal(); $('send').disabled = !ready; bridge.activity({ phase: 'end' }); bridge.humanActivity?.(); try { await request('/api/action', { action: 'stop' }); } catch (e) { say(e.message); } }
async function send() {
  duo.touch(true);
  const text = $('message').value.trim(); if (!text) return;
  if (!ready) return say('尚未连接云端，请右键选择重新连接');
  if ($('send').disabled) return;
  if ($('mode').value === 'chat' && !config?.chatReady) return say('服务器尚未配置聊天接口，请先使用台词语音或字幕。');
  const epoch = ++inputEpoch;
  statusError = false;
  $('send').disabled = true;
  bridge.activity({ phase: 'begin' });
  $('message').setAttribute('aria-busy', 'true');
  say('正在发送…');
  try {
    // Refresh revisions after settings or other views have changed this session.
    applyState(await request('/api/state'));
    if (epoch !== inputEpoch) return;
    const character = $('chat-character').value;
    if (state.character !== character) await pose({character});
    if ($('mode').value === 'subtitle') { stopLocal(); await pose({ subtitle: text }); say('字幕已显示'); }
    else await conversation.run(text, character, $('mode').value === 'chat', $('mode').value === 'voice' || $('voice-enabled').checked);
  } catch (e) { say(e.message); statusError = true; }
  finally {
    if (epoch === inputEpoch && !statusError && $('message').value.trim() === text) { $('message').value = ''; $('count').textContent = '0 / 200'; }
    $('send').disabled = !ready; $('message').setAttribute('aria-busy', 'false');
    bridge.activity({ phase: 'end' });
  }
}
$('send').onclick = send; $('stop').onclick = () => { duo.touch(); stop(); };
$('message').oninput = () => { duo.touch(); $('count').textContent = `${$('message').value.length} / 200`; bridge.humanActivity?.(); };
$('message').onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); } };
$('clear').onclick = () => { stop(); conversation.clear(); $('chat-log').replaceChildren(); };
function modeHint() {
  $('message').placeholder = $('mode').value === 'subtitle' ? '想显示些什么？' : ($('chat-character').value === 'arona' ? '想对阿罗娜说些什么？' : '想对普拉娜说些什么？');
  $('chat-hint').textContent = $('mode').value === 'chat' ? (apiSettings.channel === 'custom' ? '使用你的 API 生成台词与表情，内置服务器继续处理语音。' : '发送后会请求内置聊天模型，回复可自动播放语音。') : $('mode').value === 'voice' ? '当前声音模型使用日语。语音准备好后，角色才会显示字幕并开口。' : '只显示文字，不生成语音。';
  $('voice-enabled').disabled = $('mode').value !== 'chat';
}
$('mode').onchange = modeHint;
$('chat-character').onchange = modeHint;
function tab(name) {
  for (const page of ['chat', 'settings']) { $(`${page}-page`).hidden = page !== name; $(`tab-${page}`).classList.toggle('selected', page === name); $(`tab-${page}`).setAttribute('aria-selected', String(page === name)); }
  if (name === 'chat' && document.hasFocus()) $('message').focus();
}
$('tab-chat').onclick = () => tab('chat'); $('tab-settings').onclick = () => tab('settings');
bridge.onTab(tab); bridge.onStop(() => { inputEpoch++; stopLocal(); });
bridge.onMode(value => {
  if (['plana', 'arona'].includes(value.character)) { $('chat-character').value = value.character; modeHint(); }
  document.body.classList.toggle('quick', value.quick);
  document.documentElement.classList.toggle('quick', value.quick);
  document.body.classList.toggle('compact', Boolean(value.quick && value.compact));
  if (value.fontSize) document.documentElement.style.setProperty('--quick-font', value.fontSize + 'px');
});
$('hide-panel').onclick = () => bridge.hide();
const touchLines = [
  ['老师可以在这里处理各种各样的工作。', '03'], ['老师，请选择您需要执行的工作。', '03'],
  ['这些是需要解决的工作。那就拜托您了。', '03'], ['混乱，该行动无法理解。请不要戳我，会出现故障。', '13'],
  ['我明白了。老师现在无事可做，很无聊。', '12']
];
let touchIndex = 0, touchPlaying = false;
bridge.onTouch(async () => {
  if (!ready || touchPlaying || conversation.controller || !player.paused) return;
  touchPlaying = true;
  const index = touchIndex++ % touchLines.length;
  try {
    inputEpoch++; stopLocal();
    touchController = new AbortController(); const signal = touchController.signal;
    applyState(await request('/api/state', undefined, signal));
    if (state.character !== 'plana') return;
    await audio.ensureContext(); signal.throwIfAborted(); lifetime.expectAudio();
    player.src = `voices/np0035_work_talk_${index + 1}.ogg`;
    await audio.file(player);
    await startPlayback(player, signal, async () => { await pose({ mouthMode: 'auto', expression: touchLines[index][1], subtitle: touchLines[index][0] }, signal); });
    say('正在播放原壁纸互动台词');
  } catch (e) { if (e.name !== 'AbortError') { lifetime.audioEnded(); say(e.message); } }
  finally { touchPlaying = false; }
});
function renderSettings(value) {
  $('chat-character').querySelector('[value=arona]').disabled = !value.duoEnabled;
  if (!value.duoEnabled) $('chat-character').value = 'plana';
  duo.configure(value);
  document.documentElement.style.setProperty('--panel-opacity', value.panelOpacity ?? .96);
  if (document.activeElement !== $('voice-enabled')) $('voice-enabled').checked = value.chatVoice ?? true;
  for (const [id, key] of [['live-room','liveRoom'],['live-probability','liveProbability'],['live-interval','liveInterval']]) if (value[key] !== undefined && document.activeElement !== $(id)) $(id).value = value[key];
  $('live-vision').checked = value.liveVision ?? false;
  if (value.customApi) renderApi(value.customApi);
  subtitleTiming = { silentMaxMs: (value.subtitleSilentSeconds ?? 6) * 1000, audioTailMs: (value.subtitleTailSeconds ?? .8) * 1000 };
  for (const key of switches) $(key).checked = value[key];
  for (const key of ['panelWidth', 'panelHeight', 'panelOpacity', 'renderScale', 'duoInterval', 'aronaWidth', 'aronaHeight', 'width', 'height', 'zoom', 'x', 'y', 'proactiveInterval', 'awarenessPollSeconds', 'proactiveCooldown', ...layoutKeys]) if (document.activeElement !== $(key)) $(key).value = value[key];
  if (document.activeElement !== $('aronaZoom')) $('aronaZoom').value = Math.round(value.aronaZoom * 100);
  if (document.activeElement !== $('zoom-percent')) $('zoom-percent').value = Math.round(value.zoom * 100);
  document.documentElement.style.setProperty('--dialog-font', value.dialogFontSize + 'px');
  values();
  $('awareness-status').textContent = Date.now() < (value.awarenessPausedUntil || 0) ? '已暂停，30 分钟后恢复；也可从托盘立即恢复。' : !value.agentEnabled ? '本机助手已关闭。' : !value.awarenessEnabled ? '环境感知未开启。' : value.proactiveEnabled ? '正在留意环境；有合适的话题才会主动开口。' : '环境感知已开启，主动问话已关闭。';
  if (value.awarenessStatus) renderAwarenessStatus(value.awarenessStatus);
  $('shortcut-hint').textContent = value.shortcuts?.clickThrough ? `${value.shortcuts.clickThrough} 切换穿透；${value.shortcuts.messages ? value.shortcuts.messages + ' 打开发送消息。' : '托盘菜单可打开发送消息。'}托盘菜单也可恢复点击。` : '穿透快捷键被其他软件占用，请使用任务栏托盘菜单恢复点击。';
}
bridge.onSettings(renderSettings);
function renderApi(value) {
  apiSettings = value;
  $('api-channel').value = value.channel;
  $('api-url').value = value.url || ''; $('api-model').value = value.model || '';
  $('api-prompt-mode').value = value.promptMode || 'system'; $('api-key').value = '';
  $('api-key').placeholder = value.hasApiKey ? '已加密保存；留空保留，输入则替换' : '输入 Key；本地免密服务可留空';
  $('api-custom-fields').hidden = value.channel !== 'custom';
  $('api-status').textContent = value.error || (value.channel === 'custom' ? `当前使用我的 API · ${value.model}${value.hasApiKey ? ' · Key 已加密保存' : ' · 未设置 Key'}` : '当前使用内置服务器');
}
$('api-channel').onchange = () => { $('api-custom-fields').hidden = $('api-channel').value !== 'custom'; };
async function saveApi(patch) {
  $('api-save').disabled = true; $('api-clear-key').disabled = true;
  try {
    const result = await bridge.configureApi(patch);
    renderApi(result);
    config = await request('/api/inference/config');
    $('mode').querySelector('[value=chat]').disabled = !config.chatReady;
    modeHint();
  } catch (error) { $('api-status').textContent = error.message; }
  finally { $('api-save').disabled = false; $('api-clear-key').disabled = false; $('api-key').value = ''; }
}
$('api-form').onsubmit = event => {
  event.preventDefault();
  const patch = $('api-channel').value === 'cloud' ? { channel: 'cloud' } : { channel: 'custom', url: $('api-url').value.trim(), model: $('api-model').value.trim(), promptMode: $('api-prompt-mode').value };
  if ($('api-key').value.trim()) patch.apiKey = $('api-key').value.trim();
  saveApi(patch);
};
$('api-clear-key').onclick = () => saveApi({ apiKey: '' });
function values() { $('zoom-value').textContent = Math.round(Number($('zoom').value) * 100) + '%'; for (const key of ['x', 'y']) $(`${key}-value`).textContent = Number($(key).value).toFixed(2); }
const configure = async patch => {
  try { renderSettings(await bridge.configure(patch)); $('settings-status').textContent = '设置已保存'; }
  catch (e) { try { renderSettings(await bridge.initialize()); } catch {} $('settings-status').textContent = e.message; }
};
for (const key of switches) $(key).onchange = () => configure({ [key]: $(key).checked });
$('voice-enabled').onchange = () => configure({chatVoice:$('voice-enabled').checked});
$('appearance-form').onsubmit = event => { event.preventDefault(); if (event.currentTarget.reportValidity()) configure(Object.fromEntries(['panelWidth', 'panelHeight', 'panelOpacity', 'renderScale'].map(key => [key, Number($(key).value)]))); };
$('arona-layout-form').onsubmit = event => { event.preventDefault(); if (event.currentTarget.reportValidity()) configure({aronaWidth:Number($('aronaWidth').value), aronaHeight:Number($('aronaHeight').value), aronaZoom:Number($('aronaZoom').value)/100}); };
$('duo-form').onsubmit = event => { event.preventDefault(); if (event.currentTarget.reportValidity()) configure({duoInterval:Number($('duoInterval').value)}); };
$('initiative-form').onsubmit = event => { event.preventDefault(); if (event.currentTarget.reportValidity()) configure(Object.fromEntries(['proactiveInterval', 'awarenessPollSeconds', 'proactiveCooldown'].map(key => [key, Number($(key).value)]))); };
$('pause-awareness').onclick = async () => { try { renderSettings(await bridge.pauseAwareness()); } catch (error) { $('settings-status').textContent = error.message; } };
$('apply-layout').onclick = () => configure(Object.fromEntries(layoutKeys.map(key => [key, Number($(key).value)])));
$('reset-layout').onclick = () => configure({ dialogWidth: 340, dialogFontSize: 13, dialogX: 0, dialogY: 12, subtitleFontSize: 16, subtitleWidth: 55, subtitleX: 0, subtitleY: 0, subtitleMaxLines: 3, subtitleSilentSeconds: 6, subtitleTailSeconds: .8 });
$('window-size-form').onsubmit = event => {
  event.preventDefault();
  if (event.currentTarget.reportValidity()) configure({ width: Number($('width').value), height: Number($('height').value) });
};
for (const button of document.querySelectorAll('[data-size]')) button.onclick = () => { const [width, height] = button.dataset.size.split(',').map(Number); configure({ width, height }); };
let adjustmentTimer, adjustment = {};
for (const key of ['zoom', 'x', 'y']) $(key).oninput = () => { values(); if (key === 'zoom') $('zoom-percent').value = Math.round(Number($('zoom').value) * 100); adjustment[key] = Number($(key).value); clearTimeout(adjustmentTimer); adjustmentTimer = setTimeout(() => { const patch = adjustment; adjustment = {}; configure(patch); }, 140); };
$('zoom-form').onsubmit = event => {
  event.preventDefault();
  if (!event.currentTarget.reportValidity()) return;
  clearTimeout(adjustmentTimer);
  const patch = { ...adjustment, zoom: Number($('zoom-percent').value) / 100 };
  adjustment = {};
  configure(patch);
};
$('reset-pose').onclick = () => { clearTimeout(adjustmentTimer); adjustment = {}; configure({ zoom: 1, x: 0, y: 0 }); };
async function initialize() {
  stopLocal(); state = undefined;
  ready = false; $('send').disabled = true;
  const settings = await bridge.initialize(); appVersion=settings.appVersion||appVersion; renderSettings(settings); $('cloud-address').textContent = '云端服务 · ' + settings.cloud+' · '+appVersion;
  const [next, configuration] = await Promise.all([request('/api/state'), request('/api/inference/config')]);
  applyState(next); config = configuration; ready = true; $('send').disabled = false; $('online').textContent = '云端已连接';
  $('mode').querySelector('[value=chat]').disabled = !config.chatReady;
  if (!config.chatReady) { $('mode').value = 'chat'; say('聊天接口尚未配置，请先连接聊天服务'); }
  else say('等待输入');
  modeHint();
}
function initializeWithStatus() { initialize().catch(error => { $('online').textContent = '连接失败'; say(error.message + '；请右键角色选择重新连接云端。'); }); }
bridge.onReconnect(initializeWithStatus); initializeWithStatus();
window.addEventListener('keydown', event => { if (event.key === 'Escape') bridge.hide(); });
window.addEventListener('pagehide', () => { clearInterval(duoTimer); duo.touch(); audio.dispose(); lifetime.cancel(); conversation.cancel(); if (objectURL) URL.revokeObjectURL(objectURL); });

let feedbackRequestId;
$('feedback-form').oninput=()=>{feedbackRequestId=null;};
bridge.onFeedback?.(()=>{tab('settings');$('settings-search').value='';filterSettings();$('feedback-heading').parentElement.open=true;$('feedback-heading').scrollIntoView({behavior:'smooth'});$('feedback-title').focus();});
$('feedback-form').onsubmit=async event=>{
  event.preventDefault();const button=$('feedback-submit');button.disabled=true;
  try{
    feedbackRequestId ||= crypto.randomUUID();
    $('feedback-status').textContent='正在提交…';
    const value=await request('/api/feedback',{requestId:feedbackRequestId,category:$('feedback-category').value,title:$('feedback-title').value.trim(),content:$('feedback-content').value.trim(),appVersion});
    $('feedback-status').textContent='反馈已收到 · 编号 '+value.id+'。等待分析与管理员批阅。';$('feedback-form').reset();feedbackRequestId=null;
  }catch(error){$('feedback-status').textContent='提交失败：'+error.message;}
  finally{button.disabled=false;}
};
