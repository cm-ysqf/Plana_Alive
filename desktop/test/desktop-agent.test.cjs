const test = require('node:test');
const assert = require('node:assert/strict');
const { createDesktopAgent, validateCall } = require('../ui/native-agent.js');
function fixture(overrides = {}) {
  const opened = [], launches = [], confirmations = [], audits = [];
  const agent = createDesktopAgent({
    app: { getPath: name => 'C:/fixture/' + name },
    shell: { openPath: async value => { opened.push(value); return ''; }, openExternal: async value => { opened.push(value); } },
    start: async value => launches.push(value), enabled: () => true,
    search: async query => ({ query, results: [{ title: 'fixture', url: 'https://example.com', snippet: '搜索结果摘要' }] }),
    confirm: async value => { confirmations.push(value); return true; },
    audit: value => audits.push(value), ...overrides
  });
  return { agent, opened, launches, confirmations, audits };
}
const signal = () => new AbortController().signal;
test('strict local allowlist blocks executable paths, scripts, URL protocols and extra arguments', () => {
  for (const call of [
    { name: 'exec', args: { command: 'cmd' } }, { name: 'open_app', args: { app: 'powershell' } },
    { name: 'open_app', args: { app: 'notepad', args: '/secret' } },
    { name: 'list_files', args: { folder: '../../private' } },
    { name: 'open_url', args: { url: 'file:///C:/secret' } },
    { name: 'open_url', args: { url: 'https://user:pass@example.com' } },
    { name: 'time', args: { command: 'unexpected' } }, { name: '__proto__', args: {} },
    { name: 'search_web', args: { query: 'a\nb' } }
  ]) assert.throws(() => validateCall(call));
});
test('query, tool feedback, and final reply form one chat turn without speaking interim guesses', async () => {
  const requests = [];
  const { agent, audits } = fixture({ cloudChat: async body => {
    requests.push(body);
    return body.desktop.round === 0 ? { reply: '查询中', tools: [{ name: 'system_info', args: {} }] } : { reply: '已查到内存信息。', speech: '確認できました。', tools: [] };
  } });
  const answer = await agent.chat({ text: '内存多少', character: 'plana' }, signal());
  assert.equal(answer.reply, '已查到内存信息。'); assert.equal(answer.tools, undefined);
  const data = requests[1].desktop.results[0].data;
  assert.ok(data.totalMemoryGiB > 0); assert.equal(Object.hasOwn(data, 'hostname'), false);
  assert.equal(audits[0].ok, true); assert.equal(Object.hasOwn(audits[0], 'data'), false);
});
test('cancelled actions cannot execute or be repeated, and cancellation is returned to model', async () => {
  const calls = [];
  const call = { name: 'open_app', args: { app: 'calculator' } };
  const { agent, launches } = fixture({ confirm: async () => false, cloudChat: async body => {
    calls.push(body); return { reply: '好', tools: body.desktop.round < 2 ? [call] : [] };
  } });
  await agent.chat({ text: '打开计算器' }, signal());
  assert.equal(launches.length, 0);
  assert.match(calls[1].desktop.results[0].error, /取消/);
  assert.match(calls[2].desktop.results[1].error, /不重复/);
});
test('cancellation and disable while confirmation is open prevent subsequent operation', async () => {
  for (const mode of ['abort', 'disable']) {
    const controller = new AbortController(); let enabled = true;
    const { agent, launches } = fixture({ enabled: () => enabled, confirm: async () => { if (mode === 'abort') controller.abort(); else enabled = false; return true; } });
    await assert.rejects(agent.execute({ name: 'open_app', args: { app: 'calculator' } }, controller.signal, '打开计算器'));
    assert.equal(launches.length, 0);
  }
});
test('opening helpers use fixed targets and web search returns results without launching a browser', async () => {
  const { agent, opened, confirmations } = fixture();
  await agent.execute({ name: 'open_folder', args: { folder: 'downloads' } }, signal(), '打开下载');
  const result = await agent.execute({ name: 'search_web', args: { query: '普拉娜 & 老师' } }, signal(), '搜索');
  assert.equal(opened[0], 'C:/fixture/downloads');
  assert.equal(opened.length, 1);
  assert.equal(result.data.results[0].url, 'https://example.com'); assert.equal(confirmations.length, 1);
});
// 查看文件夹和进程列表前必须确认；用户拒绝时不能读取任何内容。
test('folder listings and process names need confirmation; declining reads nothing', async () => {
  const reads = [], asked = [];
  const { agent } = fixture({
    confirm: async value => { asked.push(value); return false; },
    readDirectory: async folder => { reads.push(folder); return []; },
    query: async () => { reads.push('processes'); return []; }
  });
  for (const call of [{ name: 'list_files', args: { folder: 'downloads' } }, { name: 'processes', args: {} }]) {
    const result = await agent.execute(call, signal(), '看看');
    assert.equal(result.ok, false);
    assert.match(result.error, /取消/);
  }
  assert.equal(reads.length, 0);
  assert.equal(asked.length, 2);
  assert.match(asked[0].detail, /downloads/);
  assert.match(asked[1].detail, /内存占用最高/);
  assert.match(asked[1].detail, /发送给对话模型/);

  // 用户同意后照常读取；请求文字缺失时确认框也不出错。
  const accepted = fixture({ readDirectory: async () => [{ name: '报告.docx', isDirectory: () => false }], query: async () => [] });
  const listed = await accepted.agent.execute({ name: 'list_files', args: { folder: 'documents' } }, signal(), '看看文档');
  assert.equal(listed.ok, true);
  assert.equal(listed.data.entries[0].name, '报告.docx');
  assert.equal((await accepted.agent.execute({ name: 'processes', args: {} }, signal())).ok, true);
  assert.equal(accepted.confirmations.length, 2);
});
test('a provider failure after execution preserves an honest outcome and never retries the action', async () => {
  let count = 0;
  const { agent, launches } = fixture({ cloudChat: async () => {
    if (++count > 1) throw Error('offline');
    return { tools: [{ name: 'open_app', args: { app: 'calculator' } }] };
  } });
  const answer = await agent.chat({ text: '打开计算器' }, signal());
  assert.match(answer.reply, /打开程序已完成/); assert.match(answer.reply, /云端回复暂时失败/);
  assert.equal(launches.length, 1);
});
test('entire invalid batches are rejected before any action runs; tools cannot run when disabled', async () => {
  const { agent, launches } = fixture({ cloudChat: async () => ({ tools: [{ name: 'open_app', args: { app: 'notepad' } }, { name: 'exec', args: {} }] }) });
  await assert.rejects(agent.chat({ text: 'hello' }, signal())); assert.equal(launches.length, 0);
  let sent;
  const disabled = fixture({ enabled: () => false, cloudChat: async body => { sent = body; return { reply: '你好' }; } });
  await disabled.agent.chat({ text: '你好', desktop: { round: 0, results: [] } }, signal());
  assert.equal(sent.desktop, undefined);
});
test('fixed read-only Windows queries work without user supplied command text', { skip: process.platform !== 'win32' }, async () => {
  const agent = createDesktopAgent({ app: {}, shell: {}, enabled: () => true, confirm: async () => true });
  for (const name of ['disk_space', 'processes']) {
    const result = await agent.execute({ name, args: {} }, signal(), '查询');
    assert.equal(result.ok, true); assert.ok(result.data);
  }
});
test('web tasks continue across search, page reading and a second page before final response', async () => {
  const evidence = [];
  const { agent, opened } = fixture({
    readPage: async url => ({ url, text:'正文 ' + url, links:[] }),
    cloudChat: async body => {
      evidence.push(body.desktop);
      const tools = [
        [{name:'search_web',args:{query:'查询资料'}}],
        [{name:'read_web',args:{url:'https://example.com/a'}}],
        [{name:'read_web',args:{url:'https://example.com/b'}}], []
      ][body.desktop.round];
      return {reply:'老师，资料已经整理好了。',tools};
    }
  });
  const answer=await agent.chat({text:'帮我研究这个问题'},signal());
  assert.match(answer.reply,/整理/); assert.equal(evidence.length,4); assert.equal(evidence[3].results.length,3);
  assert.equal(opened.length,0);
});
test('autonomous assessment cannot launch anything even if a provider proposes it', async () => {
  const {agent,launches}=fixture({cloudChat:async()=>({tools:[{name:'open_app',args:{app:'notepad'}}]})});
  await assert.rejects(agent.chat({text:'自主判断'},signal(),{proactive:true}),/未授权/);
  assert.equal(launches.length,0);
});


