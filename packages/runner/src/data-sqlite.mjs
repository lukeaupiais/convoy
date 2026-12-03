/**
 * SQLite for the Data view. node:sqlite is synchronous, so each request runs in a worker
 * thread (data-sqlite-worker.mjs) that is stopped if it runs too long.
 */
import { open, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

const SQLITE_FILES = /\.(sqlite3?|db)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', '.venv', 'target']);

/** A SQLite file inside the repository; nothing outside it can be opened. */
export async function sqliteTarget(base, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path))
    throw new Error('Choose a file in the repository.');
  const full = await realpath(resolve(base, path)).catch(() => {
    throw new Error(`${path} isn’t in the repository any more.`);
  });
  const rel = relative(await realpath(base), full);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Choose a file in the repository.');
  return full;
}

async function isSqlite(file) {
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(16);
    await handle.read(header, 0, 16, 0);
    return header.toString('latin1') === 'SQLite format 3\0';
  } finally {
    await handle.close();
  }
}

/** SQLite files in the repository, recognised by their header, not only their name. */
export async function sqliteFiles(base, dir = '', depth = 0, found = []) {
  if (depth > 4 || found.length >= 20) return found;
  const entries = await readdir(join(base, dir), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name))
      await sqliteFiles(base, path, depth + 1, found);
    else if (entry.isFile() && SQLITE_FILES.test(entry.name) && (await isSqlite(join(base, path))))
      found.push({ source: 'sqlite', path, label: entry.name });
    if (found.length >= 20) break;
  }
  return found;
}

export function sqliteRequest(request, path, timeoutMs) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL('./data-sqlite-worker.mjs', import.meta.url), {
      workerData: { ...request, path },
      stderr: true,
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      fail(new Error('The query took longer than 30 seconds and was stopped.'));
    }, timeoutMs);
    worker.once('message', (message) => {
      clearTimeout(timer);
      void worker.terminate();
      if (message.error)
        fail(Object.assign(new Error(message.error.message), { code: message.error.code }));
      else done(message.result);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
  });
}
