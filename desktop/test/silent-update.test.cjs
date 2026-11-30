const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const updater=require('../updater.cjs'),{stagePatch}=require('../patch-runtime.cjs');
test('real update handler installs silently, waits for speech and editing, and keeps patch errors silent',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'plana-silent-')),baseRoot=path.join(dir,'source');fs.mkdirSync(baseRoot);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(baseRoot,'package.json'),JSON.stringify({version:'0.3.8',patchVersion:'0.3.8.001'}));
  fs.writeFileSync(path.join(baseRoot,'main.cjs'),'original');
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519'),data=Buffer.from('patched'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
  const bytes=Buffer.from(JSON.stringify({schema:1,baseVersion:'0.3.8',version:'0.3.8.002',files:[{path:'main.cjs',data:data.toString('base64'),sha256:hash(data)}]}));
  const patch={baseVersion:'0.3.8',version:'0.3.8.002',artifact:'PlanaAlive-0.3.8.002-Patch.json',size:bytes.length,sha256:hash(bytes),downloadPath:'/api/releases/download/PlanaAlive-0.3.8.002-Patch.json'};
  const payload=Buffer.from(JSON.stringify({schema:1,channel:'Pre-Release',checkedAt:new Date().toISOString(),patch,announcement:{id:'notice',title:'Should not display',body:'Hidden'}})).toString('base64');
  const envelope={payload,signature:crypto.sign(null,Buffer.from(payload),privateKey).toString('base64')};
  let restarted=0,quit=0,focused=false,failDownload=false,tick,dialogs=0;const logs=[];
  const context={require,path,fs,process,AbortSignal,__dirname:baseRoot,global:{planaPatchRuntime:{baseRoot}},CLOUD:'https://fixture.invalid',settings:{autoPatch:true},
    app:{on:()=>{},getVersion:()=> '0.3.8.001',getPath:()=>dir,quit:()=>quit++},
    dialog:{showMessageBox:()=>{dialogs++;throw Error('Patch must not display dialogs');}},
    cloudSession:{fetch:async url=>url.endsWith('/latest')?Response.json(envelope):new Response(failDownload?'bad':bytes)},
    verifyManifest:e=>updater.verifyManifest(e,publicKey),compareVersions:updater.compareVersions,
    stagePatch:options=>stagePatch({...options,publicKey}),restartPortable:async()=>{restarted++;},
    checkingUpdate:false,installingUpdate:false,patchRestartTimer:null,quickBusy:true,requests:new Map(),proactive:{busy:false},panel:{isFocused:()=>focused},drag:null,
    log:message=>logs.push(message),updateTray:()=>{},setInterval:callback=>{tick=callback;return {unref(){}};},clearInterval:()=>{}};
  const source=fs.readFileSync(path.resolve(__dirname,'../main.cjs'),'utf8');
  vm.createContext(context);await vm.runInContext(source.slice(source.indexOf('function restartForPatch(){'))+';checkUpdates();',context);
  assert.equal(dialogs,0);assert.ok(fs.existsSync(path.join(dir,'patches/active.json')));
  await tick();assert.equal(restarted,0);
  context.quickBusy=false;focused=true;await tick();assert.equal(restarted,0);
  focused=false;await tick();assert.equal(restarted,1);assert.equal(quit,1);
  failDownload=true;await vm.runInContext('checkUpdates(true)',context);
  assert.equal(dialogs,0);assert.ok(logs.some(s=>s.startsWith('silent patch deferred:')));
});

// 关闭“自动安装小补丁”后：每个补丁先询问；拒绝的版本不在后台重复询问，手动检查时再问。
test('with automatic patches off, each patch asks first and a declined one is not offered again in the background', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plana-confirm-')), baseRoot = path.join(dir, 'source');
  fs.mkdirSync(baseRoot);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(baseRoot, 'package.json'), JSON.stringify({ version: '0.3.8', patchVersion: '0.3.8.001' }));
  fs.writeFileSync(path.join(baseRoot, 'main.cjs'), 'original');

  // 构造一份签名有效的补丁清单。
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const data = Buffer.from('patched');
  const bytes = Buffer.from(JSON.stringify({ schema: 1, baseVersion: '0.3.8', version: '0.3.8.002',
    files: [{ path: 'main.cjs', data: data.toString('base64'), sha256: hash(data) }] }));
  const artifact = 'PlanaAlive-0.3.8.002-Patch.json';
  const patch = { baseVersion: '0.3.8', version: '0.3.8.002', artifact, size: bytes.length, sha256: hash(bytes), downloadPath: '/api/releases/download/' + artifact };
  const payload = Buffer.from(JSON.stringify({ schema: 1, channel: 'Pre-Release', checkedAt: new Date().toISOString(), patch })).toString('base64');
  const envelope = { payload, signature: crypto.sign(null, Buffer.from(payload), privateKey).toString('base64') };

  // 在 vm 中运行 main.cjs 里真实的更新代码，只替换外部依赖。
  let answer = 1, downloads = 0;
  const prompts = [];
  const context = {
    require, path, fs, process, AbortSignal, __dirname: baseRoot, global: { planaPatchRuntime: { baseRoot } },
    CLOUD: 'https://fixture.invalid', settings: { autoPatch: false },
    app: { on: () => {}, getVersion: () => '0.3.8.001', getPath: () => dir, quit: () => {} },
    dialog: { showMessageBox: async options => { prompts.push(options); return { response: answer }; } },
    cloudSession: { fetch: async url => {
      if (url.endsWith('/latest')) return Response.json(envelope);
      downloads++;
      return new Response(bytes);
    } },
    verifyManifest: value => updater.verifyManifest(value, publicKey), compareVersions: updater.compareVersions,
    stagePatch: options => stagePatch({ ...options, publicKey }), restartPortable: async () => {},
    checkingUpdate: false, installingUpdate: false, patchRestartTimer: null, quickBusy: true,
    requests: new Map(), proactive: { busy: false }, panel: { isFocused: () => false }, drag: null,
    log: () => {}, updateTray: () => {}, setInterval: () => ({ unref() {} }), clearInterval: () => {}
  };
  const source = fs.readFileSync(path.resolve(__dirname, '../main.cjs'), 'utf8');
  const active = path.join(dir, 'patches/active.json');
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('function restartForPatch(){')), context);

  // 后台检查：弹窗询问，用户拒绝，不下载。
  await vm.runInContext('checkUpdates()', context);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].message, /0\.3\.8\.002/);
  assert.equal(downloads, 0);
  assert.equal(fs.existsSync(active), false);

  // 再次后台检查：同一版本不再打扰。
  await vm.runInContext('checkUpdates()', context);
  assert.equal(prompts.length, 1);
  assert.equal(downloads, 0);

  // 手动检查：重新询问，同意后下载并启用。
  answer = 0;
  await vm.runInContext('checkUpdates(true)', context);
  assert.equal(prompts.length, 2);
  assert.equal(downloads, 1);
  assert.ok(fs.existsSync(active));
});