test('window text reaches initial and current_context requests instead of only titles', async () => {
  const content = {text:'窗口正文测试',status:'readable',source:'windows-accessibility',at:1};
  const observed = {app:'notepad',title:'notes',fullscreen:false,idleSeconds:0,at:1,content};
  const requests=[];
  const {agent}=fixture({context:async()=>observed,cloudChat:async body=>{
    requests.push(body);
    return body.desktop.round===0 ? {tools:[{name:'current_context',args:{}}]} : {reply:'已读到正文',tools:[]};
  }});
  assert.equal((await agent.chat({text:'看一下窗口'},signal())).reply,'已读到正文');
  assert.equal(requests[0].desktop.observation.content.text,content.text);
  assert.equal(requests[1].desktop.results[0].data.content.text,content.text);
});


test('successful proactive reading survives a failed follow-up read with its original source and time',async()=>{
  let time=1000000, readable=true, allowed=true;
  const requests=[];
  const observation={app:'notepad',title:'资料',fullscreen:false,idleSeconds:0,at:time};
  const {agent}=fixture({now:()=>time,memoryAllowed:()=>allowed,
    context:async()=>({...observation,at:time,content:{text:readable?'原始正文':'',status:readable?'readable':'unavailable',source:'windows-accessibility',at:time}}),
    cloudChat:async body=>{requests.push(body);return {reply:'已了解',quiet:body.desktop.proactive?false:undefined,tools:[]};}});
  await agent.chat({text:'主动判断'},signal(),{proactive:true});
  readable=false;time+=30000;
  await agent.chat({text:'刚才你不是读到了吗'},signal());
  assert.equal(requests[1].desktop.observation.content.status,'unavailable');
  assert.equal(requests[1].desktop.previousObservations[0].content.text,'原始正文');
  assert.equal(requests[1].desktop.previousObservations[0].content.at,1000000);
  assert.equal(requests[1].desktop.previousObservations[0].title,'资料');
  time+=600001;
  await agent.chat({text:'很久以前'},signal());
  assert.equal(requests[2].desktop.previousObservations,undefined);
  readable=true;await agent.chat({text:'再读一次'},signal());
  agent.clearObservationMemory();readable=false;
  await agent.chat({text:'清除后'},signal());assert.equal(requests.at(-1).desktop.previousObservations,undefined);
  readable=true;await agent.chat({text:'读取'},signal());
  allowed=false;readable=false;await agent.chat({text:'关闭读取'},signal());
  assert.equal(requests.at(-1).desktop.previousObservations,undefined);
  allowed=true;await agent.chat({text:'恢复后'},signal());assert.equal(requests.at(-1).desktop.previousObservations,undefined);
});

test('reading memory is bounded, copied and excludes failed or cancelled reads',async()=>{
  let time=1000000,index=0,mode='readable';const requests=[];
  const {agent}=fixture({now:()=>time,context:async()=>({app:'notepad',title:'窗口'+index,fullscreen:false,idleSeconds:0,at:time,content:{text:mode==='readable'?'内容'+index:'',status:mode,source:'windows-accessibility',at:time}}),
    cloudChat:async body=>{requests.push(structuredClone(body)); if(body.desktop.previousObservations)body.desktop.previousObservations[0].content.text='被修改';return {reply:'已读取',tools:[]};}});
  for(index=0;index<5;index++){time+=1000;await agent.chat({text:'读'},signal());}
  assert.equal(requests.at(-1).desktop.previousObservations.length,3);
  assert.equal(requests.at(-1).desktop.previousObservations[0].content.text,'内容1');
  mode='unavailable';await agent.chat({text:'读取失败'},signal());
  assert.equal(requests.at(-1).desktop.previousObservations.length,3);
  assert.equal(requests.at(-1).desktop.previousObservations[0].content.text,'内容2');
  const controller=new AbortController();controller.abort();
  await assert.rejects(agent.chat({text:'已取消'},controller.signal));
});
