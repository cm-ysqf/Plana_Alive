import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {catalogFor} from '../../model-data.mjs';
import './prepare-session-connection.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=path.resolve(root,'../public'),dest=path.join(root,'public');
fs.mkdirSync(path.join(dest,'shared'),{recursive:true});
fs.copyFileSync(path.join(root,'scripts/plana-ptt-worklet.js'),path.join(dest,'shared/plana-ptt.js'));
fs.writeFileSync(path.join(dest,'shared/catalog.json'),JSON.stringify(catalogFor(source)));
for(const file of fs.readdirSync(source))if(file.endsWith('.js'))fs.copyFileSync(path.join(source,file),path.join(dest,'shared',file));
for(const folder of ['assets','vendor']){
  if(!fs.existsSync(path.join(source,folder)))throw Error(`Missing renderer resources: ${folder}`);
  fs.cpSync(path.join(source,folder),path.join(dest,folder),{recursive:true});
}
fs.cpSync(path.join(root,'assets/standby'),path.join(dest,'assets/standby'),{recursive:true});

for(const file of ['live-controller.js','proactive-controller.js'])fs.copyFileSync(path.join(root,'../desktop/ui',file),path.join(dest,'shared',file));
fs.writeFileSync(path.join(dest,'shared/plana-prompt.json'),JSON.stringify({systemPrompt:fs.readFileSync(path.join(root,'../prompts/plana.system.md'),'utf8').trim()}));
fs.cpSync(path.join(root,'../desktop/ui/voices'),path.join(dest,'voices'),{recursive:true});

fs.appendFileSync(path.join(dest,'shared/proactive-controller.js'),'\nexport {createProactiveController};\n');

fs.cpSync(path.join(root,'assets/teleport'),path.join(dest,'assets/teleport'),{recursive:true});
fs.cpSync(path.join(root,'assets/click-effect'),path.join(dest,'assets/click-effect'),{recursive:true});
fs.cpSync(path.join(root,'assets/drag-effect'),path.join(dest,'assets/drag-effect'),{recursive:true});
