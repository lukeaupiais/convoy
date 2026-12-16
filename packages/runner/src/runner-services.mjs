/**
 * Runner services: long-running tools the runner's owner runs beside the runner, such as a
 * system viewer that reads the runner's workspaces. The owner declares them in the runner's
 * own environment, so nothing a workspace or an agent runs can add one:
 *
 *   CONVOY_RUNNER_SERVICES='{"system-view": 8765}'
 *
 * Code reaches a declared service through the runner, as it reaches an app preview, but a
 * service is not started from the workspace, so a contained workspace can use it too.
 */
import { loopbackFetch } from './code-preview.mjs';

const NAME = /^[a-z][a-z0-9-]{0,39}$/u;

/** The declared services as {name: port}; malformed entries are left out. */
export function declaredServices(env = process.env) {
  let parsed;
  try {
    parsed = JSON.parse(env.CONVOY_RUNNER_SERVICES || '{}');
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed).filter(
      ([name, port]) => NAME.test(name) && Number.isInteger(port) && port > 0 && port < 65536,
    ),
  );
}

/** Forwards one request to the declared service named `request.service`. */
export async function serviceFetch(request, signal, env = process.env) {
  const name = request.service;
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error('Invalid service name.');
  const port = declaredServices(env)[name];
  if (!port) throw new Error(`This runner has no ${name} service.`);
  return loopbackFetch({ ...request, port }, signal);
}
