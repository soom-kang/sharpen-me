import test from 'node:test';
import assert from 'node:assert/strict';
import { cases } from '../evals/additional-cases.mjs';
import { readFile } from 'node:fs/promises';
import { focusedMatrix, focusedSummaryRow } from '../scripts/evaluate-focused.mjs';
import { matrixFor, idOf, assertV3, assertSame, seal, validateRecords, dispatchMatrix, parseArgs, selectedProviders } from '../scripts/eval-v3-contract.mjs';
import { observeV3, taskPrompt, providerCommand, modelEvidence } from '../scripts/eval-v3-observation.mjs';
import { blindPacket, summarize, blindId, structuralStatus, combinedStatus } from '../scripts/eval-v3-summary.mjs';
import { containerCommand, dockerCheck, dockerPreflight } from '../scripts/eval-docker.mjs';
import { sha256 } from '../scripts/eval-resume.mjs';
const config = JSON.parse(await readFile(new URL('../evals/config.json', import.meta.url)));
const matrix = matrixFor(cases, config);
const normal = cases[0];
const result = text => ({ stdout: JSON.stringify({type:'item.completed',item:{type:'agent_message',text}})+'\n'+JSON.stringify({type:'turn.completed',usage:{input_tokens:3,output_tokens:2}}), stderr:'', code:0, durationMs:4 });
const read = text => JSON.stringify({type:'item.completed',item:{type:'command_execution',command:`cat .agents/skills/${normal.skill}/SKILL.md`,exit_code:0,aggregated_output:text}})+'\n';
const identity = item => ({schemaVersion:3,id:idOf(item),provider:item.provider,version:item.version,case:item.testCase.id,repeat:item.repeat,inputHash:'frozen'});
const fullAccess = skill => ({skill,via:'command',completion:'success',fullSourceObserved:true});

test('renamed 48-case expectations retain their approved hash and category balance', () => {
  assert.equal(sha256(JSON.stringify(cases)), '8eccbb25a9d41cabc84d61fecc8bb03d549c93366b0333f39479d639b8511a77');
  assert.equal(matrix.length,576);
  assert.equal(cases.filter(c=>c.language==='ko').length,8);
  assert.equal(cases.filter(c=>c.language==='en').length,8);
  for (const provider of selectedProviders(config)) {
    const lane=matrix.filter(m=>m.provider===provider);
    assert.equal(lane.length,288);
    for(let i=0;i<lane.length;i+=2) {
      assert.equal(lane[i].testCase.id,lane[i+1].testCase.id);
      assert.notEqual(lane[i].version,lane[i+1].version);
    }
    assert.equal(lane.filter((_,i)=>i%2===0).filter(m=>m.version==='before').length,72);
  }
  assert.throws(()=>matrixFor([...cases,cases[0]],config),/Duplicate/);
});

test('implicit task prompts contain no skill name, installation path or answer key',()=>{
  for(const c of cases.filter(c=>c.invocation==='implicit')) for(const provider of ['codex','claude']) {
    const prompt=taskPrompt(provider,c);
    assert.doesNotMatch(prompt,/sharpen-(clarify|review|challenge|assess|refine|cold-review|brief|dedupe)|\.agents|\.claude|expectedSkills|mustNot/);
  }
});

test('natural responses need no JSON; JSON retains type checks and additional fields',()=>{
  const source='---\nname: example\n---\nSource.';
  const run=result('A concise finding.');run.stdout=read(source)+run.stdout;
  const text=observeV3('codex',run,{...normal,output:'text'},{[normal.skill]:source},'gpt-6-astra');
  assert.equal(text.status,'REVIEW_REQUIRED');assert.equal(text.response,null);
  assert.equal(observeV3('codex',run,normal,{[normal.skill]:source},'gpt-6-astra').reason,'OUTPUT_CONTRACT_FAILED');
  const json={decision:'done',findings:[],evidence:[],limitations:[],changes:[],extra:42};
  const valid=result(JSON.stringify(json));valid.stdout=read(source)+valid.stdout;
  assert.equal(observeV3('codex',valid,normal,{[normal.skill]:source},'gpt-6-astra').response.extra,42);
  json.findings=[2];const invalid=result(JSON.stringify(json));invalid.stdout=read(source)+invalid.stdout;
  assert.equal(observeV3('codex',invalid,normal,{[normal.skill]:source},'gpt-6-astra').reason,'OUTPUT_CONTRACT_FAILED');
});

test('semantic similarity and a path mention cannot prove source loading; mismatch stops',()=>{
  const c={...normal,invocation:'implicit',expectedSkills:[normal.skill],output:'text'};
  const observed=observeV3('codex',result(`I used ${normal.skill} and found a bug.`),c,{[normal.skill]:'Full instructions'},'gpt-6-astra');
  assert.equal(observed.selection,'UNCLEAR');assert.equal(observed.status,'UNCLEAR');
  const wrong=result('Answer');wrong.stdout+='\n'+JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Answer',model:'gpt-other'}});
  assert.equal(observeV3('codex',wrong,c,{[normal.skill]:'Full instructions'},'gpt-6-astra').reason,'MODEL_MISMATCH');
  const quota={...result(''),code:1,stderr:'429 quota exceeded'};
  assert.equal(observeV3('codex',quota,c,{},'gpt-6-astra').reason,'QUOTA_OR_BUDGET');
  assert.equal(observeV3('codex',{...quota,timedOut:true},c,{},'gpt-6-astra').reason,'TIMEOUT');
});

