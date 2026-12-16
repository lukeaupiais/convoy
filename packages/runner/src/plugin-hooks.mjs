import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { sandboxCommand } from './plugin-sandbox.mjs';

/**
 * Runs a pinned plugin's command hooks for one event, in the Claude Code
 * hook format (which Codex shares): JSON on stdin; exit 2 blocks with
 * stderr as the reason; exit 0 may print JSON with a decision or extra
 * context. Hook commands come only from the plugin's files on disk.
 */

const PASS_THROUGH = ['PATH', 'HOME', 'LANG', 'TERM', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'];
const MAX_OUTPUT = 256 * 1024;
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest']);

/** A group applies when its matcher (a regex over the tool name) matches, or has none. */
export function matches(matcher, toolName) {
  if (matcher === undefined || matcher === '' || matcher === '*') return true;
  if (typeof matcher !== 'string' || toolName === undefined) return false;
  try { return new RegExp(`^(?:${matcher})$`).test(toolName); } catch { return false; }
}

async function run(command, input, { cwd, env, timeout, signal, sandbox }) {
  let launch = { command: '/bin/sh', args: ['-c', command], env };
  if (sandbox) {
    try { launch = await sandboxCommand({ ...launch, cwd, ...sandbox }); }
    catch (error) { return { code: -1, stdout: '', stderr: error.message }; }
  }
  return new Promise((resolve) => {
    const child = spawn(launch.command, launch.args, { cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], signal, timeout });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { if (stdout.length < MAX_OUTPUT) stdout += chunk; });
    child.stderr.on('data', (chunk) => { if (stderr.length < MAX_OUTPUT) stderr += chunk; });
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: error.message }));
    child.on('close', (code, killed) => resolve({ code: killed ? -1 : code, stdout, stderr: killed ? `Timed out after ${timeout / 1000}s.` : stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });
}

const rank = { allow: 1, ask: 2, deny: 3 };

/** Runs every hook for `event` and folds their answers into one: deny beats ask beats allow. */
export async function runHooks({ path, data, hooks, event, input, cwd, sandboxed = false }, signal) {
  await mkdir(data, { recursive: true });
  const env = {};
  for (const name of PASS_THROUGH) if (process.env[name]) env[name] = process.env[name];
  Object.assign(env, { PLUGIN_ROOT: path, PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: path, CLAUDE_PLUGIN_DATA: data, CLAUDE_PROJECT_DIR: cwd ?? path });
  const result = { decision: undefined, reasons: [], context: [], errors: [], ran: 0 };
  const decide = (decision, reason) => {
    if (!rank[decision]) return;
    if (!result.decision || rank[decision] > rank[result.decision]) result.decision = decision;
    if (reason) result.reasons.push(String(reason).slice(0, 2000));
  };
  for (const file of hooks ?? [])
    for (const group of file.events?.[event] ?? []) {
      if (TOOL_EVENTS.has(event) && !matches(group.matcher, input.tool_name)) continue;
      for (const hook of group.hooks ?? []) {
        if (hook.type !== 'command' || typeof hook.command !== 'string') {
          result.errors.push(`${hook.type ?? 'unknown'} hooks aren't supported yet.`);
          continue;
        }
        const timeout = Math.min(Math.max(Number(hook.timeout) || 60, 1), 120) * 1000;
        const output = await run(hook.command, { ...input, hook_event_name: event, cwd: cwd ?? path }, { cwd: cwd ?? path, env, timeout, signal, sandbox: sandboxed ? { root: path, data } : undefined });
        result.ran += 1;
        if (output.code === 2) {
          decide('deny', output.stderr.trim() || 'Blocked by a plugin hook.');
          continue;
        }
        if (output.code !== 0) {
          result.errors.push(output.stderr.trim().split('\n').at(-1) || `Hook exited ${output.code}.`);
          continue;
        }
        let answer;
        try { answer = output.stdout.trim() ? JSON.parse(output.stdout) : undefined; } catch { answer = undefined; }
        if (!answer || typeof answer !== 'object') {
          // Plain output adds context to the turn for prompt and session events, as in Claude Code.
          if (!TOOL_EVENTS.has(event) && output.stdout.trim()) result.context.push(output.stdout.trim().slice(0, 10000));
          continue;
        }
        const specific = answer.hookSpecificOutput ?? {};
        if (specific.permissionDecision) decide(specific.permissionDecision, specific.permissionDecisionReason);
        if (answer.decision === 'block' || answer.continue === false) decide('deny', answer.reason ?? answer.stopReason);
        if (answer.decision === 'approve') decide('allow', answer.reason);
        if (typeof specific.additionalContext === 'string') result.context.push(specific.additionalContext.slice(0, 10000));
      }
    }
  return result;
}
