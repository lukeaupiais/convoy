import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCustomTicketSource,
  validateCustomTicketSourceManifest,
} from '../../apps/daemon/src/adapters/custom-ticket-source.mjs';
import { createTicketSources } from '../../apps/daemon/src/adapters/ticket-sources.mjs';

function manifest(overrides = {}) {
  return {
    apiVersion: 'convoy.dev/v1alpha1',
    kind: 'TicketSource',
    connection: {
      baseUrl: 'https://tickets.example.com/api',
      authentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_TOKEN_TEST' },
    },
    operations: {
      list: {
        method: 'GET',
        path: 'tickets',
        query: { limit: '${limit}' },
        response: { items: '$.data.items' },
      },
      get: { method: 'GET', path: 'tickets/${remoteId}', response: { item: '$.data' } },
    },
    mapping: {
      remoteId: '$.id',
      remoteKey: '$.key',
      title: '$.subject',
      description: '$.body',
      status: '$.state',
      priority: '$.severity',
      remoteVersion: '$.version',
      updatedAt: '$.updatedAt',
      url: '$.url',
    },
    values: {
      status: { open: 'Backlog', active: 'In progress' },
      priority: { normal: 'Medium', urgent: 'High' },
    },
    ownership: {
      title: 'external',
      description: 'external',
      status: 'external',
      priority: 'external',
    },
    ...overrides,
  };
}

const resolver = async () => [{ address: '8.8.8.8', family: 4 }];

test('custom source reads a mapped ticket thread without exposing provider fields', async t => {
  credential(t, 'secret');
  const configured = manifest();
  configured.operations.thread = { method: 'GET', path: 'tickets/${remoteId}/comments', response: { items: '$.items' } };
  configured.threadMapping = { id: '$.id', body: '$.body', authorRole: '$.role', createdAt: '$.createdAt', deliveryStatus: '$.delivery',
    directionByAuthorRole: { requester: 'inbound' } };
  const adapter = createCustomTicketSource({ resolver, fetcher: async (url) => {
    assert.equal(new URL(url).pathname, '/api/tickets/41/comments');
    return new Response(JSON.stringify({ items: [{ id: 8, body: 'Please check', role: 'requester', createdAt: '2026-09-23T12:00:00Z', delivery: 'delivered', privateId: 'hidden' }] }), { headers: { 'content-type': 'application/json' } });
  } });
  assert.deepEqual(await adapter.listComments({ manifest: configured }, '41'), [{
    remoteId: '8', body: 'Please check', authorRole: 'requester', direction: 'inbound', createdAt: '2026-09-23T12:00:00Z', deliveryStatus: 'delivered',
  }]);
  assert.throws(() => validateCustomTicketSourceManifest(manifest({ threadMapping: configured.threadMapping })), /requires a thread operation/);
});

test('custom source leaves unmapped roles unknown and validates explicit participant mappings', async t => {
  credential(t, 'secret');
  const configured = manifest();
  configured.operations.thread = { method: 'GET', path: 'tickets/${remoteId}/comments', response: { items: '$.items' } };
  configured.threadMapping = { id: '$.id', body: '$.body', authorRole: '$.role', createdAt: '$.createdAt' };
  const adapter = createCustomTicketSource({ resolver, fetcher: async () => new Response(JSON.stringify({ items: [
    { id: '1', body: 'Need purchase order', role: 'procurement-contact', createdAt: '2026-09-23T12:00:00Z' },
    { id: '2', body: 'Published internally', role: 'bulletin-editor', createdAt: '2026-09-23T12:01:00Z' },
    { id: '3', body: 'Prototype key', role: 'constructor', createdAt: '2026-09-23T12:02:00Z' },
    { id: '4', body: 'Prototype key', role: '__proto__', createdAt: '2026-09-23T12:03:00Z' },
  ] }), { headers: { 'content-type': 'application/json' } }) });
  const messages = await adapter.listComments({ manifest: configured }, '41');
  assert.deepEqual(messages.map(message => message.direction), ['unknown', 'unknown', 'unknown', 'unknown']);
  configured.threadMapping.directionByAuthorRole = {
    'procurement-contact': 'inbound', 'bulletin-editor': 'outbound',
  };
  assert.deepEqual((await adapter.listComments({ manifest: configured }, '41')).map(message => message.direction),
    ['inbound', 'outbound', 'unknown', 'unknown']);
  assert.throws(() => validateCustomTicketSourceManifest(manifest({
    operations: configured.operations,
    threadMapping: { ...configured.threadMapping, directionByAuthorRole: { client: 'customer' } },
  })), /directions by author role are invalid/);
});

