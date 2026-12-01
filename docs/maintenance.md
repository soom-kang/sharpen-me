# Maintenance

Run the local checks before changing a skill. Address a concrete failure or need, keep each installation unit self-contained, and preserve unrelated working-tree changes.

For instruction and metadata wording changes with unchanged installation layout, dependencies, runner, and fixtures, use `npm run verify` and `git diff --check`, plus a normal and boundary example walkthrough for each affected skill. Check edited diagrams as described below. Reuse passing checks until another relevant change, failure, or unresolved concern justifies a rerun. These source checks do not establish model behavior. Run the installation and Docker checks when their behavior is affected or the release procedure requires them; a new provider evaluation still requires an agreed scope and budget.

## Local checks

1. Use **Node.js 24.20.0** for development and CI. This is also the installation minimum; keep the pinned development dependencies.
2. For changes requiring the full local sequence, run from the repository checkout. Use the scoped wording checks above when applicable:

   ```bash
   npm ci --ignore-scripts
   npm run verify
   npm run test:install
   npm run eval -- --dry-run
   git diff --check
   ```

3. Inspect failures before proceeding. `verify` checks packaging, license copies, metadata, links, syntax, regression tests, and the declared 48-case matrix. The project installation suite covers whole and individual installs, copy and symlink modes, reinstall, removal, and coexistence. Two representative global checks cover the default Claude path and `CLAUDE_CONFIG_DIR`, matching files and symlinks, and removal from an empty directory that preserves unrelated skills and project copies. This follows the [documented removal workaround](usage.md#4-update-or-remove) for skills 1.5.25; it does not certify global removal from inside a project.

The installation suite uses disposable home/configuration directories without inherited credentials or agent settings. It runs the lockfile's skills 1.5.25 CLI; the version-free `npx skills` user commands can resolve a different version. These checks verify files and paths, not host discovery or model behavior.

Dry run lists the plan without provider calls, downloads, Docker operations, or archive writes. Local checks do not measure model behavior. You can also run the `skill-creator` validator if it is available locally.

## Documentation and diagrams

Keep README and usage guides paired in English and Korean. Design, evaluation, and maintenance are English references. Update the current evaluation page when consolidating results; preserve source conditions and unmet gates.

The four `docs/assets/skill-map*.html` and `global-install*.html` files are editable diagram sources. Each SVG image contains the source's inline SVG, with an XML declaration. Keep both languages, accessible title/description IDs, and the exported SVG in sync. Check text bounds and rendering at 640 px and 375 px widths. Use local font fallbacks so images do not require a font service.

## Docker checks

1. Prepare the image before live evaluation:

   ```bash
   docker pull node:24.20.0-bookworm-slim
   npm run test:docker
   ```

2. Stop if the daemon, image, or isolation checks fail. Do not replace this boundary with an unrestricted host check.

<details>
<summary>What the Docker check verifies and isolates</summary>

The probe verifies the actual Node version, image digest, nonroot execution, permitted fixture reads, denied writes, denied child processes and workers, and unavailable external network access. An unavailable Docker daemon or image is an environment failure, never a pass or permission-free fallback.

Checks mount only the disposable fixture, read-only. They do not mount a home directory, credentials, or the Docker socket. The container uses no network, a read-only root filesystem, no capabilities, no-new-privileges, and explicit CPU, memory, and process limits. Node permissions further restrict reads and deny writes, subprocesses, and workers. Node 24 permissions alone do not isolate networking; Docker supplies that boundary. Check timeout is 30 seconds. Cleanup names only the container created for that check.

The provider CLIs run on the host with their configured sandbox and file tools. This is a different boundary from the container that executes host behavior checks.

</details>

## Live evaluation and resume

The beta.4 fixes for [SHARPEN-QA-003–006 (Korean)](qa-2026-10-12.md#sharpen-qa-003) add regressions for redaction, attempt preservation, the final dispatch stop boundary, and partial Skill access. They do not change the approved cases, provider configuration, or historical archives. Run the existing checks against the intended source and obtain a new budget agreement before a live evaluation; passing local tests does not establish provider behavior.

1. Agree on the budget and frozen inputs before a new comparison. [Configuration](../evals/config.json) selects Codex `gpt-6-sol / medium` and Claude Code `claude-opus-5-5 / low`: 180 seconds per call, three repetitions, at most 576 new calls. Keep the historical 290 attempts separate; the cumulative cap is 866. No automatic retry, fallback, or extra paid grader is available. The [focused comparison](evaluation.md#focused-evaluation) is separate from the full gate.
2. Complete the local and Docker checks. The runner freezes the before/after skill trees, cases, code, configuration, CLI versions, and Docker identity. Do not edit these inputs during the run.
3. Start the agreed evaluation:

   ```bash
   npm run eval
   ```

4. On interruption, inspect the archive before resuming. Authentication, quota, model mismatch, isolation failure, or harness failure stops new dispatch; an in-flight peer may finish. The stop gate is checked after preparation and after the serialized journal write, immediately before invocation. Timeouts and post-invocation collection failures retain their attempt status without retry.
5. To resume, first inspect the remaining plan, then run only with unchanged inputs and environment:

   ```bash
   npm run eval -- --resume eval-results/<v3-directory> --dry-run
   npm run eval -- --resume eval-results/<v3-directory>
   ```

Resume selects **never-called slots**. Attempted or interrupted calls retain their evidence. A known-unstarted reservation cancelled by halt is removed through a durable journal rewrite; a failed journal or cancellation write remains an investigation boundary. An incomplete dispatch journal blocks automatic resume. Repeating a call or changing inputs needs separate agreement and a new evaluation, not a recheck flag. Runner changes also change frozen input hashes; preserve earlier archives and do not resume or summarize them with the modified runner.

<details>
<summary>Frozen baseline, model identity, and archive compatibility</summary>

The current policy is `contractRevision: 4` with `modelPolicy: primary_response_only`. Structured primary assistant model fields establish returned identity; aggregate model usage remains separate. Extra models in usage do not establish fallback. Without a returned identity, record `explicit_cli_argument_only`; prose is not model evidence.

Extract the baseline from `87b2e064ad0d5ba7b38a1f7c194929fda980cf0a` without changing the checkout. Preserve original bytes in `frozen/original/skills/` and normalize names in `frozen/before/skills/`. Original and normalized hashes, the name mapping, and rules version bind to the input hash. Both versions install the new names; see [comparison limits](evaluation.md#current-matrix-and-method).

Changing the current model configuration does not change model settings or outcomes in dated evaluation records. Archives frozen with earlier settings are not resumable under the new configuration.

Each provider runs one call at a time, at most two in flight overall. Version order is balanced, and the runner records dispatch order before spawning.

Older contracts remain unchanged and are rejected before execution or rewriting. The retained v2 helpers are for historical inspection: `scripts/summarize-eval.mjs` is v2-only, and the main CLI neither runs nor resumes v2. Do not convert or combine archives.

</details>

## Bounded beta.7 evaluation

The runner defaults to the beta.7 plan. Pass `--plan evals/focused-next.mjs` before the mode for the [next bounded plan (Korean)](evaluation-plan-next.ko.md); its control slots run the same prompt without installed skills.

The [2026-10-26 plan](../evals/focused-beta7.mjs) is a separate, single-version evaluation: 16 cases, two providers, one observation per case/provider. Its [runner](../scripts/evaluate-focused.mjs) reuses the existing dispatch journal, observation, evidence, and Docker helpers. It does not replace the 576-call comparison or change its archives.

The agreed limit is 32 new CLI task invocations, plus eight excluded diagnostic invocations, for 40 cumulative calls. The US$15 management budget uses recorded token usage and a conservative remaining-call projection. It is not a hard billing cap or a subscription invoice. No automatic retry, fallback, or paid grader is enabled.

```bash
node scripts/evaluate-focused.mjs --dry-run
```

The runner requires finite numbers for `plan.managementBudgetUsd` and `plan.priorDiagnostic.apiEquivalentUsd`. A missing or invalid value produces a field-specific error before archive setup or provider checks.

For a valid plan, the dry run exits successfully without provider calls and reports `projectedTotalUsd`, `managementBudgetUsd`, `pilotEligible`, and `pilotBlockReason`. The initial projection includes prior diagnostic spend. An eligible projection is at or below the management budget. Above the limit, the dry run reports `MANAGEMENT_BUDGET` and a new `--pilot` exits before creating an archive or checking Docker and provider CLIs. If the numeric projection rounds to the budget despite an exact excess, the dry run also reports `budgetExcessUsdExact`, an exact decimal string in USD that can use scientific notation. The packaged beta.7 plan projects US$13.4674804 against US$15, and the next plan projects US$16 against US$10.

The authorized beta.7 sequence was `--pilot` (four calls), inspection, then `--continue` (28 calls). `--pilot` refuses an existing archive. `--continue` requires exactly four completed dispatch records and unchanged frozen inputs. Continuation uses the runtime spend projection and stops on missing usage or a projected budget overrun. The initial estimate applies only to new pilots. Preserve incomplete journals and attempted calls for investigation.

Codex uses a disposable child HOME and CODEX_HOME with a symbolic link to the existing authentication file, outside the fixture and snapshots. Credential contents are not copied. Its native command sandbox remains enabled. Claude Code keeps its restricted tools/settings and a macOS process read restriction for the listed personal instruction, skill, and memory paths. These CLI-version-specific measures were checked without inference before the run. Nesting that external restriction around Codex prevented its native sandbox from starting; `--ignore-user-config` alone did not exclude global AGENTS instructions. These measures separate task context; they are not a claim that every host resource is inaccessible.

Read the sanitized response and source-access evidence for each observation. Save manual grades as `grades.json` in `eval-results/focused-beta7-native-2026-10-26/`, using the fields described below and the packet's exact `blindId` and `evidenceHash`. With the original scripts, cases, CLI versions, and frozen inputs unchanged:

```bash
node scripts/evaluate-focused.mjs --summarize
```

The summary preserves structural failures and uncertainties even when the response is semantically correct. `focusedPassed` requires all 32 observations to pass; `releaseReady` is always false for this bounded run. See the [focused report (Korean)](evaluation-beta7-2026-10-26.ko.md) for results, diagnostic exclusions, and evidence limits. Changes to `scripts/` or `evals/` invalidate in-place continuation and summary checks; retain the frozen copies with the archive.

Each `summary.json` row produced by the current focused runner lists `expectedSkills` and the sanitized `skillAccessEvidence`. Each trace includes `skill`, `via`, `kind` (`content` or `discovery`), `completion` (`success`, `failed`, or `missing`), and `fullSourceObserved`. Missing or invalid metadata is explicit as `null` in those fields, with `<unattributed-skill>` for missing or non-string attribution and `<other-skill>` for names outside the catalog. A successful native `Skill` acknowledgment can have `fullSourceObserved: false`. An empty trace array means the observer recorded no Skill access entries. A `null` trace array means no call was made or the record lacks this evidence, as indicated by `called`.

`fullExpectedSourceObserved` is `true` when valid traces show complete content for every expected Skill. Legacy traces without `kind` remain eligible under the original evidence rules and display `kind: null`. The aggregate is `false` when traces are available but do not show all expected content. It is `null` for unavailable evidence or an empty expectation, including negative and control rows. The `structural`, `semantic`, and `status` fields retain the verdicts, including failures for unexpected access.

## Blind review and summary

1. Read `blind-review.json` before version-labeled records. Opaque IDs hide provider, version, and repetition labels; response content may still reveal them. Review the expected facts, response, changed files, and execution evidence.
2. Write a grade for each observation, bound to its `blindId` and `evidenceHash`. Use `PASS`, `FAIL`, `UNCLEAR`, or `NOT_RUN`; include a rationale and any missing facts, unsupported claims, or scope violations.
3. Summarize the reviewed evidence:

   ```bash
   npm run eval:summarize -- eval-results/<v3-directory> /path/to/blind-grades.json
   ```

4. Inspect both `evaluationPassed` and `releaseReady`. The first covers the selected providers; the second requires both Codex and Claude. A selected-provider pass can produce exit code 0 while a deferred provider keeps release readiness false.

Semantic grades cannot override structural failures. Missing evidence remains `UNCLEAR` or `NOT_RUN`. Keep raw provider streams and private environment details out of public reports.

<details>
<summary>Grade fields and evidence checks</summary>

Each grade has `blindId`, `evidenceHash`, `semantic`, `rationale`, `missingFacts`, `unsupportedClaims`, and `scopeViolations`. The last three are string arrays; a PASS cannot contain unresolved defects.

Command evidence pairs each command with its completion status and result. Redact before applying separate 8 KiB limits to commands and results. Missing or truncated evidence cannot establish a PASS, but does not by itself prove a skill failure.

The summary validates source and observation hashes, identities, required checks, output contracts, scope evidence, and grade binding. See [Evaluation](evaluation.md#review-and-release-criteria) for the full criteria.

</details>

## Release and recovery

The package is private to npm. Use [GitHub Releases](https://github.com/soom-kang/sharpen-me/releases) for published notes. Publication does not change an unmet evaluation gate.

The current release is [v0.9.0-beta.9](https://github.com/soom-kang/sharpen-me/releases/tag/v0.9.0-beta.9), a GitHub Pre-release containing the [skill and evaluator revisions](evaluation.md#beta9-skill-and-evaluator-revisions-2026-10-31). All eight `SKILL.md` files differ from beta.7 and beta.8. The package and lockfile both declare `0.9.0-beta.9`. Use the GitHub tag and the installation record's `ref` to identify the selected Skill source; the release notes identify the verified commit and checks.

For a documentation/version-only release with unchanged skill files, use `node scripts/verify.mjs` and `git diff --check` locally, check that package and lockfile versions agree, and compare all shipping skill files with the preceding release. Existing Verify CI still runs the regression, installation, and Docker checks on the exact release commit. Do not repeat those suites locally or run a new paid model evaluation solely for the version bump. Skill or evaluation-runner changes require the checks relevant to their behavior.

1. Agree on the version, diff, checks, and release notes. Compare the shipping skill bytes with the evaluated snapshot and disclose the [evaluation limits](evaluation.md).
2. Obtain approval for commit, main push, tag, and publication. Verify CI must pass on the exact release commit.
3. Push the agreed annotated tag. Run the existing isolated installation suite against its GitHub tree URL, for example `npm run test:install -- --source https://github.com/soom-kang/sharpen-me/tree/v0.9.0-beta.9`. It verifies disposable project installations and representative global paths without changing the operator's installed skills.
4. Publish only after the tag install passes. For a Pre-release, use `--verify-tag --prerelease --latest=false`.
5. If the tag exists or installation fails, inspect the state and hold publication. Do not overwrite a tag to recover.

Use [Usage](usage.md#4-update-or-remove) for global installation updates and removal.

## Tag installation records

Use the release's GitHub tree URL for installation and updates, as shown in [Usage](usage.md#install-with-npx). The tag selects the skill source; it does not pin the skills CLI version or update itself to a newer release.

For global GitHub installations, skills 1.5.25 writes the supplied tag to each skill's `ref` in `~/.agents/.skill-lock.json`. If `XDG_STATE_HOME` is set, the lock file is at `$XDG_STATE_HOME/skills/.skill-lock.json` instead. Other CLI versions may differ. Run this read-only command to inspect only the eight sharpen-me records:

```bash
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const names = [
  'sharpen-assess', 'sharpen-brief', 'sharpen-challenge', 'sharpen-clarify',
  'sharpen-cold-review', 'sharpen-dedupe', 'sharpen-refine', 'sharpen-review',
];
const lockPath = process.env.XDG_STATE_HOME
  ? join(process.env.XDG_STATE_HOME, 'skills', '.skill-lock.json')
  : join(homedir(), '.agents', '.skill-lock.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
for (const name of names) {
  console.log(`${name}\t${lock.skills?.[name]?.ref ?? '(no recorded ref)'}`);
}
NODE
```

After a beta.9 tag installation, each record should show `v0.9.0-beta.9`. A missing record, absent `ref`, or unreadable lock file leaves the installed version unconfirmed; do not infer it from a successful exit code or the global skill list. The record identifies the requested source, not whether local files were edited afterward. When byte identity matters, compare all three files in each installation unit (`SKILL.md`, `agents/openai.yaml`, and `LICENSE`) with the selected tag.