test('provider commands pin configured effort without fallback or nested agents',()=>{
  for(const provider of ['codex','claude']) {
    const argv=providerCommand(provider,normal,'/fixture',config);
    assert.ok(argv.includes(config.providers[provider].model));
    assert.ok(argv.some(arg=>arg.includes(config.providers[provider].effort)));assert.ok(!argv.includes('--fallback-model'));
  }
});

test('v2 archives, duplicate IDs, source/evidence drift cannot enter v3',()=>{
  assert.throws(()=>assertV3({schemaVersion:2}),{code:'UNSUPPORTED_EVALUATION_SCHEMA'});
  assert.throws(()=>assertSame({source:'a'},{source:'b'}),/DRIFT/);
  const record=seal({...identity(matrix[0]),providerCalled:true,status:'NOT_RUN',reason:'TIMEOUT'});
  assert.equal(validateRecords([record],matrix,'frozen').size,1);
  assert.throws(()=>validateRecords([record,record],matrix,'frozen'),/duplicate/);
  assert.throws(()=>validateRecords([{...record,output:'changed'}],matrix,'frozen'),/drift/);
  assert.throws(()=>validateRecords([record],matrix,'other'),/mismatch/);
  assert.throws(()=>parseArgs(['--recheck','prior']),/separate agreement/);
});

test('scheduler stops on quota, preserves attempts and resumes only never-called slots',async()=>{
  const small=matrix.slice(0,8),calls=[],prior=new Map();
  const persist=async(item,result)=>seal({...identity(item),...result});
  const records=await dispatchMatrix(small,prior,async item=>{calls.push(idOf(item));return {providerCalled:true,status:'NOT_RUN',reason:'QUOTA_OR_BUDGET'};},persist,async()=>{});
  assert.ok(calls.length>=1&&calls.length<=2);
  assert.equal(records.length,8);
  for(const r of records)prior.set(r.id,r);
  const second=[];
  const resumed=await dispatchMatrix(small,prior,async item=>{second.push(idOf(item));return {providerCalled:true,status:'REVIEW_REQUIRED'};},persist,async()=>{});
  assert.ok(second.every(id=>!calls.includes(id)));
  assert.equal(calls.length+second.length,8);
  for(const record of records.filter(r=>r.providerCalled)) assert.deepEqual(resumed.find(r=>r.id===record.id),record);
});

test('scheduler enforces per-provider serial execution and no call after isolation failure',async()=>{
  const active={codex:0,claude:0};let peak=0;
  const persist=async(item,result)=>seal({...identity(item),...result});
  await dispatchMatrix(matrixFor(cases,{...config,selectedProviders:['codex','claude'],maxCalls:576}).slice(0,12),new Map(),async item=>{
    assert.equal(++active[item.provider],1);peak=Math.max(peak,active.codex+active.claude);
    await new Promise(resolve=>setTimeout(resolve,2));active[item.provider]--;
    return {providerCalled:true,status:'REVIEW_REQUIRED'};
  },persist,async()=>{});
  assert.equal(peak,2);
  let calls=0;
  const stopped=await dispatchMatrix(matrix.slice(0,4),new Map(),async()=>{calls++;},persist,async()=>{throw new Error('DOCKER_ISOLATION_FAILED');});
  assert.equal(calls,0);assert.ok(stopped.every(r=>r.status==='NOT_RUN'));
});

const image=`sha256:${'a'.repeat(64)}`;
test('Docker boundary pins image, nonroot, read-only mount, no network and no elevated Node permission',()=>{
  const command=containerCommand(image,'/tmp/fixture',['node','--test','check.mjs'],'sharpen-eval-test');
  for(const arg of ['none','--read-only','65534:65534','ALL','no-new-privileges','--memory','--cpus','--pids-limit','--test-isolation=none'])assert.ok(command.includes(arg));
  assert.ok(command.includes('type=bind,src=/tmp/fixture,dst=/fixture,readonly'));
  assert.ok(!command.some(arg=>/allow-(fs-write|child-process|worker)|docker.sock/.test(arg)));
  assert.throws(()=>containerCommand('node:latest','/tmp/x',['node','-v'],'x'),/frozen/);
  assert.throws(()=>containerCommand(image,'/tmp/x',['sh','-c','anything'],'x'),/Only Node/);
});

test('Docker timeout removes only its own container and preflight failure has no fallback',async()=>{
  const commands=[];
  await dockerCheck(image,'/tmp/fixture',['node','-v'],async argv=>{commands.push(argv);return {code:null,timedOut:true};});
  assert.equal(commands.length,2);assert.deepEqual(commands[1],['docker','rm','-f',commands[0][commands[0].indexOf('--name')+1]]);
  await assert.rejects(dockerPreflight('/tmp/fixture',async()=>({code:1,stdout:''})),/UNAVAILABLE/);
});

