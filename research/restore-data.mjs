import fs from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const base=path.dirname(fileURLToPath(import.meta.url));
const manifest=JSON.parse(await fs.readFile(path.join(base,'data-bundle/manifest.json'),'utf8'));
for(const entry of manifest){
 const destination=path.resolve(base,entry.path),source=path.resolve(base,entry.compressed);
 if(!destination.startsWith(base+path.sep)||!source.startsWith(base+path.sep))throw Error('Unsafe data path');
 const raw=gunzipSync(await fs.readFile(source));
 if(raw.length!==entry.size||createHash('sha256').update(raw).digest('hex')!==entry.sha256)throw Error('Data checksum mismatch: '+entry.path);
 try{const existing=await fs.readFile(destination);if(!existing.equals(raw))throw Error('Existing data differs; refusing to overwrite: '+entry.path);continue;}catch(e){if(e.code!=='ENOENT')throw e;}
 await fs.mkdir(path.dirname(destination),{recursive:true});await fs.writeFile(destination,raw,{flag:'wx'});
}
console.log('Verified and restored '+manifest.length+' frozen data files.');