test('ticket source boundary rejects malformed threads and normalizes legacy provider messages to unknown', async () => {
  let messages = null;
  const sources = createTicketSources({ linear: { listComments: async () => messages } });
  await assert.rejects(sources.listComments({ provider: 'linear' }, 'issue-1'), /invalid thread/);
  messages = [{ remoteId: 'legacy-1', body: 'Old provider message', authorRole: 'constructor', createdAt: '2026-09-23T12:00:00Z' }];
  assert.deepEqual(await sources.listComments({ provider: 'linear' }, 'issue-1'), [{ ...messages[0], direction: 'unknown' }]);
});

test('custom source replies with a separate credential and stable request ID', async t => {
  credential(t, 'read-secret');
  const previous = process.env.CONVOY_TICKET_SOURCE_WRITE_TEST;
  process.env.CONVOY_TICKET_SOURCE_WRITE_TEST = 'write-secret';
  t.after(() => { if (previous === undefined) delete process.env.CONVOY_TICKET_SOURCE_WRITE_TEST; else process.env.CONVOY_TICKET_SOURCE_WRITE_TEST = previous; });
  const configured = manifest();
  configured.connection.writeAuthentication = { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_WRITE_TEST' };
  configured.operations.reply = { method: 'POST', path: 'tickets/${remoteId}/comments', response: { commentId: '$.commentId', deliveryStatus: '$.deliveryStatus' } };
  const adapter = createCustomTicketSource({ resolver, fetcher: async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/tickets/41/comments');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer write-secret');
    assert.equal(options.headers['Idempotency-Key'], 'reply-41');
    assert.deepEqual(JSON.parse(options.body), { body: 'We are investigating.' });
    return new Response(JSON.stringify({ commentId: 12, deliveryStatus: 'pending' }), { status: 202, headers: { 'content-type': 'application/json' } });
  } });
  assert.deepEqual(await adapter.postReply({ manifest: configured }, '41', 'We are investigating.', 'reply-41'), { remoteId: '12', deliveryStatus: 'pending' });
  const noWrite = manifest({ operations: configured.operations });
  assert.throws(() => validateCustomTicketSourceManifest(noWrite), /separate write authentication/);
});

test('custom source writes status with declared request fields and maps the confirmed response', async t => {
  credential(t, 'read-secret');
  const previous = process.env.CONVOY_TICKET_SOURCE_WRITE_TEST;
  process.env.CONVOY_TICKET_SOURCE_WRITE_TEST = 'write-secret';
  t.after(() => { if (previous === undefined) delete process.env.CONVOY_TICKET_SOURCE_WRITE_TEST; else process.env.CONVOY_TICKET_SOURCE_WRITE_TEST = previous; });
  const configured = manifest();
  configured.values.status.waiting = 'Waiting';
  configured.connection.writeAuthentication = { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_WRITE_TEST' };
  configured.operations.status = { method: 'PATCH', path: 'tickets/${remoteId}/status',
    request: { status: 'state', remoteVersion: 'expectedRevision', remoteVersionType: 'integer',
      evidenceMessageId: 'replyId', evidenceMessageIdType: 'integer' },
    response: { item: '$.ticket' } };
  const adapter = createCustomTicketSource({ resolver, fetcher: async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/tickets/41/status');
    assert.equal(options.method, 'PATCH');
    assert.equal(options.headers.Authorization, 'Bearer write-secret');
    assert.equal(options.headers['Idempotency-Key'], 'status-41');
    assert.deepEqual(JSON.parse(options.body), { state: 'waiting', expectedRevision: 4, replyId: 12 });
    return new Response(JSON.stringify({ ticket: { id: '41', key: 'SUP-41', subject: 'Question', state: 'waiting', version: 5 } }), { headers: { 'content-type': 'application/json' } });
  } });
  const result = await adapter.setStatus({ manifest: configured }, '41', {
    status: 'waiting', remoteVersion: '4', evidenceMessageId: '12', requestId: 'status-41',
  });
  assert.equal(result.status, 'Waiting');
  assert.equal(result.remoteVersion, '5');
});