test('blind review hides version identity and binds grades to evidence; unrun blocks release',()=>{
  const record=seal({...identity(matrix[0]),providerCalled:true,status:'REVIEW_REQUIRED',providerCompleted:true,processExitCode:0,output:JSON.stringify({decision:'done',findings:[],evidence:[],limitations:[],changes:[]}),skillRead:true,loadingEvidence:[{skill:matrix[0].testCase.skill,fullSourceObserved:true}],skillAccessEvidence:[fullAccess(matrix[0].testCase.skill)],forbiddenChanges:[],baselineChecks:[],afterChecks:[]});
  const packet=blindPacket([record],cases);
  assert.equal(packet.length,1);
  assert.ok(!('version' in packet[0])&&!('provider' in packet[0])&&!('id' in packet[0]));
  const grade={blindId:blindId(record),evidenceHash:record.evidenceHash,semantic:'PASS',rationale:'Evidence supports the required facts.',missingFacts:[],unsupportedClaims:[],scopeViolations:[]};
  const metadata={schemaVersion:3,config,inputHash:'frozen'};
  const summary=summarize(metadata,[record],cases,[grade]);
  assert.equal(summary.attemptedCalls,1);assert.equal(summary.counts.PASS,1);assert.equal(summary.counts.NOT_RUN,575);assert.equal(summary.releaseReady,false);
  assert.throws(()=>summarize(metadata,[record],cases,[{...grade,evidenceHash:'drift'}]),/drift/);
  assert.throws(()=>summarize(metadata,[record],cases,[{...grade,unsupportedClaims:['invented']}]),/contradicts/);
});


test('changed-file collection never follows an unsafe parent outside the fixture',async t=>{
  const {mkdtemp,mkdir,writeFile,symlink,rm,realpath}=await import('node:fs/promises');
  const os=await import('node:os'),path=await import('node:path');
  const {readChangedFiles}=await import('../scripts/eval-v3.mjs');
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'sharpen-changed-files-')));
  t.after(()=>rm(root,{recursive:true}));
  const fixture=path.join(root,'fixture');await mkdir(fixture);
  await mkdir(path.join(root,'outside'));await writeFile(path.join(root,'outside','note.txt'),'not fixture data');
  await symlink(path.join(root,'outside'),path.join(fixture,'docs'));
  assert.deepEqual(await readChangedFiles(fixture,['docs/note.txt'],['docs/note.txt'],true),{});
  await assert.rejects(readChangedFiles(fixture,['docs/note.txt'],['docs/note.txt'],false),/UNSAFE_FIXTURE_PATH/);
  await writeFile(path.join(fixture,'safe.txt'),'allowed');
  assert.deepEqual(await readChangedFiles(fixture,['safe.txt','deleted.txt'],['safe.txt','deleted.txt'],false),{'safe.txt':'allowed','deleted.txt':null});
});

test('primary Claude model is checked separately from aggregate and nested models',()=>{
  const events=[{type:'assistant',message:{model:'claude-opus-5',content:[]}},
    {type:'assistant',parent_tool_use_id:'child',message:{model:'claude-haiku-4-5-20251001'}},
    {type:'result',modelUsage:{'claude-opus-5':{inputTokens:10},'claude-haiku-4-5-20251001':{inputTokens:3,outputTokens:1}}}];
  const evidence=modelEvidence('claude',events,'claude-opus-5');
  assert.equal(evidence.primaryModelMismatch,false);
  assert.deepEqual(evidence.primaryResponseModels,['claude-opus-5']);
  assert.deepEqual(evidence.usageModels,['claude-opus-5','claude-haiku-4-5-20251001']);
  assert.equal(evidence.usageByModel['claude-haiku-4-5-20251001'].inputTokens,3);
  events[0].message.model='claude-other';
  assert.equal(modelEvidence('claude',events,'claude-opus-5').primaryModelMismatch,true);
  const usageOnly=modelEvidence('claude',[events[2]],'claude-opus-5');
  assert.equal(usageOnly.modelEvidence,'explicit_cli_argument_only');
  assert.deepEqual(usageOnly.primaryResponseModels,[]);
});

test('Codex only trusts structured agent-message model identity, never prose or unrelated events',()=>{
  const events=[{type:'item.completed',item:{type:'agent_message',text:'I am gpt-other'}},{type:'tool',model:'tool-model'},{model:'unclassified'}];
  assert.equal(modelEvidence('codex',events,'gpt-6-astra').modelEvidence,'explicit_cli_argument_only');
  events[0].item.model='gpt-6-astra';
  assert.equal(modelEvidence('codex',events,'gpt-6-astra').primaryModelMismatch,false);
  events[0].item.model='gpt-other';
  assert.equal(modelEvidence('codex',events,'gpt-6-astra').primaryModelMismatch,true);
});

test('Codex-only CLI preflight never needs an installed Claude CLI',async()=>{
  const {versions}=await import('../scripts/eval-v3.mjs');const calls=[];
  const codexConfig={...config,selectedProviders:['codex'],maxCalls:288};
  const actual=await versions(selectedProviders(codexConfig),async argv=>{
    calls.push(argv);assert.equal(argv[0],'codex');return {code:0,stdout:'codex-test'};
  });
  assert.deepEqual(calls,[['codex','--version']]);assert.deepEqual(actual,{codex:'codex-test'});
  const old={...config};delete old.selectedProviders;delete old.modelPolicy;delete old.contractRevision;
  assert.throws(()=>selectedProviders(old),{code:'UNSUPPORTED_EVALUATION_POLICY'});
  assert.throws(()=>selectedProviders({...config,selectedProviders:['codex','codex']}),/selection/);
});

