// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
const cli=new URL('../agent-first/0.1/cli.mjs',import.meta.url);
function run(...args){
  assert.ok(existsSync(cli),'one agent-first CLI entry must exist');
  const result=spawnSync(process.execPath,[fileURLToPath(cli),...args],{cwd:tmpdir(),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH}});
  assert.equal(result.error,undefined);return result;
}

test('the CLI exposes an inert catalog, usable examples and the real local lifecycle',()=>{
  const listed=run('catalog');assert.equal(listed.status,0,listed.stderr+listed.stdout);
  const catalog=JSON.parse(listed.stdout);
  assert.equal(catalog.modules.length,3);assert.ok(catalog.modules.every(m=>m.state==='registered'));
  const explained=run('explain','xenia.surface');assert.equal(explained.status,0,explained.stdout);
  assert.equal(JSON.parse(explained.stdout).example.resources[0].href,'https://example.com/about');
  const demonstrated=run('demo','--full');assert.equal(demonstrated.status,0,demonstrated.stderr+demonstrated.stdout);
  const demo=JSON.parse(demonstrated.stdout);
  assert.equal(demo.surface.profile,'xenia-surface/0.1');
  assert.equal(demo.covenant.declaration.status,'draft');
  assert.equal(demo.work.valid,true);
  assert.equal(demo.lifecycle.retired.state,'retired');
  assert.equal(demo.lifecycle.new_invocation_blocked,true);
  assert.equal(demo.agenttool_required,false);
});

test('an unreviewed provider package is refused before any provider code is imported',async()=>{
  const file=new URL('../agent-first/0.1/provider.mjs',import.meta.url);
  assert.ok(existsSync(file),'the optional provider boundary must exist');
  const {loadReviewedStarter}=await import(file.href);
  const root=mkdtempSync(path.join(tmpdir(),'xenia-provider-test-'));
  const marker=path.join(root,'executed');
  try{
    mkdirSync(path.join(root,'dist'));
    writeFileSync(path.join(root,'package.json'),'{}');
    writeFileSync(path.join(root,'dist/core.mjs'),`import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'not allowed');`);
    await assert.rejects(loadReviewedStarter(root),{code:'PROVIDER_PIN_MISMATCH'});
    assert.equal(existsSync(marker),false);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('the CLI runs through file and directory symlinks, including under --preserve-symlinks-main',()=>{
  const root=mkdtempSync(path.join(tmpdir(),'xenia-cli-symlink-'));
  try{
    const fileLink=path.join(root,'xenia-cli.mjs');
    const dirLink=path.join(root,'repo-link');
    symlinkSync(fileURLToPath(cli),fileLink);
    symlinkSync(fileURLToPath(new URL('..',import.meta.url)),dirLink);

    const viaFile=spawnSync(process.execPath,[fileLink,'arrive'],{cwd:tmpdir(),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH}});
    assert.equal(viaFile.error,undefined);
    assert.equal(viaFile.status,0,viaFile.stderr+viaFile.stdout);
    assert.equal(JSON.parse(viaFile.stdout).kind,'arrival');

    const badViaFile=spawnSync(process.execPath,[fileLink,'not-a-command'],{cwd:tmpdir(),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH}});
    assert.equal(badViaFile.error,undefined);
    assert.equal(badViaFile.status,2);
    assert.equal(JSON.parse(badViaFile.stdout).problem.code,'UNKNOWN_COMMAND');

    const badViaPreservedDir=spawnSync(
      process.execPath,
      ['--preserve-symlinks-main',path.join(dirLink,'agent-first','0.1','cli.mjs'),'not-a-command'],
      {cwd:tmpdir(),encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH}},
    );
    assert.equal(badViaPreservedDir.error,undefined);
    assert.equal(badViaPreservedDir.status,2);
    assert.equal(JSON.parse(badViaPreservedDir.stdout).problem.code,'UNKNOWN_COMMAND');
  }finally{rmSync(root,{recursive:true,force:true});}
});
