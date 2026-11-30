const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { apiEndpoint, validateApi, createApiStore, createChatRouter } = require('../ui/custom-api.js');
const root = path.resolve(__dirname, '../..');
const loadProtocol = () => import(pathToFileURL(path.join(root, 'public/chat-request.js')).href);
const imports = () => import(pathToFileURL(path.join(root, 'inference.mjs')).href);
const serverIntegration = fs.existsSync(path.join(root, 'inference.mjs')) ? test : (name, fn) => test(name, {skip:'Server integration is excluded from the client-only source export'}, fn);
const key = 'fixture-private-key';
const safeStorage = { isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from([...Buffer.from(value)].map(n => n ^ 73)),
  decryptString: value => Buffer.from([...value].map(n => n ^ 73)).toString() };
const raw = { reply: '老师，我读到了。让我整理一下。', speech: '先生、確認しました。整理しますね。',
  segments: [{ reply: '老师，我读到了。', speech: '先生、確認しました。' }, { reply: '让我整理一下。', speech: '整理しますね。' }],
  engagement: { interest: .45, deepDiscussion: false }, control: { emotion: 'happy', intensity: .6, headTilt: 2, sweat: .4, actions: ['blink'] } };
const signal = () => new AbortController().signal;
test('API address and encrypted credential storage preserve blank keys without exposing secrets', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'plana-api-store-')); t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const filename = path.join(temp, 'custom-api.json');
  const store = createApiStore({ filename, safeStorage });
  assert.equal(apiEndpoint('https://example.com'), 'https://example.com/v1/chat/completions');
  assert.equal(apiEndpoint('https://example.com/v1/'), 'https://example.com/v1/chat/completions');
  assert.equal(apiEndpoint('http://127.0.0.1:9988/chat/completions'), 'http://127.0.0.1:9988/chat/completions');
  for (const url of ['file:///abc', 'https://user:pass@example.com', 'https://example.com?key=abc']) assert.throws(() => apiEndpoint(url));
  assert.throws(() => validateApi({ channel: 'custom' }));
  const visible = store.save({ channel: 'custom', url: 'https://example.com/v1', model: 'deepseek-chat', apiKey: key });
  assert.equal(visible.hasApiKey, true); assert.doesNotMatch(JSON.stringify(visible), /fixture-private-key/);
  assert.doesNotMatch(fs.readFileSync(filename, 'utf8'), /fixture-private-key/);
  assert.equal(createApiStore({ filename, safeStorage }).provider().apiKey, key);
  store.save({ channel: 'cloud' }); store.save({ channel: 'custom' }); assert.equal(store.provider().apiKey, key);
  assert.throws(() => store.save({ url: 'https://other.example/v1' }), /重新填写/);
  store.save({ apiKey: '' }); assert.equal(store.publicConfig().hasApiKey, false);
  assert.throws(() => createApiStore({ filename: path.join(temp, 'no.json'), safeStorage: { isEncryptionAvailable: () => false } }).save({ apiKey: key }), /加密不可用/);
});
serverIntegration('local generation carries full role/control protocol; cloud validates and existing pipeline voices the model-selected expression', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'plana-api-route-')); t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const upstreamRequests = [], cloudBodies = [], ttsRequests = [], poses = [], actions = [], played = [];
  const provider = http.createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    upstreamRequests.push({ url: req.url, auth: req.headers.authorization, data: JSON.parse(body) });
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(raw) } }] }));
  });
  provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
  t.after(() => new Promise(resolve => provider.close(resolve)));
  const { createInference, planaSystemPrompt } = await imports();
  const wav = Buffer.alloc(48); wav.write('RIFF'); wav.write('WAVE', 8);
  const reference = path.join(temp, 'ref.wav'); fs.writeFileSync(reference, wav);
  const service = createInference(temp, { fetchImpl: async (url, options) => {
    assert.ok(url.endsWith('/tts'), 'External text must not invoke a server-side model');
    ttsRequests.push(JSON.parse(options.body)); return new Response(wav);
  } });
  service.save({ tts: { ref_audio_path: reference } });
  const store = createApiStore({ filename: path.join(temp, 'api.json'), safeStorage });
  store.save({ channel: 'custom', url: `http://127.0.0.1:${provider.address().port}/v1`, model: 'deepseek-chat', apiKey: key });
  const router = createChatRouter({ store, prompt: planaSystemPrompt, loadProtocol, cloudChat: (body, requestSignal) => { cloudBodies.push(body); return service.chat(body, requestSignal); } });
  const { Conversation } = await import(pathToFileURL(path.join(root, 'public/conversation.js')).href);
  const conversation = new Conversation({ stop: () => {}, prepare: async () => {}, status: () => {}, reply: () => {},
    request: (route, body, requestSignal) => route === '/api/chat' ? router(body, requestSignal) : route === '/api/tts' ? service.tts(body, requestSignal) : actions.push(body),
    pose: async value => poses.push(value), play: async (bytes, _signal, start) => { played.push(bytes); await start(); } });
  await conversation.run('帮我整理一下', 'plana', true, true);
  assert.equal(upstreamRequests.length, 1); assert.equal(upstreamRequests[0].auth, 'Bearer ' + key);
  assert.ok(upstreamRequests[0].data.messages[0].content.startsWith(planaSystemPrompt));
  assert.match(upstreamRequests[0].data.messages[0].content, /control 只允许/);
  assert.equal(upstreamRequests[0].data.stream, false); assert.equal(upstreamRequests[0].data.thinking.type, 'disabled');
  assert.doesNotMatch(JSON.stringify(cloudBodies), /fixture-private-key|127\.0\.0\.1/);
  assert.equal(poses[0].headTilt, 2); assert.equal(poses[0].sweat, .4); assert.equal(poses[0].emotion, 'happy');
  assert.deepEqual(actions, [{ action: 'blink' }]); assert.equal(played.length, 2);
  assert.deepEqual(ttsRequests.map(value => value.text), raw.segments.map(value => value.speech));
  assert.deepEqual(poses.slice(1).map(value => value.subtitle), raw.segments.map(value => value.reply));
});
serverIntegration('repair, tools and proactive quiet use the same custom channel, while cloud mode never calls it', async t => {
  const { createInference, planaSystemPrompt } = await imports();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'plana-custom-tools-')); t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const service = createInference(temp, { fetchImpl: () => { throw Error('Server model must not run'); } });
  const store = { provider: () => ({ channel: 'custom', url: 'https://fixture.example/v1', model: 'generic', apiKey: key, promptMode: 'task', temperature: .8 }) };
  let calls = 0; const messages = [];
  const router = createChatRouter({ store, loadProtocol, prompt: planaSystemPrompt,
    fetchImpl: async (_url, options) => {
      calls++; messages.push(JSON.parse(options.body));
      const answer = calls === 1 ? 'bad JSON' : JSON.stringify({ ...raw, tools: calls === 2 ? [{ name: 'system_info', args: {} }] : [] });
      return Response.json({ choices: [{ message: { content: answer } }] });
    }, cloudChat: (body, requestSignal) => service.chat(body, requestSignal) });
  const { createDesktopAgent } = require('../ui/native-agent.js');
  const agent = createDesktopAgent({ app: {}, shell: {}, enabled: () => true, cloudChat: router });
  const answer = await agent.chat({ text: '看看内存', character: 'plana' }, signal());
  assert.equal(answer.control.headTilt, 2); assert.equal(calls, 3);
  assert.equal(messages[0].messages[0].role, 'user'); assert.match(messages[0].messages[0].content, /虚构角色/);
  assert.match(messages[2].messages[0].content, /totalMemoryGiB/);
  const quietRouter = createChatRouter({ store, prompt: planaSystemPrompt, loadProtocol,
    fetchImpl: async () => Response.json({ choices: [{ message: { content: JSON.stringify({ ...raw, tools: [], quiet: true }) } }] }),
    cloudChat: (body, requestSignal) => service.chat(body, requestSignal) });
  const quiet = await quietRouter({ text: '主动判断', character: 'plana', desktop: { round: 0, budget: 4, results: [], capabilities: ['current_context'], proactive: true } }, signal());
  assert.equal(quiet.quiet, true);
  const cloudRouter = createChatRouter({ store: { provider: () => ({ channel: 'cloud' }) }, prompt: '',
    fetchImpl: () => { throw Error('Custom API called in cloud mode'); }, cloudChat: async body => { assert.equal(body.externalReply, undefined); return 'cloud'; } });
  assert.equal(await cloudRouter({ text: '你好', externalReply: 'cannot bypass' }, signal()), 'cloud');
});
// 带 Key 时不能用明文 HTTP 连接其他机器；本机服务和不带 Key 的局域网服务不受影响。
test('API keys are never sent over plain HTTP to another machine', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'plana-api-http-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const store = createApiStore({ filename: path.join(temp, 'api.json'), safeStorage });
  for (const url of ['http://api.example.com/v1', 'http://192.168.1.20:8000/v1']) {
    assert.throws(() => store.save({ channel: 'custom', url, model: 'm', apiKey: key }), /HTTPS/);
  }
  store.save({ channel: 'custom', url: 'http://192.168.1.20:8000/v1', model: 'm' });
  for (const url of ['http://127.0.0.1:9988/v1', 'http://localhost:9988/v1', 'http://[::1]:9988/v1', 'https://api.example.com/v1']) {
    store.save({ channel: 'custom', url, model: 'm', apiKey: key });
  }

  // 旧版本保存的“HTTP + Key”配置：不能再用于请求，但可以切回内置通道。
  const legacyFile = path.join(temp, 'legacy.json');
  fs.writeFileSync(legacyFile, JSON.stringify({ channel: 'custom', url: 'http://api.example.com/v1', model: 'm', promptMode: 'system',
    encryptedKey: safeStorage.encryptString(key).toString('base64') }));
  const legacy = createApiStore({ filename: legacyFile, safeStorage });
  let fetched = 0;
  const router = createChatRouter({ store: legacy, prompt: 'test', loadProtocol, cloudChat: async () => 'cloud', fetchImpl: async () => { fetched++; } });
  await assert.rejects(router({ text: '你好', character: 'plana' }, signal()), error => /HTTPS/.test(error.message) && !error.message.includes(key));
  assert.equal(fetched, 0);
  assert.equal(legacy.save({ channel: 'cloud' }).channel, 'cloud');
  assert.throws(() => legacy.save({ channel: 'custom' }), /HTTPS/);
});
test('provider failures and cancellation do not leak response bodies or credentials or fall back to paid cloud generation', async () => {
  const store = { provider: () => ({ channel: 'custom', url: 'https://fixture.example/v1', model: 'generic', apiKey: key, temperature: .8 }) };
  let cloudCalls = 0;
  const router = createChatRouter({ store, prompt: 'test', loadProtocol, cloudChat: async () => cloudCalls++,
    fetchImpl: async () => new Response('private upstream ' + key, { status: 401 }) });
  await assert.rejects(router({ text: '你好', character: 'plana' }, signal()), error => /HTTP 401/.test(error.message) && !error.message.includes(key));
  assert.equal(cloudCalls, 0);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(router({ text: '你好', character: 'plana' }, controller.signal));
});