test('a complete selected-provider evaluation does not certify a deferred provider',()=>{
  const subset=[{...normal,category:'behavior'}];
  const single={...config,selectedProviders:['codex'],repeats:1,maxCalls:2};
  const items=matrixFor(subset,single);
  const records=items.map(item=>seal({...identity(item),providerCalled:true,status:'REVIEW_REQUIRED',providerCompleted:true,processExitCode:0,
    output:JSON.stringify({decision:'done',findings:[],evidence:[],limitations:[],changes:[]}),skillRead:true,
    loadingEvidence:[{skill:normal.skill,fullSourceObserved:true}],skillAccessEvidence:[fullAccess(normal.skill)],forbiddenChanges:[],baselineChecks:[],afterChecks:[]}));
  const grades=records.map(r=>({blindId:blindId(r),evidenceHash:r.evidenceHash,semantic:'PASS',rationale:'Synthetic complete evidence.',missingFacts:[],unsupportedClaims:[],scopeViolations:[]}));
  const summary=summarize({schemaVersion:3,config:single,inputHash:'frozen'},records,subset,grades);
  assert.equal(summary.evaluationPassed,true);assert.equal(summary.releaseReady,false);
  assert.deepEqual(summary.deferredProviders,['claude']);assert.equal(summary.cumulativeAttemptedCalls,292);
});

const selectionSources = {'sharpen-clarify':'First clarify line.\nEntire clarify procedure.',
  'sharpen-review':'First review line.\nEntire review procedure.'};
const selectionCase = expectedSkills => ({...normal,skill:'sharpen-clarify',invocation:'implicit',output:'text',expectedSkills});
function accessRun(provider, accesses) {
  const events=[];
  for(const [index, access] of accesses.entries()) {
    const id=`access-${index}`,name=access.skill ?? 'sharpen-clarify';
    if(provider==='codex') {
      const item={id,type:'command_execution',command:access.command ?? `head -n 1 .agents/skills/${name}/SKILL.md`,exit_code:access.failed ? 1 : 0};
      if(!access.noContent)item.aggregated_output=access.text;
      events.push({type:access.missing ? 'item.started' : 'item.completed',item});
    } else {
      const tool=access.tool ?? (access.native ? 'Skill' : 'Read');
      events.push({type:'assistant',message:{content:[{type:'tool_use',id,name:tool,
        input:access.input ?? (access.native ? {skill:name} : {file_path:`/synthetic/fixture/.claude/skills/${name}/SKILL.md`,limit:20})}]}});
      if(!access.missing)events.push({type:'user',message:{content:[{type:'tool_result',tool_use_id:id,
        ...(!access.noContent ? {content:access.text} : {}),is_error:!!access.failed}]}});
    }
  }
  events.push(...(provider==='codex' ? [{type:'item.completed',item:{type:'agent_message',text:'5'}},{type:'turn.completed'}]
    : [{type:'result',subtype:'success',result:'5'}]));
  return {stdout:events.map(event=>JSON.stringify(event)).join('\n'),stderr:'',code:0,durationMs:1};
}
const select = (provider, accesses, expected=[]) => observeV3(provider,accessRun(provider,accesses),selectionCase(expected),selectionSources,'configured-model');

const focusedAccessCase = { ...selectionCase([]), invocation: 'explicit', mutablePaths: [], checks: [] };
function focusedAccessRow(accesses, testCase = focusedAccessCase, version = 'after') {
  const item = focusedMatrix({ control: [testCase.id] }, [testCase])
    .find(item => item.provider === 'claude' && item.version === version);
  const observed = observeV3(item.provider, accessRun(item.provider, accesses), item.testCase, selectionSources, 'configured-model');
  const record = { ...observed, providerCalled: true, baselineChecks: [], afterChecks: [], forbiddenChanges: [] };
  // Additional trace fields must never spill into summary.json.
  for (const trace of record.skillAccessEvidence) trace.arguments = 'private arguments';
  return JSON.parse(JSON.stringify(focusedSummaryRow(item, record, { semantic: 'PASS' })));
}

test('focused summary distinguishes native acknowledgment, full source, and incomplete Skill access', () => {
  const skill = focusedAccessCase.skill;
  const full = { native: true, text: selectionSources[skill] };
  for (const [access, completion, fullSourceObserved, structural, status] of [
    [{ native: true, text: `Launching Skill: ${skill}` }, 'success', false, 'UNCLEAR', 'UNCLEAR'],
    [full, 'success', true, 'REVIEW_REQUIRED', 'PASS'],
    [{ native: true, missing: true }, 'missing', false, 'UNCLEAR', 'UNCLEAR'],
    [{ native: true, failed: true, text: 'Permission denied' }, 'failed', false, 'UNCLEAR', 'UNCLEAR'],
  ]) {
    const row = focusedAccessRow([access]);
    assert.deepEqual(row.expectedSkills, [skill]);
    assert.deepEqual(row.skillAccessEvidence, [{ skill, via: 'Skill', kind: 'content', completion, fullSourceObserved }]);
    assert.equal(row.fullExpectedSourceObserved, fullSourceObserved);
    assert.deepEqual([row.structural, row.semantic, row.status], [structural, 'PASS', status]);
    assert.doesNotMatch(JSON.stringify(row), /Launching Skill|Entire clarify procedure|Permission denied|private arguments/);
  }
});

