import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLANA_PLAYWRIGHT||'C:/Users/Kjscm/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(import.meta.dirname,'..');
const output=path.resolve(root,'../output/standby-settings');
fs.mkdirSync(output,{recursive:true});
const server=await createServer({root,server:{host:'127.0.0.1',port:0,strictPort:false}});
await server.listen();
const browser=await chromium.launch({headless:true,executablePath:process.env.PLANA_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
try {
    const page=await browser.newPage({viewport:{width:1080,height:840}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>localStorage.setItem('plana-panel-theme',JSON.stringify({h:324,s:70,v:78,alpha:1,scale:1,glass:false,startupAnimation:false,mode:'dark'})));
    await page.goto(server.resolvedUrls.local[0]);
    const number=label=>page.getByRole('spinbutton',{name:label,exact:true});
    const size=number('Q 版大小数值（px）');
    await size.waitFor();
    assert.equal(await size.inputValue(),'280');
    const normal={};
    for(const label of ['角色缩放数值（%）','窗口宽度数值（px）','窗口高度数值（px）'])normal[label]=await number(label).inputValue();
    for(const [label,value] of [['Q 版大小数值（px）','420'],['Q 版水平位置数值（%）','25'],['Q 版垂直位置数值（%）','65']]){
        await number(label).fill(value);await number(label).press('Tab');
        assert.equal(await number(label).inputValue(),value);
    }
    await page.getByRole('button',{name:'感知与主动陪伴',exact:true}).click();
    await page.getByRole('button',{name:'桌面与角色',exact:true}).click();
    assert.equal(await size.inputValue(),'420');
    assert.equal(await number('Q 版水平位置数值（%）').inputValue(),'25');
    assert.equal(await number('Q 版垂直位置数值（%）').inputValue(),'65');
    for(const [label,value] of Object.entries(normal))assert.equal(await number(label).inputValue(),value);
    await size.fill('9999');await size.press('Tab');assert.equal(await size.inputValue(),'1200');
    const panel=page.locator('.instrument-card').filter({has:page.getByRole('heading',{name:'Q 版大小与位置',exact:true})});
    await panel.screenshot({path:path.join(output,'custom-settings.png')});
    await panel.getByRole('button',{name:'右下角',exact:true}).click();
    assert.equal(await size.inputValue(),'280');
    assert.equal(await number('Q 版水平位置数值（%）').inputValue(),'100');
    assert.equal(await number('Q 版垂直位置数值（%）').inputValue(),'100');
    assert.deepEqual(errors,[]);
    console.log('Q 版大小、位置、页面切换、上限、重置及正常形态隔离检查通过');
} finally {
    await browser.close();await server.close();
}
