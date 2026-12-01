import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { focusedMatrix } from '../scripts/evaluate-focused.mjs';
import { focusedBudget } from '../scripts/focused-costs.mjs';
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
fs.writeFile = fs.rename = deny;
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
  for (const [name, prior, budget] of [
    ['equal', 0.6674804, expectedBeta7Usd],
    ['over', 0.66748040000001, expectedBeta7Usd],
    ['sub-ulp', 0.6674804000000001, expectedBeta7Usd],
    ['min-positive', Number.MIN_VALUE, 12.8],
    ['precise', 0.66748040000006, 13.46748040000006],
  ]) {
    await writeFile(path.join(root, `evals/focused-${name}.mjs`), `
import { plan as beta7 } from './focused-beta7.mjs';
export { cases } from './focused-beta7.mjs';
export const plan = { ...beta7, id: 'focused-budget-${name}', managementBudgetUsd: ${budget},
  priorDiagnostic: { ...beta7.priorDiagnostic, apiEquivalentUsd: ${prior} } };
`);
  }
  for (const [planArgs, projectedTotalUsd, managementBudgetUsd, pilotEligible, plannedCalls, priorDiagnosticCalls, budgetExcessUsdExact] of [
    [[], expectedBeta7Usd, 15, true, 32, 8],
    [['--plan', 'evals/focused-equal.mjs'], expectedBeta7Usd, expectedBeta7Usd, true, 32, 8],
    [['--plan', 'evals/focused-over.mjs'], 13.46748040000001, expectedBeta7Usd, false, 32, 8],
    [['--plan', 'evals/focused-sub-ulp.mjs'], expectedBeta7Usd, expectedBeta7Usd, false, 32, 8, '1e-16'],
    [['--plan', 'evals/focused-min-positive.mjs'], 12.8, 12.8, false, 32, 8, '5e-324'],
    [['--plan', 'evals/focused-precise.mjs'], 13.46748040000006, 13.46748040000006, true, 32, 8],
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
    assert.equal(report.budgetExcessUsdExact, budgetExcessUsdExact);

    const pilot = invoke('--pilot', planArgs);
    assert.equal(pilot.status, 1, pilot.stderr);
    assert.equal(pilot.stdout, '');
    const detail = budgetExcessUsdExact
      ? `projected total exceeds management budget USD ${managementBudgetUsd} by exactly USD ${budgetExcessUsdExact} (numeric projection rounds to the budget)`
      : `projected total USD ${projectedTotalUsd} exceeds management budget USD ${managementBudgetUsd}`;
    assert.equal(pilot.stderr.trim(), pilotEligible
      ? `MKDIR_GUARD: ${path.join('eval-results', report.plan.id)}`
      : `MANAGEMENT_BUDGET: ${detail}`);
  }
  for (const mode of ['--continue', '--summarize']) {
    const result = invoke(mode, ['--plan', 'evals/focused-next.mjs']);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stderr.trim(), `MKDIR_GUARD: ${path.join('eval-results', next.plan.id, '.running')}`);
  }
  const invalidPlans = [
    ['missing-budget', 'managementBudgetUsd', 'delete plan.managementBudgetUsd'],
    ['missing-prior-parent', 'priorDiagnostic.apiEquivalentUsd', 'delete plan.priorDiagnostic'],
    ['null-prior-parent', 'priorDiagnostic.apiEquivalentUsd', 'plan.priorDiagnostic = null'],
    ['missing-prior', 'priorDiagnostic.apiEquivalentUsd', 'delete plan.priorDiagnostic.apiEquivalentUsd'],
    ['string-budget', 'managementBudgetUsd', 'plan.managementBudgetUsd = "private input marker"'],
    ['null-prior', 'priorDiagnostic.apiEquivalentUsd', 'plan.priorDiagnostic.apiEquivalentUsd = null'],
  ];
  for (const [name, value] of [['nan', 'NaN'], ['infinity', 'Infinity']]) {
    invalidPlans.push(
      [`${name}-budget`, 'managementBudgetUsd', `plan.managementBudgetUsd = ${value}`],
      [`${name}-prior`, 'priorDiagnostic.apiEquivalentUsd', `plan.priorDiagnostic.apiEquivalentUsd = ${value}`],
    );
  }
  for (const [name, field, change] of invalidPlans) {
    const file = `evals/focused-invalid-${name}.mjs`;
    await writeFile(path.join(root, file), `
import { plan as beta7 } from './focused-beta7.mjs';
export { cases } from './focused-beta7.mjs';
export const plan = { ...beta7, id: 'focused-invalid-${name}', priorDiagnostic: { ...beta7.priorDiagnostic } };
${change};
`);
    for (const mode of ['--dry-run', '--pilot', '--continue', '--summarize']) {
      const result = invoke(mode, ['--plan', file]);
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr.trim(), `plan.${field} must be a finite number`);
    }
  }
  assert.deepEqual(await readdir(archives), []);
  assert(!(await readdir(root)).includes('unexpected-external-work'));
});

test('per-pair projection preserves the cap when actual calls cost exactly the lane reserve', () => {
  const matrix = focusedMatrix(beta7.plan, beta7.cases);
  const records = matrix.map(({ provider }) => ({ provider, providerCalled: true,
    usage: { input_tokens: 0, output_tokens: provider === 'codex' ? 40000 : 20000 } }));
  const cap = 13.4674804;
  for (let count = 0; count <= matrix.length; count += 2) {
    for (const [prior, limit, projected, over] of [
      [0.6674804, cap, cap, false],
      [0.66748040000001, cap, 13.46748040000001, true],
      [0.66748040000006, 13.46748040000006, 13.46748040000006, false],
      [0.6674804000000001, cap, cap, true], // Excess smaller than a JSON number's precision at the total.
      [0.6674804, 15, cap, false],
    ]) {
      const plan = { ...beta7.plan, managementBudgetUsd: limit, priorDiagnostic: { apiEquivalentUsd: prior } };
      const { costs, overBudget } = focusedBudget(plan, matrix, records.slice(0, count));
      assert.equal(overBudget, over);
      assert.equal(costs.projectedTotalUsd, projected);
      assert.equal(costs.apiEquivalentUsd, count * 4 / 10);
      assert.deepEqual(costs.missingUsage, []);
    }
  }
});

test('runtime costs retain lane-specific cache prices, long writes and missing usage', () => {
  const matrix = focusedMatrix(beta7.plan, beta7.cases);
  const plan = { ...beta7.plan, managementBudgetUsd: 55.0464804 };
  const records = [
    { provider: 'codex', providerCalled: true, usage: { input_tokens: 100000, cached_input_tokens: 20000,
      cache_write_input_tokens: 30000, output_tokens: 30000 } },
    { provider: 'claude', providerCalled: true, usage: { input_tokens: 10000, cache_read_input_tokens: 500000,
      cache_creation_input_tokens: 50000, cache_creation: { ephemeral_1h_input_tokens: 20000 }, output_tokens: 10000 } },
  ];
  const { costs, overBudget } = focusedBudget(plan, matrix, records);
  assert.equal(costs.apiEquivalentUsd, 1.129);
  assert.equal(costs.remainingProjectionUsd, 53.25);
  assert.equal(costs.projectedTotalUsd, plan.managementBudgetUsd);
  assert.equal(overBudget, false);
  records[0] = { ...records[0], id: 'missing', usage: null };
  assert.deepEqual(focusedBudget(plan, matrix, records).costs.missingUsage, ['missing']);
});