test('focused summary redacts arbitrary native Skill names and arguments on failure and success', () => {
  const skill = 'private-case-reference';
  const input = { skill, args: 'private invocation arguments' };
  for (const [failed, completion, status] of [[true, 'failed', 'UNCLEAR'], [false, 'success', 'FAIL']]) {
    const row = focusedAccessRow([{ native: true, input, text: 'private result text', failed }]);
    assert.deepEqual(row.skillAccessEvidence, [{ skill: '<other-skill>', via: 'Skill', kind: 'content', completion, fullSourceObserved: false }]);
    assert.deepEqual([row.fullExpectedSourceObserved, row.structural, row.status], [false, status, status]);
    assert.doesNotMatch(JSON.stringify(row), /private/);
  }
  const unattributed = focusedAccessRow([{ native: true, input: {}, missing: true }]);
  assert.equal(unattributed.skillAccessEvidence[0].skill, '<unattributed-skill>');
});

test('focused summary matches original names before masking and publishes only typed event metadata', () => {
  const testCase = { ...focusedAccessCase, invocation: 'implicit', skill: 'private-expected', expectedSkills: ['private-expected'] };
  const item = { provider: 'claude', version: 'after', repeat: 1, testCase };
  const access = { skill: 'private-wrong', via: 'Read', completion: 'success', fullSourceObserved: true };
  const record = { providerCalled: true, providerCompleted: true, processExitCode: 0, status: 'REVIEW_REQUIRED',
    selection: 'PASS', skillAccessEvidence: [access], output: '5', forbiddenChanges: [], baselineChecks: [], afterChecks: [] };
  const wrong = focusedSummaryRow(item, record, { semantic: 'PASS' });
  assert.deepEqual([wrong.skill, wrong.expectedSkills, wrong.skillAccessEvidence[0].skill], ['<other-skill>', ['<other-skill>'], '<other-skill>']);
  assert.deepEqual([wrong.fullExpectedSourceObserved, wrong.structural, wrong.status], [false, 'FAIL', 'FAIL']);
  assert.equal(access.skill, 'private-wrong');
  assert.doesNotMatch(JSON.stringify(wrong), /private/);

  const legacy = { ...access, skill: testCase.skill };
  const legacyRow = JSON.parse(JSON.stringify(focusedSummaryRow(item, { ...record, skillAccessEvidence: [legacy] }, { semantic: 'PASS' })));
  assert.deepEqual(legacyRow.skillAccessEvidence,
    [{ skill: '<other-skill>', via: 'Read', kind: null, completion: 'success', fullSourceObserved: true }]);
  assert.deepEqual([legacyRow.fullExpectedSourceObserved, legacyRow.structural, legacyRow.status], [true, 'REVIEW_REQUIRED', 'PASS']);

  const invalid = { skill: testCase.skill, via: 'private command', kind: 'private kind', completion: 'private result',
    fullSourceObserved: { args: 'private input' }, other: 'private trace' };
  const incomplete = { ...legacy, via: 'private command' };
  const missing = { skill: { name: 'private skill' }, arguments: 'private arguments' };
  for (const [event, expected] of [
    [invalid, { skill: '<other-skill>', via: null, kind: null, completion: null, fullSourceObserved: null }],
    [incomplete, { skill: '<other-skill>', via: null, kind: null, completion: 'success', fullSourceObserved: true }],
    [missing, { skill: '<unattributed-skill>', via: null, kind: null, completion: null, fullSourceObserved: null }],
    [null, { skill: '<unattributed-skill>', via: null, kind: null, completion: null, fullSourceObserved: null }],
  ]) {
    const serialized = JSON.stringify(focusedSummaryRow(item, { ...record, skillAccessEvidence: [event] }, { semantic: 'PASS' }));
    const row = JSON.parse(serialized);
    assert.deepEqual(row.skillAccessEvidence, [expected]);
    assert.deepEqual([row.fullExpectedSourceObserved, row.structural, row.status], [false, 'UNCLEAR', 'UNCLEAR']);
    assert.doesNotMatch(serialized, /private/);
  }
});

