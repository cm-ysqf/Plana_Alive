// Main-process only. Credentials never enter renderer state or cloud payloads.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const defaults = { channel: 'cloud', url: '', model: '', promptMode: 'system', apiKey: '' };
function apiEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('请填写有效的 API 地址'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('API 地址须为 HTTP(S)，不包含账号或查询参数');
  const base = url.pathname.replace(/\/+$/, '');
  url.pathname = base.endsWith('/chat/completions') ? base : (base || '/v1') + '/chat/completions';
  return url.href;
}
// 判断是否为本机回环地址；URL 对象中的 IPv6 主机名带方括号。
function loopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
}
// 明文 HTTP 上的 Key 会被网络链路上的任何人看到，因此带 Key 时只允许 HTTPS 或本机地址。
function assertKeyTransport(value, apiKey) {
  const url = new URL(value);
  if (apiKey && url.protocol === 'http:' && !loopbackHost(url.hostname)) {
    throw Error('自定义 API 地址不是 HTTPS，Key 会被明文传输；请改用 HTTPS 地址，HTTP 仅限本机服务（localhost / 127.0.0.1）');
  }
}
function validateApi(patch, previous = defaults) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !Object.hasOwn(defaults, key))) throw Error('自定义 API 设置无效');
  const next = { ...previous };
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value !== 'string' || value.length > (key === 'apiKey' ? 4000 : 2048) || /[\x00-\x1f\x7f]/.test(value)) throw Error('自定义 API 设置格式错误');
    next[key] = value.trim();
  }
  if (!['cloud', 'custom'].includes(next.channel) || !['system', 'task'].includes(next.promptMode)) throw Error('自定义 API 通道或提示模式无效');
  if (next.url) apiEndpoint(next.url);
  if (previous.apiKey && previous.url && next.url && new URL(previous.url).origin !== new URL(next.url).origin && !Object.hasOwn(patch, 'apiKey')) throw Error('切换服务商时请重新填写 Key，或先清除旧 Key');
  if (next.channel === 'custom' && (!next.url || !next.model)) throw Error('请填写 API 地址和模型名称');
  return next;
}
function createApiStore({ filename, safeStorage }) {
  let config = { ...defaults }, loadError = '';
  try {
    if (fs.existsSync(filename)) {
      const { encryptedKey, ...stored } = JSON.parse(fs.readFileSync(filename, 'utf8'));
      const apiKey = encryptedKey ? safeStorage.decryptString(Buffer.from(encryptedKey, 'base64')) : '';
      config = validateApi({ ...stored, apiKey });
    }
  } catch { loadError = '已保存的自定义 API 配置无法解密或读取，请重新填写'; }
  const publicConfig = () => { const { apiKey, ...visible } = config; return { ...visible, hasApiKey: Boolean(apiKey), ready: config.channel === 'custom' && Boolean(config.url && config.model), error: loadError }; };
  function save(patch) {
    const next = validateApi(patch, config);
    // 只在启用自定义通道时检查，这样旧版本留下的配置仍能切回内置通道或清除 Key。
    if (next.channel === 'custom' && next.url) assertKeyTransport(next.url, next.apiKey);
    if (next.apiKey && !safeStorage.isEncryptionAvailable()) throw Error('系统密钥加密不可用，未保存 API Key');
    const { apiKey, ...stored } = next;
    const encryptedKey = apiKey ? safeStorage.encryptString(apiKey).toString('base64') : '';
    fs.writeFileSync(filename + '.tmp', JSON.stringify({ ...stored, encryptedKey }), { mode: 0o600 });
    fs.renameSync(filename + '.tmp', filename);
    config = next; loadError = ''; return publicConfig();
  }
  return { publicConfig, save, provider: () => ({ ...config, temperature: .8 }) };
}
async function providerText(provider, parameters, signal, fetchImpl) {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(90000)]);
  try {
    // 请求前再检查一次，拦住旧版本保存下来的“HTTP + Key”配置。
    assertKeyTransport(provider.url, provider.apiKey);
    const response = await fetchImpl(apiEndpoint(provider.url), { method: 'POST', redirect: 'error', signal: combined,
      headers: { 'Content-Type': 'application/json', ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}) }, body: JSON.stringify(parameters) });
    if (!response.ok) { await response.body?.cancel(); throw Error(`自定义 API 返回 HTTP ${response.status}，请检查地址、Key 和模型`); }
    const reader = response.body.getReader(); const chunks = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength; if (size > 256 * 1024) { await reader.cancel(); throw Error('自定义 API 回复过大'); }
        chunks.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Error('自定义 API 未返回有效 JSON'); }
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim() || content.length > 24000) throw Error('自定义 API 未返回有效回复，请使用兼容 Chat Completions 的模型');
    return content;
  } catch (error) {
    signal.throwIfAborted();
    if (combined.aborted) throw Error('自定义 API 请求超时，请稍后重试');
    if (error.message.startsWith('自定义 API')) throw error;
    throw Error('无法连接自定义 API，请检查网络和接口地址');
  }
}
function createChatRouter({ store, cloudChat, prompt, fetchImpl = fetch,
  loadProtocol = () => import(pathToFileURL(path.join(__dirname, 'shared/chat-request.js')).href) }) {
  return async (body, signal) => {
    const provider = store.provider();
    // Renderer callers cannot bypass normal generation by supplying their own output.
    const { externalReply, ...input } = body;
    if (provider.channel !== 'custom') return cloudChat(input, signal);
    if (!provider.url || !provider.model) throw Error('自定义 API 地址或模型未配置');
    const { buildChatContext, chatParameters } = await loadProtocol();
    const { parameters, messages } = chatParameters(buildChatContext(input, prompt), provider);
    for (let pass = 0; pass < 2; pass++) {
      signal.throwIfAborted();
      const content = await providerText(provider, parameters, signal, fetchImpl);
      try { return await cloudChat({ ...input, externalReply: content }, signal); }
      catch (error) {
        signal.throwIfAborted();
        if (pass || error.code !== 'chat_invalid_protocol') throw error;
        messages.push({ role: 'assistant', content }, { role: 'user', content: '上条回复未通过应用协议校验。请按设定重新生成完整严格 JSON，台词、对应分段、兴趣状态与表情控制均遵守字段和范围；分段拼接须与完整文本一致。保留本轮工具权限限制，不添加任何新字段。' });
      }
    }
  };
}
module.exports = { apiEndpoint, validateApi, createApiStore, createChatRouter };