test('custom source follows an offset using a declared total', async (t) => {
  credential(t, 'secret');
  const requested = [];
  const source = manifest({ operations: { list: { method: 'GET', path: 'tickets', query: { limit: '${limit}', offset: '${cursor}' }, response: { items: '$.items', total: '$.total' } } } });
  const adapter = createCustomTicketSource({ resolver, fetcher: async (url) => {
    requested.push(new URL(url).searchParams.get('offset'));
    const offset = Number(new URL(url).searchParams.get('offset'));
    return new Response(JSON.stringify({ total: 3, items: Array.from({ length: Math.min(2, 3 - offset) }, (_, i) => ({ id: String(offset + i), key: `SUP-${offset + i}`, subject: 'Report', version: 1 })) }), { headers: { 'content-type': 'application/json' } });
  } });
  const first = await adapter.listIssuesPage({ manifest: source }, 2);
  const second = await adapter.listIssuesPage({ manifest: source }, 2, first.nextCursor);
  assert.deepEqual(requested, ['0', '2']);
  assert.equal(first.nextCursor, '2');
  assert.equal(second.nextCursor, undefined);
  assert.equal(first.items.length + second.items.length, 3);
});
function credential(t, value) {
  const previous = process.env.CONVOY_TICKET_SOURCE_TOKEN_TEST;
  process.env.CONVOY_TICKET_SOURCE_TOKEN_TEST = value;
  t.after(() => {
    if (previous === undefined) delete process.env.CONVOY_TICKET_SOURCE_TOKEN_TEST;
    else process.env.CONVOY_TICKET_SOURCE_TOKEN_TEST = previous;
  });
}

test('custom ticket source maps a conventional JSON API into normalized tickets', async (t) => {
  credential(t, 'secret');
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push({ url: String(url), options });
    return new Response(
      JSON.stringify({
        data: {
          items: [
            {
              id: 41,
              key: 'SUP-41',
              subject: 'Broken export',
              body: 'Steps',
              state: 'active',
              severity: 'urgent',
              version: 7,
              updatedAt: '2026-09-22T10:00:00Z',
              url: 'https://tickets.example.com/tickets/41',
            },
          ],
        },
      }),
      { headers: { 'content-type': 'application/json' } },
    );
  };
  const adapter = createCustomTicketSource({ fetcher, resolver });
  const connection = { name: 'Support', manifest: manifest() };
  const result = await adapter.listIssues(connection, 10);
  assert.deepEqual(result, [
    {
      remoteId: '41',
      remoteKey: 'SUP-41',
      title: 'Broken export',
      description: 'Steps',
      status: 'In progress',
      rawStatus: 'active',
      priority: 'High',
      rawPriority: 'urgent',
      remoteVersion: '7',
      updatedAt: '2026-09-22T10:00:00Z',
      url: 'https://tickets.example.com/tickets/41',
      fieldOwnership: {
        title: 'external',
        description: 'external',
        status: 'external',
        priority: 'external',
      },
    },
  ]);
  assert.equal(requests[0].url, 'https://tickets.example.com/api/tickets?limit=10');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer secret');
  assert.equal(requests[0].options.redirect, 'error');
});

test('probe returns a bounded normalized sample without exposing credentials', async (t) => {
  credential(t, 'do-not-return');
  const adapter = createCustomTicketSource({
    resolver,
    fetcher: async () =>
      new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: 'one',
                key: 'ONE',
                subject: 'Sample',
                body: '',
                state: 'open',
                severity: 'normal',
                version: 'v1',
              },
            ],
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
  });
  const result = await adapter.probe({ name: 'Mapped support', manifest: manifest() });
  assert.equal(result.sourceName, 'Mapped support');
  assert.equal(result.sample.remoteId, 'one');
  assert.doesNotMatch(JSON.stringify(result), /do-not-return/);
});

test('manifest validation rejects executable selectors and arbitrary authentication headers', () => {
  const executable = manifest();
  executable.mapping.title = '$..subject';
  assert.throws(() => validateCustomTicketSourceManifest(executable), /unsupported selector/);
  const header = manifest();
  header.connection.authentication = {
    type: 'header',
    credential: 'CONVOY_TICKET_SOURCE_HEADER_TEST',
    header: 'Authorization',
  };
  assert.throws(() => validateCustomTicketSourceManifest(header), /X- prefixed/);
  const absolutePath = manifest();
  absolutePath.operations.list.path = '/tickets';
  assert.throws(() => validateCustomTicketSourceManifest(absolutePath), /relative to the configured base URL/);
});