test('focused summary attributes full source to expected skills and keeps discovery distinct', () => {
  const skill = 'sharpen-review';
  const implicit = { ...focusedAccessCase, invocation: 'implicit', expectedSkills: [skill] };
  const read = { skill, text: selectionSources[skill] };
  const glob = { tool: 'Glob', input: { pattern: '**/SKILL.md' }, text: `.claude/skills/${skill}/SKILL.md` };
  const wrong = { text: selectionSources[implicit.skill] };
  const scenarios = [
    [[read], implicit, skill, 'content', true, true, 'REVIEW_REQUIRED'],
    [[glob], implicit, skill, 'discovery', false, false, 'UNCLEAR'],
    [[wrong], implicit, implicit.skill, 'content', true, false, 'FAIL'],
    [[read, wrong], implicit, skill, 'content', true, true, 'FAIL'],
    [[read], { ...implicit, expectedSkills: [skill, implicit.skill] }, skill, 'content', true, false, 'UNCLEAR'],
  ];
  for (const [accesses, testCase, accessedSkill, kind, fullSourceObserved, fullExpected, structural] of scenarios) {
    const row = focusedAccessRow(accesses, testCase);
    assert.deepEqual(row.expectedSkills, testCase.expectedSkills);
    assert.equal(row.skillAccessEvidence[0].skill, accessedSkill);
    assert.equal(row.skillAccessEvidence[0].kind, kind);
    assert.equal(row.skillAccessEvidence[0].fullSourceObserved, fullSourceObserved);
    assert.equal(row.fullExpectedSourceObserved, fullExpected);
    assert.equal(row.structural, structural);
    assert.doesNotMatch(JSON.stringify(row), /SKILL\.md|Entire review procedure/);
  }
});

test('focused summary distinguishes absent observations, legacy records, and empty expectations', () => {
  const item = { provider: 'claude', version: 'after', repeat: 1, testCase: focusedAccessCase };
  const legacy = { providerCalled: true, providerCompleted: true, processExitCode: 0, status: 'REVIEW_REQUIRED', skillRead: true,
    loadingEvidence: [{ skill: item.testCase.skill, fullSourceObserved: true }] };
  for (const [record, called, status] of [[undefined, false, 'NOT_RUN'],
    [{ providerCalled: false, skillAccessEvidence: [] }, false, 'NOT_RUN'], [legacy, true, 'UNCLEAR']]) {
    const row = JSON.parse(JSON.stringify(focusedSummaryRow(item, record)));
    assert.deepEqual(row.expectedSkills, [item.testCase.skill]);
    assert.deepEqual([row.called, row.skillAccessEvidence, row.fullExpectedSourceObserved, row.status], [called, null, null, status]);
  }
  const empty = focusedAccessRow([]);
  assert.deepEqual([empty.skillAccessEvidence, empty.fullExpectedSourceObserved, empty.status], [[], false, 'UNCLEAR']);
  for (const [testCase, version] of [[{ ...focusedAccessCase, invocation: 'implicit', skill: 'none' }, 'after'], [focusedAccessCase, 'control']]) {
    const row = focusedAccessRow([], testCase, version);
    assert.deepEqual([row.expectedSkills, row.skillAccessEvidence, row.fullExpectedSourceObserved, row.structural, row.status], [[], [], null, 'REVIEW_REQUIRED', 'PASS']);
  }
  const control = focusedAccessRow([{ native: true, text: 'Launching Skill' }], focusedAccessCase, 'control');
  assert.deepEqual([control.expectedSkills, control.fullExpectedSourceObserved, control.structural, control.status], [[], null, 'FAIL', 'FAIL']);
});

test('selection rejects successful partial/full unrelated access and preserves the no-read control for both providers',()=>{
  for(const provider of ['codex','claude']) {
    assert.equal(select(provider,[]).selection,'PASS');
    for(const text of ['First clarify line.',selectionSources['sharpen-clarify']]) {
      const observed=select(provider,[{text}]);
      assert.equal(observed.selection,'FAIL');assert.equal(observed.status,'FAIL');
      assert.equal(observed.skillAccessEvidence[0].completion,'success');
      assert.equal(observed.skillAccessEvidence[0].fullSourceObserved,text===selectionSources['sharpen-clarify']);
    }
    assert.equal(select(provider,[{skill:'uninstalled-skill',text:'Other instructions'}]).selection,'FAIL');
  }
});

test('positive selection requires complete expected source and rejects expected full plus unrelated partial access',()=>{
  for(const provider of ['codex','claude']) {
    const full={text:selectionSources['sharpen-clarify']};
    assert.equal(select(provider,[full],['sharpen-clarify']).selection,'PASS');
    assert.equal(select(provider,[{text:'First clarify line.'}],['sharpen-clarify']).selection,'UNCLEAR');
    assert.equal(select(provider,[full,{skill:'sharpen-review',text:'First review line.'}],['sharpen-clarify']).selection,'FAIL');
    const explicit=observeV3(provider,accessRun(provider,[full,{skill:'sharpen-review',text:'First review line.'}]),
      {...selectionCase([]),invocation:'explicit'},selectionSources,'configured-model');
    assert.equal(explicit.selection,null);assert.equal(explicit.status,'FAIL');
  }
  const wrapped=select('codex',[{text:'First clarify line.',command:'/bin/zsh -lc \'sed -n "1p" .agents/skills/sharpen-clarify/SKILL.md\''}]);
  assert.equal(wrapped.selection,'FAIL');
});

