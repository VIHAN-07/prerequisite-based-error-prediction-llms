import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {sha256} from '../src/io.mjs';
import {codeDigest} from '../src/runner.mjs';

test('matched-probe builder honors explicit config binding and rejects a different configuration',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'kst-config-test-'));
 try{
  const cfg=JSON.parse(await readFile('config/study.json','utf8'));
  cfg.protocol_version='SYNTHETIC TEST FIXTURE - NO EMPIRICAL EVIDENCE';
  const bytes=JSON.stringify(cfg),config=join(dir,'config.json'),report=join(dir,'calibration.json');
  await writeFile(config,bytes);
  // This artificial metadata is used exclusively in a negative unit test.
  // Even with a matching config the wrong code hash must reject it before targets are read.
  await writeFile(report,JSON.stringify({synthetic:false,config_sha256:sha256(bytes),code_sha256:'intentionally-wrong'}));
  const invoke=(extra)=>spawnSync(process.execPath,['scripts/build-final-manifest.mjs','--calibration',report,...extra],{encoding:'utf8'});
  const defaultResult=invoke([]),alternate=invoke(['--config',config]);
  assert.notEqual(defaultResult.status,0);assert.match(defaultResult.stderr,/Real calibration under current config required/);
  assert.notEqual(alternate.status,0);assert.match(alternate.stderr,/Calibration code\/input manifest provenance mismatch/);
  assert.notEqual(await codeDigest(),'intentionally-wrong');
 }finally{await rm(dir,{recursive:true,force:true});}
});
