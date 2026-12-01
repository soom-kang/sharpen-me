import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { focusedMatrix } from '../scripts/evaluate-focused.mjs';
import { idOf } from '../scripts/eval-v3-contract.mjs';
import { taskPrompt } from '../scripts/eval-v3-observation.mjs';
import * as beta7 from '../evals/focused-beta7.mjs';
import * as next from '../evals/focused-next.mjs';

test('the beta.7 plan keeps its 32 skill-arm slots in the original order',()=>{
  const matrix=focusedMatrix(beta7.plan,beta7.cases);
  assert.equal(matrix.length,32);
  assert(matrix.every(item=>item.version==='after'&&beta7.cases.includes(item.testCase)));
  assert.deepEqual(matrix.slice(0,2).map(idOf),['codex--after--a1-risk-mechanical--r1','claude--after--a1-risk-mechanical--r1']);
});

test('control slots reuse the prompt without skills and expect no Skill access',()=>{
  const matrix=focusedMatrix(next.plan,next.cases);
  assert.equal(matrix.length,next.plan.maxCalls);
  assert.equal(new Set(matrix.map(idOf)).size,matrix.length);
  const control=matrix.filter(item=>item.version==='control');
  assert.equal(control.length,next.plan.control.length*2);
  for(const {testCase} of control) {
    const original=next.cases.find(c=>c.id===testCase.id);
    assert.equal(testCase.prompt,original.prompt);assert.deepEqual(testCase.expected,original.expected);
    assert.equal(testCase.invocation,'implicit');assert.deepEqual(testCase.expectedSkills,[]);
    for(const provider of ['codex','claude'])assert.doesNotMatch(taskPrompt(provider,testCase),/sharpen-|\.agents|\.claude/);
  }
  // The pilot's first four calls cover both arms and both providers.
  assert.deepEqual(matrix.slice(0,next.plan.pilotCalls).map(item=>`${item.provider}/${item.version}`),
    ['codex/after','claude/after','codex/control','claude/control']);
  for(let i=0;i<matrix.length;i+=2)assert.deepEqual(matrix.slice(i,i+2).map(item=>item.provider),['codex','claude']);
});

test('negative selection cases expect no skill and every reused beta.7 case still exists',()=>{
  assert(next.cases.every(Boolean));
  for(const c of next.cases.filter(c=>c.category==='selection'&&c.skill==='none'))assert.deepEqual(c.expectedSkills,[]);
  for(const id of ['d5-ownership-unknown','r2-plan-premise','r5-settled-cleanup'])
    assert.equal(next.cases.find(c=>c.id===id),beta7.cases.find(c=>c.id===id));
});

test('focused CLI inspects budget offline and blocks only new over-budget pilots before setup', async t => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'sharpen-focused-budget-')));
  t.after(() => rm(root, { recursive: true }));
  for (const directory of ['scripts', 'evals']) {
    await cp(new URL(`../${directory}`, import.meta.url), path.join(root, directory), { recursive: true });
  }
  await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), path.join(root, 'node_modules'), 'dir');
  const archives = path.join(root, 'eval-results');
  await mkdir(archives);

  const guard = path.join(root, 'offline.mjs');
  await writeFile(guard, `import childProcess from 'node:child_process';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
const deny = () => {
  writeFileSync('unexpected-external-work', 'attempted');
  throw new Error('External work forbidden in this test');
};
childProcess.spawn = childProcess.execFile = globalThis.fetch = deny;
fs.mkdir = file => { throw new Error('MKDIR_GUARD: ' + path.relative(process.cwd(), file)); };
syncBuiltinESMExports();
// Let eligible modes reach the guarded archive creation on any test host.
Object.defineProperty(process, 'version', { value: 'v24.20.0' });
Object.defineProperty(process, 'platform', { value: 'darwin' });
`);
  const invoke = (mode, planArgs) => spawnSync(process.execPath,
    ['--import', guard, path.join(root, 'scripts/evaluate-focused.mjs'), ...planArgs, mode],
    { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });

  const expectedBeta7Usd = 13.4674804; // Includes the $0.6674804 diagnostic spend.
  await writeFile(path.join(root, 'evals/focused-equal.mjs'), `
import { plan as beta7 } from './focused-beta7.mjs';
export { cases } from './focused-beta7.mjs';
export const plan = { ...beta7, id: 'focused-budget-equal', managementBudgetUsd: ${expectedBeta7Usd} };
`);
  for (const [planArgs, projectedTotalUsd, managementBudgetUsd, pilotEligible, plannedCalls, priorDiagnosticCalls] of [
    [[], expectedBeta7Usd, 15, true, 32, 8],
    [['--plan', 'evals/focused-equal.mjs'], expectedBeta7Usd, expectedBeta7Usd, true, 32, 8],
    [['--plan', 'evals/focused-next.mjs'], 16, 10, false, 40, 0],
  ]) {
    const dryRun = invoke('--dry-run', planArgs);
    assert.equal(dryRun.status, 0, dryRun.stderr);
    const report = JSON.parse(dryRun.stdout);
    assert.equal(report.calls.length, plannedCalls);
    assert.equal(report.plannedCalls, plannedCalls);
    assert.equal(report.priorDiagnosticCalls, priorDiagnosticCalls);
    assert.equal(report.maximumCumulativeCalls, plannedCalls + priorDiagnosticCalls);
    assert.equal(report.paidCalls, 0);
    assert.equal(report.projectedTotalUsd, projectedTotalUsd);
    assert.equal(report.managementBudgetUsd, managementBudgetUsd);
    assert.equal(report.pilotEligible, pilotEligible);
    assert.equal(report.pilotBlockReason, pilotEligible ? null : 'MANAGEMENT_BUDGET');

    const pilot = invoke('--pilot', planArgs);
    assert.equal(pilot.status, 1, pilot.stderr);
    assert.equal(pilot.stdout, '');
    assert.equal(pilot.stderr.trim(), pilotEligible
      ? `MKDIR_GUARD: ${path.join('eval-results', report.plan.id)}`
      : `MANAGEMENT_BUDGET: projected total USD ${projectedTotalUsd} exceeds management budget USD ${managementBudgetUsd}`);
  }
  for (const mode of ['--continue', '--summarize']) {
    const result = invoke(mode, ['--plan', 'evals/focused-next.mjs']);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stderr.trim(), `MKDIR_GUARD: ${path.join('eval-results', next.plan.id, '.running')}`);
  }
  assert.deepEqual(await readdir(archives), []);
  assert(!(await readdir(root)).includes('unexpected-external-work'));
});