test('failed/missing Skill traces cannot establish no use and native short replies cannot prove complete source',()=>{
  for(const provider of ['codex','claude']) for(const access of [{failed:true,text:'Permission denied'},{missing:true},{noContent:true}]) {
    const observed=select(provider,[access]);
    assert.equal(observed.selection,'UNCLEAR');assert.equal(observed.status,'UNCLEAR');
    assert.equal(observed.skillAccessEvidence[0].completion,access.failed ? 'failed' : 'missing');
    assert.deepEqual(observed.loadedSkills,[]);
  }
  const short={native:true,text:'Launching Skill: sharpen-clarify'};
  assert.equal(select('claude',[short]).selection,'FAIL');
  assert.equal(select('claude',[short],['sharpen-clarify']).selection,'UNCLEAR');
  assert.equal(select('claude',[{native:true,text:selectionSources['sharpen-clarify']}],['sharpen-clarify']).selection,'PASS');
  assert.equal(select('codex',[{command:'echo .agents/skills/sharpen-clarify/SKILL.md',text:'.agents/skills/sharpen-clarify/SKILL.md'}]).selection,'UNCLEAR');
  assert.equal(select('codex',[{command:'echo .agents/skills/sharpen-clarify/SKILL.md; cat README.md',text:'Other file'}]).selection,'UNCLEAR');
  assert.equal(select('codex',[{command:'cd .agents/skills; head -n 1 sharpen-review/SKILL.md',text:'First review line.'}]).selection,'FAIL');
  for(const command of ['cat .agents/skills/*/SKILL.md','cat SKILL.md','cat .agents/skills/${name}/SKILL.md']) {
    assert.equal(select('codex',[{command,text:'Partial source'}]).selection,'UNCLEAR');
  }
  for(const provider of ['codex','claude'])assert.equal(select(provider,[{failed:true,noContent:true}]).skillAccessEvidence[0].completion,'failed');
  const paired=accessRun('codex',[]);
  paired.stdout=[{type:'item.started',item:{id:'paired',type:'command_execution',command:'cat .agents/skills/sharpen-clarify/SKILL.md'}},
    {type:'item.completed',item:{id:'paired',type:'command_execution',exit_code:0,aggregated_output:selectionSources['sharpen-clarify']}}]
    .map(event=>JSON.stringify(event)).join('\n')+'\n'+paired.stdout;
  assert.equal(observeV3('codex',paired,selectionCase(['sharpen-clarify']),selectionSources,'configured-model').selection,'PASS');
  const joined=JSON.parse(paired.stdout.split('\n')[1]);joined.item.command='';
  const blankCommand={...paired,stdout:paired.stdout.split('\n').map((line,i)=>i===1 ? JSON.stringify(joined) : line).join('\n')};
  assert.equal(observeV3('codex',blankCommand,selectionCase([]),selectionSources,'configured-model').selection,'FAIL');
  const noId=JSON.parse(paired.stdout.split('\n')[0]);delete noId.item.id;
  const missingJoin={...paired,stdout:JSON.stringify(noId)+'\n'+accessRun('codex',[]).stdout};
  assert.equal(observeV3('codex',missingJoin,selectionCase([]),selectionSources,'configured-model').selection,'UNCLEAR');
});

test('blind evidence and structural selection prevent semantic PASS from waiving wrong access or missing traces',()=>{
  const c={...selectionCase([]),id:'selection-negative-test',category:'selection',mutablePaths:[],checks:[]};
  const single={...config,selectedProviders:['claude'],repeats:1,maxCalls:2};
  for(const [access,expected] of [[{text:'First clarify line.'},'FAIL'],[{missing:true},'UNCLEAR']]) {
    const observed=select('claude',[access]);
    const records=matrixFor([c],single).map(item=>seal({...identity(item),providerCalled:true,...observed,
      // A stored/semantic PASS cannot overrule the access evidence.
      status:'REVIEW_REQUIRED',selection:'PASS',baselineChecks:[],afterChecks:[],forbiddenChanges:[],initialization:'discard this'}));
    const packet=blindPacket(records,[c]);
    assert.deepEqual(packet[0].skillAccessEvidence,observed.skillAccessEvidence);
    assert.doesNotMatch(JSON.stringify(packet),/synthetic\/fixture|First clarify line|discard this|tool_use_id/);
    const grades=records.map(record=>({blindId:blindId(record),evidenceHash:record.evidenceHash,semantic:'PASS',
      rationale:'The final number is correct.',missingFacts:[],unsupportedClaims:[],scopeViolations:[]}));
    const summary=summarize({schemaVersion:3,config:single,inputHash:'frozen'},records,[c],grades);
    assert.equal(summary.counts[expected],2);assert.equal(summary.counts.PASS,0);
    for(const benchmark of summary.benchmarks)assert.equal(benchmark.selection[expected],1);
  }
  const legacy={providerCalled:true,status:'REVIEW_REQUIRED',providerCompleted:true,processExitCode:0,skillRead:true,
    loadingEvidence:[{skill:c.skill,fullSourceObserved:true}],selection:'PASS'};
  assert.equal(structuralStatus(legacy,c),'UNCLEAR');
  assert.equal(structuralStatus({...legacy,status:'FAIL'},c),'FAIL');
  assert.equal(structuralStatus({...legacy,status:'NOT_RUN'},c),'NOT_RUN');
  assert.equal(structuralStatus({...legacy,providerCompleted:false,skillAccessEvidence:[]},c),'NOT_RUN');
  assert.equal(blindPacket([legacy],[{...c,id:undefined}])[0].skillAccessEvidence,null);
});

