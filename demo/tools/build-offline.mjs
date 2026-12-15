import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=n=>fs.readFileSync(path.join(root,'app',n),'utf8');
let html=read('index.html').replace('<link rel="stylesheet" href="styles.css">',()=>'<style>\n'+read('styles.css')+'\n</style>');
for(const name of ['archive.js','core.js','app.js']){
 const js=read(name);if(/<\/script/i.test(js))throw Error('Unsafe inline script closing tag in '+name);
 html=html.replace('<script src="'+name+'"></script>',()=>'<script>\n'+js+'\n</script>');
}
if(/<script\s+src=|<link\s+rel="stylesheet"/i.test(html))throw Error('External resources remain');
fs.writeFileSync(path.join(root,'OFFLINE_DEMO.html'),html);
console.log('Built single-file offline demo ('+Buffer.byteLength(html)+' bytes).');