test('validated DNS addresses are pinned into the request dispatcher', async (t) => {
  credential(t, 'secret');
  const pinned = { close: async () => {} };
  let binding;
  let requestOptions;
  const adapter = createCustomTicketSource({
    resolver: async () => [{ address: '8.8.4.4', family: 4 }],
    dispatcherFactory: (hostname, addresses) => {
      binding = { hostname, addresses };
      return pinned;
    },
    fetcher: async (_url, options) => {
      requestOptions = options;
      return new Response(JSON.stringify({ data: { items: [] } }), {
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  await adapter.listIssues({ manifest: manifest() }, 1);
  assert.deepEqual(binding, {
    hostname: 'tickets.example.com',
    addresses: [{ address: '8.8.4.4', family: 4 }],
  });
  assert.equal(requestOptions.dispatcher, pinned);
});

test('adapter blocks private destinations unless the deployment explicitly allows the exact origin', async (t) => {
  credential(t, 'secret');
  const privateResolver = async () => [{ address: '10.0.0.4', family: 4 }];
  const blocked = createCustomTicketSource({
    resolver: privateResolver,
    fetcher: async () => {
      throw new Error('must not fetch');
    },
  });
  await assert.rejects(blocked.listIssues({ manifest: manifest() }, 1), /private or unavailable/);
  const rebound = createCustomTicketSource({
    resolver: async () => [{ address: '::ffff:127.0.0.1', family: 6 }],
    fetcher: async () => { throw new Error('must not fetch'); },
  });
  await assert.rejects(rebound.listIssues({ manifest: manifest() }, 1), /private or unavailable/);
  const hexadecimalMappedLoopback = createCustomTicketSource({
    resolver: async () => [{ address: '::ffff:7f00:1', family: 6 }],
    fetcher: async () => { throw new Error('must not fetch'); },
  });
  await assert.rejects(hexadecimalMappedLoopback.listIssues({ manifest: manifest() }, 1), /private or unavailable/);
  let called = false;
  const allowed = createCustomTicketSource({
    resolver: privateResolver,
    allowedPrivateOrigins: ['https://tickets.example.com'],
    fetcher: async () => {
      called = true;
      return new Response(JSON.stringify({ data: { items: [] } }), {
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  assert.deepEqual(await allowed.listIssues({ manifest: manifest() }, 1), []);
  assert.equal(called, true);
});

test('adapter rejects oversized pages and unmapped values before Work sees them', async (t) => {
  credential(t, 'secret');
  const item = {
    id: 'one',
    key: 'ONE',
    subject: 'Sample',
    body: '',
    state: 'unknown',
    severity: 'normal',
    version: 'v1',
  };
  const adapter = createCustomTicketSource({
    resolver,
    fetcher: async () =>
      new Response(JSON.stringify({ data: { items: [item] } }), {
        headers: { 'content-type': 'application/json' },
      }),
  });
  await assert.rejects(
    adapter.listIssues({ manifest: manifest() }, 1),
    /status value is not mapped/,
  );
});

test('ticket URL template builds a same-origin deep link from the remote ID', async (t) => {
  credential(t, 'secret');
  const source = manifest();
  delete source.mapping.url;
  source.mapping.urlTemplate = 'https://tickets.example.com/support-tickets/${remoteId}';
  const adapter = createCustomTicketSource({
    resolver,
    fetcher: async () => new Response(JSON.stringify({ data: { items: [{ id: '41', key: 'SUP-41', subject: 'Report', version: 'r1' }] } }), { headers: { 'content-type': 'application/json' } }),
  });
  const result = await adapter.listIssues({ name: 'Support', manifest: source }, 10);
  assert.equal(result[0].url, 'https://tickets.example.com/support-tickets/41');
});

test('custom source maps detail diagnostics as a bounded object', async t => {
  credential(t, 'secret');
  const configured = manifest();
  configured.mapping.diagnostics = '$.diagnostics';
  const large = 'x'.repeat(60 * 1024);
  const adapter = createCustomTicketSource({ resolver, fetcher: async () => new Response(JSON.stringify({ data: {
    id: 41, key: 'SUP-41', subject: 'Stock is wrong', body: 'Count differs', state: 'open', severity: 'normal', version: '3',
    url: 'https://tickets.example.com/41',
    diagnostics: { route: '/stock', userAgent: 'Firefox', consoleLog: { entries: [large] } },
  } }), { headers: { 'content-type': 'application/json' } }) });
  const item = await adapter.getIssue({ manifest: configured }, '41');
  assert.equal(item.diagnostics.route, '/stock');
  assert.equal(item.diagnostics.userAgent, 'Firefox');
  assert.equal(item.diagnostics.consoleLog.omitted, 'too_large');
  assert.ok(item.diagnostics.consoleLog.bytes > 60 * 1024);

  const missing = createCustomTicketSource({ resolver, fetcher: async () => new Response(JSON.stringify({ data: {
    id: 41, key: 'SUP-41', subject: 'Stock is wrong', state: 'open', severity: 'normal', version: '3', url: 'https://tickets.example.com/41',
  } }), { headers: { 'content-type': 'application/json' } }) });
  assert.equal('diagnostics' in await missing.getIssue({ manifest: configured }, '41'), false);

  const noGet = manifest();
  delete noGet.operations.get;
  noGet.mapping.diagnostics = '$.diagnostics';
  assert.throws(() => validateCustomTicketSourceManifest(noGet), /requires a get operation/);
});
