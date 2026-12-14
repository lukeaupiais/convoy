import { createApp, createConnectorApp } from '../http/app.mjs';
import { createPreviews } from '../http/preview-server.mjs';
import { models, generate, provider, webSearch } from '../adapters/providers/provider.mjs';
import { createAnthropicProvider } from '../adapters/providers/anthropic-messages.mjs';
import { createCodexSubscriptionProvider } from '../adapters/providers/codex-subscription.mjs';
import { createAuth } from '../adapters/auth/auth.mjs';
import { createCredentialBroker } from '../adapters/auth/credential-broker.mjs';
import { createSecretSealer } from '../adapters/auth/secret-sealer.mjs';
import { createDeploymentIdentity } from '../adapters/deployment/deployment.mjs';
import { serverConfiguration } from '../adapters/deployment/server-config.mjs';
import { createOpenAICompatibleProvider } from '../adapters/providers/openai-compatible.mjs';
import { createProviderAdapterRegistry } from '../adapters/providers/registry.mjs';
import { createWorkerDeployment } from '../adapters/runners/worker-deployment.mjs';
import { createRunners } from '../adapters/runners/runners.mjs';
import { createClientMetadataFetcher } from '../adapters/client-metadata.mjs';
import { createWebReader } from '../adapters/web-reader.mjs';
import { createAgentBrowser } from '../adapters/agent-browser.mjs';
import { createRuntime } from './runtime-factory.mjs';
import { daemonPaths } from './paths.mjs';
import { access, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

let server;
let connectorServer;
let auth;
let runtime;
let previews;
const browser = createAgentBrowser();
let lockPath;
let stopping = false;

function startupPhase(phase) {
  console.log(`Convoy daemon startup: ${phase}`);
  process.parentPort?.postMessage({ type: 'startup-phase', phase });
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  try {
    for (const listener of [server, connectorServer]) {
      if (!listener?.listening) continue;
      listener.closeAllConnections();
      await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
    }
    previews?.closeAll();
    await browser.closeAll();
    auth?.close();
    await runtime?.close();
    if (lockPath) await unlink(lockPath);
  } catch (error) {
    console.error('Convoy daemon shutdown failed:', error);
    code = 1;
  }
  process.exit(code);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.parentPort?.on('message', (event) => {
  if (event.data?.type === 'shutdown') void shutdown();
});

async function main() {
  startupPhase('Checking configuration');
  const { root, legacyDirectory, staticDirectory, workerDirectory } = daemonPaths();
  const configuration = serverConfiguration();
  if (staticDirectory) await access(join(staticDirectory, 'index.html'));
  await mkdir(root, { recursive: true, mode: 0o700 });
  const candidateLockPath = join(root, 'daemon.lock');
  startupPhase('Acquiring state lock');
  try {
    const pid = Number(await readFile(candidateLockPath, 'utf8'));
    try {
      process.kill(pid, 0);
      throw new Error('Another Convoy daemon may be running. Refusing concurrent state writers.');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      await unlink(candidateLockPath);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const lock = await open(candidateLockPath, 'wx', 0o600);
  lockPath = candidateLockPath;
  try {
    await lock.writeFile(String(process.pid));
  } finally {
    await lock.close();
  }

  startupPhase('Loading authentication');
  auth = await createAuth(root);
  startupPhase('Loading deployment identity');
  const deployment = await createDeploymentIdentity(root, {
    displayName: process.env.CONVOY_DISPLAY_NAME ?? 'Local Convoy',
    publicOrigin: configuration.publicOrigin,
    capabilities: ['organizations', 'provider-connections', 'remote-execution'],
    authenticationMethods: configuration.access.requireAuthentication
      ? ['device-session', ...(configuration.access.allowBootstrap ? ['bootstrap'] : [])]
      : ['local-bootstrap'],
  });
  const providerAdapters = createProviderAdapterRegistry({
    anthropic: ({ connection }) =>
      createAnthropicProvider({
        id: connection.providerId,
        name: connection.id,
        endpoint: connection.endpoint?.origin ?? connection.endpoint,
      }),
    'openai-codex-subscription': () => createCodexSubscriptionProvider(),
    'openai-compatible': ({ connection }) =>
      createOpenAICompatibleProvider({
        id: connection.providerId,
        name: connection.id,
        endpoint: connection.endpoint?.origin ?? connection.endpoint,
      }),
  });
  // App previews are served from their own ports on the host people reach Convoy by.
  const previewHost = new URL(configuration.publicOrigin).hostname.replace(/^\[|\]$/gu, '');
  previews = createPreviews({ listenHost: configuration.listenHost, hostname: previewHost });
  runtime = await createRuntime({
    directory: join(root, 'runtime'),
    legacyDirectory,
    persistenceBackend: process.env.CONVOY_DATABASE_URL ? 'postgres' : 'sqlite',
    databaseUrl: process.env.CONVOY_DATABASE_URL,
    importLegacy: process.env.CONVOY_IMPORT_LEGACY_STATE === '1',
    onPersistenceFailure: () => {
      console.error('Convoy persistence connection lost; stopping active work.');
      void shutdown(1);
    },
    models,
    generate,
    webSearch,
    provider,
    auth,
    previews,
    web: createWebReader(),
    browser,
    runners: createRunners({ deployment: createWorkerDeployment({ directory: workerDirectory }) }),
    deployment,
    connectorOrigin: configuration.connector?.origin,
    fetchClientMetadata: createClientMetadataFetcher(),
    // Convoy's shared sign-in relay (apps/signin-relay): one-click sign-in to services like Google.
    signInRelay: process.env.CONVOY_SIGNIN_RELAY,
    providerAdapters,
    credentialBrokerFactory: ({ authorize, resolveSubscription }) =>
      createCredentialBroker(join(root, 'credentials'), { authorize, resolveSubscription }),
    secretSealer: await createSecretSealer(join(root, 'credentials')),
    onStartupPhase: startupPhase,
  });
  startupPhase('Starting HTTP server');
  server = createApp({
    runtime,
    auth,
    identitySessions: runtime.identitySessions,
    runnerEnrollment: runtime.runnerEnrollment,
    deployment,
    access: configuration.access,
    staticDirectory,
    previewFrames: previewHost,
    connector:
      configuration.connector && !configuration.connector.port
        ? { origin: configuration.connector.origin, auth: runtime.connectorAuth }
        : undefined,
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(configuration.port, configuration.listenHost, () => {
      server.off('error', reject);
      resolve();
    });
  });
  if (configuration.connector?.port) {
    connectorServer = createConnectorApp({
      runtime,
      identitySessions: runtime.identitySessions,
      connector: { origin: configuration.connector.origin, auth: runtime.connectorAuth },
    });
    await new Promise((resolve, reject) => {
      connectorServer.once('error', reject);
      connectorServer.listen(configuration.connector.port, '127.0.0.1', () => {
        connectorServer.off('error', reject);
        resolve();
      });
    });
    console.log(
      `Convoy AI app connector: ${configuration.connector.origin}/mcp (listening on 127.0.0.1:${configuration.connector.port})`,
    );
  }
  console.log(`Convoy durable daemon: ${configuration.publicOrigin}`);
  process.parentPort?.postMessage({ type: 'ready', url: configuration.publicOrigin });
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Daemon startup failed.';
  process.parentPort?.postMessage({ type: 'startup-error', message });
  console.error(`Convoy daemon startup failed: ${message}`);
  await shutdown(1);
}