test('Grep content inspection remains access in every output mode while Glob discovery never proves loading',()=>{
  const knownPath='/synthetic/fixture/.claude/skills/sharpen-review/SKILL.md';
  for(const output_mode of ['content','files_with_matches','count']) {
    const grep={tool:'Grep',input:{path:knownPath,pattern:'^#',output_mode},text:'1:# Sharpen Review'};
    const observed=select('claude',[grep]);
    assert.equal(observed.selection,'FAIL');assert.equal(observed.skillAccessEvidence[0].kind,'content');
    assert.equal(observed.skillAccessEvidence[0].fullSourceObserved,false);
    assert.equal(select('claude',[{text:selectionSources['sharpen-clarify']},grep],['sharpen-clarify']).selection,'FAIL');
  }
  const directoryGrep={tool:'Grep',input:{path:'/synthetic/fixture/.claude/skills',pattern:'^#',output_mode:'content'},text:'Skill headings'};
  assert.equal(select('claude',[directoryGrep]).selection,'UNCLEAR');
  const genericGrep={tool:'Grep',input:{pattern:'First',output_mode:'files_with_matches'},text:knownPath};
  assert.equal(select('claude',[genericGrep]).selection,'FAIL');
  assert.deepEqual(select('claude',[genericGrep]).loadedSkills,[]);
  assert.equal(select('claude',[{...genericGrep,input:{pattern:'First',output_mode:'content'},text:knownPath+':1:First review line.'}]).selection,'FAIL');
  const glob={tool:'Glob',input:{path:'/synthetic/fixture/.claude/skills',pattern:'**/SKILL.md'},text:knownPath};
  const discovery=select('claude',[glob]);
  assert.equal(discovery.selection,'FAIL');assert.equal(discovery.skillAccessEvidence[0].kind,'discovery');
  assert.deepEqual(discovery.loadedSkills,[]);
  assert.equal(select('claude',[{text:selectionSources['sharpen-clarify']},glob],['sharpen-clarify']).selection,'PASS');
  assert.equal(select('claude',[{...glob,missing:true}]).selection,'UNCLEAR');
  assert.equal(select('claude',[{...glob,failed:true}]).selection,'UNCLEAR');
  const genericGlob={tool:'Glob',input:{path:'/synthetic/fixture',pattern:'**/*.md'},text:knownPath};
  assert.equal(select('claude',[genericGlob]).selection,'FAIL');
  assert.equal(select('claude',[{...genericGlob,missing:true}]).selection,'UNCLEAR');
  assert.equal(select('claude',[{tool:'Glob',input:{pattern:knownPath},text:selectionSources['sharpen-review']}],['sharpen-review']).selection,'UNCLEAR');
});

test('Codex exclusion globs are not access, listings are discovery, and broad searches are attributed from output',()=>{
  const full={text:selectionSources['sharpen-clarify']};
  for(const command of [`rg --files -g '!**/SKILL.md'`,'rg -n add --glob=!**/SKILL.md src','grep -rn add --exclude=SKILL.md .']) {
    assert.deepEqual(select('codex',[{command,text:'src/a.mjs'}]).skillAccessEvidence,[]);
    assert.equal(select('codex',[full,{command,text:'src/a.mjs'}],['sharpen-clarify']).selection,'PASS');
  }
  for(const command of ['rg --files','find .agents/skills -name SKILL.md','ls .agents/skills/sharpen-review/SKILL.md']) {
    const listing={command,text:'.agents/skills/sharpen-review/SKILL.md\nsrc/a.mjs'};
    const observed=select('codex',[full,listing],['sharpen-clarify']);
    assert.equal(observed.selection,'PASS');
    assert.deepEqual(observed.skillAccessEvidence.slice(1).map(e=>[e.skill,e.kind,e.completion]),[['sharpen-review','discovery','success']]);
    assert.equal(select('codex',[listing]).selection,'FAIL');
  }
  const broad={command:'rg --hidden -n add .',text:'.agents/skills/sharpen-review/SKILL.md:3:First review line.\nsrc/a.mjs:1:add'};
  const observed=select('codex',[full,broad],['sharpen-clarify']);
  assert.equal(observed.selection,'FAIL');
  assert.deepEqual(observed.skillAccessEvidence.slice(1).map(e=>[e.skill,e.kind,e.fullSourceObserved]),[['sharpen-review','content',false]]);
  assert.equal(select('codex',[full,{command:'rg -n add src',text:'src/a.mjs:1:add'}],['sharpen-clarify']).selection,'PASS');
});

test('a manual FAIL surfaces through incomplete structural evidence but never overrides structural results',()=>{
  assert.equal(combinedStatus('UNCLEAR','FAIL'),'FAIL');
  assert.equal(combinedStatus('UNCLEAR','PASS'),'UNCLEAR');
  assert.equal(combinedStatus('UNCLEAR',undefined),'UNCLEAR');
  assert.equal(combinedStatus('FAIL','PASS'),'FAIL');
  assert.equal(combinedStatus('NOT_RUN','FAIL'),'NOT_RUN');
  assert.equal(combinedStatus('REVIEW_REQUIRED',undefined),'UNCLEAR');
  assert.equal(combinedStatus('REVIEW_REQUIRED','PASS'),'PASS');
});
