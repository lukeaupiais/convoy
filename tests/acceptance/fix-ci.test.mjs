import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { createRunners } from '../../apps/daemon/src/adapters/runners/runners.mjs';
import { digest, executeRunner } from '../../packages/runner/src/index.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const reply = (content) => ({ role: 'assistant', content, stopReason: 'stop', timestamp: Date.now() });
const call = (id, name, args) => reply([{ type: 'toolCall', id, name, arguments: args }]);

async function until(read, label) {
  for (let attempt = 0; attempt < 600; attempt++) {
    const result = await read();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`${label} did not happen.`);
}

test('acceptance: Fix CI and merge fixes a failed check on the PR branch, pushes, then merges', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'convoy-fix-ci-'));
  const origin = join(base, 'origin.git');
  const repository = join(base, 'repo');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, repository], { stdio: 'pipe' });
  git(repository, 'config', 'user.name', 'Fix Person');
  git(repository, 'config', 'user.email', 'fix@example.com');
  await writeFile(join(repository, 'value.mjs'), "export const value = 'before';\n");
  git(repository, 'add', '.');
  git(repository, 'commit', '-qm', 'Start');
  git(repository, 'push', '-q', 'origin', 'main');
  git(repository, 'checkout', '-qb', 'sam/cvy-1-change');
  await writeFile(join(repository, 'value.mjs'), "export const value = 'broken';\n");
  git(repository, 'commit', '-qam', 'Break it');
  git(repository, 'push', '-q', 'origin', 'sam/cvy-1-change');
  git(repository, 'checkout', '-q', 'main');
  const broken = git(origin, 'rev-parse', 'sam/cvy-1-change');

  if (!(await executeRunner({ action: 'probe', repository })).shell)
    return t.skip('bubblewrap sandbox is unavailable in this environment.');

  const merges = [];
  let merged = false;
  const pull = () => {
    const headSha = git(origin, 'rev-parse', 'sam/cvy-1-change');
    return {
      repository: 'acme/app', number: 5, url: 'https://github.com/acme/app/pull/5', title: 'Change the value',
      description: '', author: { login: 'sam' }, branch: 'sam/cvy-1-change', base: 'main',
      state: merged ? 'merged' : 'open', draft: false, headSha, requestedReviewers: [], updatedAt: headSha,
      reviews: [],
      checks: [{ id: 77, name: 'test', state: headSha === broken ? 'failed' : 'passed' }],
    };
  };
  const github = {
    async viewer() { return 'luke'; },
    async listPullRequests() { return [pull()]; },
    async getPullRequest() { return pull(); },
    async checkLog(_c, _r, id) { return `check ${id}: expected 'after', got 'broken'`; },
    async mergePullRequest(_c, _r, number, sha) { merges.push([number, sha]); merged = true; return { sha: 'm' }; },
  };
  let round = 0;
  const runners = createRunners();
  const runtime = await createRuntime({
    directory: await mkdtemp(join(tmpdir(), 'convoy-fix-ci-state-')),
    runners,
    github,
    models: [{ id: 'fixture-model' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    generate: async function* () {
      round++;
      if (round === 1) yield { type: 'result', message: call('read', 'read_file', { path: 'value.mjs' }) };
      else if (round === 2)
        yield { type: 'result', message: call('patch', 'apply_patch', { path: 'value.mjs', expectedHash: digest("export const value = 'broken';\n"), edits: [{ oldText: "'broken'", newText: "'after'" }] }) };
      else yield { type: 'result', message: reply([{ type: 'text', text: 'Fixed.' }]) };
    },
  });
  t.after(async () => { await runtime.close(); await runners.close(); });
  const command = (action, input = {}) => runtime.command({ action, client: 'fix-ci-acceptance', ...input });
  const runner = await command('registerRunner', { name: 'Local fixture', kind: 'local', repository });
  const project = (await runtime.snapshot()).projects.find((value) => value.id === 'agent-platform');
  await command('setPlacement', { projectId: project.id, revision: project.revision, placement: { mode: 'pinned', runnerId: runner.id } });
  await command('createTicket', { requestId: 'fix-ci-ticket', projectId: project.id, title: 'Change the value' });
  process.env.CONVOY_GITHUB_TOKEN_FIXCI = 'fixture';
  const connection = await command('saveGithubConnection', { organizationId: 'personal', name: 'Acme', repositories: ['acme/app'], credentialEnv: 'CONVOY_GITHUB_TOKEN_FIXCI' });
  await command('syncGithubConnection', { id: connection.id });
  const [link] = (await runtime.snapshot()).pullRequests;
  assert.equal(link.ticketId, 1);
  await assert.rejects(command('setAutoMerge', { id: link.id, on: true, model: 'missing' }), /Unknown provider model/);
  await command('setAutoMerge', { id: link.id, on: true, model: 'fixture-model' });

  const watch = async () => (await runtime.snapshot()).pullRequests[0].autoMerge;
  const done = await until(async () => {
    const value = await watch();
    return ['merged', 'stopped'].includes(value.status) ? value : null;
  }, 'Merge');
  assert.equal(done.status, 'merged', done.message);
  assert.equal(done.principal, undefined);
  assert.equal(done.attempts.length, 1);
  assert.deepEqual(done.attempts[0].checks, ['test']);
  assert.equal(done.attempts[0].sha, broken);
  assert.equal(git(origin, 'show', 'sam/cvy-1-change:value.mjs'), "export const value = 'after';");
  assert.equal(git(origin, 'log', '-1', '--format=%s|%an', 'sam/cvy-1-change'), 'Fix failing checks: test|Fix Person');
  assert.deepEqual(merges, [[5, git(origin, 'rev-parse', 'sam/cvy-1-change')]]);
  const fix = (await runtime.snapshot(done.attempts[0].sessionId)).sessions[0];
  assert.equal(fix.title, 'Fix checks on #5');
  assert.match(fix.events.find((event) => event.type === 'user').text, /expected 'after', got 'broken'/);
});
