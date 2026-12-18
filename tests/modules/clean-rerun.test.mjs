import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  readRerun,
  rerunCommands,
  rerunScript,
} from '../../apps/daemon/src/modules/workflows/index.mjs';

const proof = {
  source: 'ticket',
  files: [],
  asks: [
    {
      text: 'a',
      status: 'proven',
      evidence: [
        { kind: 'screen', caption: 'x', fileId: 'f' },
        { kind: 'command', command: 'npm test', code: 0, output: '', at: 't' },
      ],
    },
    {
      text: 'b',
      status: 'not_proven',
      evidence: [{ kind: 'command', command: 'never', code: 0, output: '', at: 't' }],
    },
    {
      text: 'c',
      status: 'proven',
      evidence: [
        { kind: 'table', command: 'node try.mjs', columns: [], rows: [] },
        { kind: 'command', command: 'npm test', code: 0, output: '', at: 't' },
      ],
    },
  ],
};

test('the rerun takes each command behind a proven ask once, in order', () => {
  assert.deepEqual(rerunCommands(proof), ['npm test', 'node try.mjs']);
  assert.deepEqual(rerunCommands(undefined), []);
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'convoy-rerun-'));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir });
  git('init', '-q');
  writeFileSync(join(dir, '.gitignore'), 'build/\n');
  writeFileSync(join(dir, 'tracked.txt'), 'old\n');
  git('add', '.');
  git('commit', '-qm', 'start');
  writeFileSync(join(dir, 'tracked.txt'), 'new\n');
  writeFileSync(join(dir, 'added.txt'), 'added\n');
  mkdirSync(join(dir, 'build'));
  writeFileSync(join(dir, 'build', 'leftover.txt'), 'stale\n');
  return dir;
}

test('the clean copy has the change and its new files but no ignored leftovers', () => {
  const dir = repo();
  const commands = [
    'cat tracked.txt added.txt',
    'test ! -e build/leftover.txt && echo clean',
    'echo "it\'s broken"; exit 3',
  ];
  const text = execFileSync('sh', ['-c', rerunScript(commands)], { cwd: dir, encoding: 'utf8' });
  const rerun = readRerun(text, commands, { digest: 'd1', at: 'now' });
  assert.equal(rerun.error, undefined);
  assert.equal(rerun.install, undefined);
  assert.deepEqual(rerun.commands, [
    { command: commands[0], code: 0, output: 'new\nadded' },
    { command: commands[1], code: 0, output: 'clean' },
    { command: commands[2], code: 3, output: "it's broken" },
  ]);
  assert.equal(rerun.digest, 'd1');
  // The copy is removed and the workspace keeps its own worktree list.
  assert.equal(
    execFileSync('git', ['worktree', 'list'], { cwd: dir, encoding: 'utf8' }).trim().split('\n')
      .length,
    1,
  );
  assert.ok(existsSync(join(dir, 'build', 'leftover.txt')));
});

test('a folder that is not a git checkout says why', () => {
  const dir = mkdtempSync(join(tmpdir(), 'convoy-rerun-plain-'));
  const text = execFileSync('sh', ['-c', rerunScript(['true'])], { cwd: dir, encoding: 'utf8' });
  const rerun = readRerun(text, ['true'], { at: 'now' });
  assert.equal(rerun.error, 'not a git checkout with a commit');
  assert.deepEqual(rerun.commands, []);
});

test('a lockfile installs before the commands', () => {
  const dir = repo();
  writeFileSync(join(dir, 'Gemfile.lock'), '');
  const text = execFileSync(
    'sh',
    ['-c', rerunScript(['true']).replace('install="bundle install"', 'install="echo installed"')],
    { cwd: dir, encoding: 'utf8' },
  );
  const rerun = readRerun(text, ['true'], { at: 'now' });
  assert.deepEqual(rerun.install, { command: 'echo installed', code: 0, output: 'installed' });
  assert.equal(rerun.commands[0].code, 0);
});
