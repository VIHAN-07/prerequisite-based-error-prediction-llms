import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const load=p=>fs.readFileSync(path.join(root,p),'utf8');
const strip=s=>s.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'');
const result='// Generated; original scoring functions are in vendor/v2-cf-score-lib.mjs.\n(()=>{\n'+strip(load('vendor/v2-cf-score-lib.mjs'))+'\n'+strip(load('logic.mjs'))+'\nglobalThis.BECore={numeric,gradeEvent,same,ap,isValid,armScore,risks,uncertainty,grade,outcome,analyzeModel,simGrade};\n})();\n';
fs.writeFileSync(path.join(root,'app/core.js'),result);
