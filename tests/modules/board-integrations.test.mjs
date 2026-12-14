import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../../apps/daemon/src/modules/work/catalog.mjs';

function fixture(externalTickets) {
  const state = {
    projects: [{ id: 'alpha', organizationId: 'org', name: 'Alpha', description: '', revision: 1 }],
    tickets: [], sessions: {},
  };
  let saved = 0;
  const execution = {
    legacyTicketSeeds: () => [], reservedTicketIds: () => [], migratedStatus: () => undefined,
    assertEditable: () => {}, isBusy: () => false, syncTicket: () => {}, projection: () => ({}),
  };
  const catalog = createCatalog({ state, externalTickets, execution, save: async () => { saved++; } });
  return { state, catalog, get saved() { return saved; } };
}

async function setup(catalog) {
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'linear', name: 'Product', teamId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', credentialEnv: 'CONVOY_LINEAR_TOKEN_TEST' });
  const board = await catalog.command({ action: 'saveBoard', name: 'Mixed', projectIds: ['alpha'], columns: [{ id: 'todo', name: 'Todo' }], destinationConnectionIds: [source.id], creationPolicy: { mode: 'convoy' } });
  return { source, board };
}

test('a mixed board creates a local ticket without calling Linear', async () => {
  let calls = 0;
  const { catalog } = fixture({ createIssue: async () => { calls++; } });
  const { board } = await setup(catalog);
  const ticket = await catalog.command({ action: 'createTicket', requestId: 'local-1', boardId: board.id, projectId: 'alpha', title: 'Local' });
  assert.equal(ticket.origin, 'convoy');
  assert.equal(ticket.externalLinks, undefined);
  assert.equal(calls, 0);
});

test('an external reply has durable identity and uncertain outcomes require reconciliation', async () => {
  let sends = 0;
  let releaseConcurrentSend;
  let signalConcurrentStart;
  const concurrentStarted = new Promise(resolve => { signalConcurrentStart = resolve; });
  const concurrentRelease = new Promise(resolve => { releaseConcurrentSend = resolve; });
  const comments = [{ remoteId: 'reply-2', body: 'A second reply', authorRole: 'dev', direction: 'outbound', createdAt: '2026-09-23T12:00:00Z' }];
  const { catalog, state } = fixture({
    listIssues: async () => [{ remoteId: 'case-9', remoteKey: 'CASE-9', title: 'Question', description: 'Need help', remoteVersion: 'v1' }],
    postReply: async (_source, _remoteId, body, requestId) => {
      sends++;
      if (requestId === 'uncertain') throw new Error('transport lost');
      if (requestId === 'concurrent-first') {
        signalConcurrentStart();
        await concurrentRelease;
        comments.push({ remoteId: 'reply-concurrent', body, authorRole: 'dev', direction: 'outbound', createdAt: '2026-09-23T12:02:00Z' });
        return { remoteId: 'reply-concurrent', deliveryStatus: 'pending' };
      }
      assert.equal(body, 'We are checking.');
      comments.push({ remoteId: 'reply-1', body, authorRole: 'dev', direction: 'outbound', createdAt: '2026-09-23T12:01:00Z', deliveryStatus: 'delivered' });
      return { remoteId: 'reply-1', deliveryStatus: 'pending' };
    },
    listComments: async () => comments,
  });
  const manifest = { apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource',
    connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_READ_TEST' }, writeAuthentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_WRITE_TEST' } },
    operations: { list: { method: 'GET', path: 'tickets', response: { items: '$.items' } },
      thread: { method: 'GET', path: 'tickets/${remoteId}/comments', response: { items: '$.items' } },
      reply: { method: 'POST', path: 'tickets/${remoteId}/comments', response: { commentId: '$.commentId' } } },
    mapping: { remoteId: '$.id', remoteKey: '$.id', title: '$.title', remoteVersion: '$.version' },
    threadMapping: { id: '$.id', body: '$.body', authorRole: '$.role', createdAt: '$.createdAt', directionByAuthorRole: { dev: 'outbound' } } };
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Support', manifest });
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  const ticketId = state.tickets[0].id;
  const send = (requestId, body) => catalog.command({ action: 'postExternalTicketReply', requestId, ticketId, connectionId: source.id, body });
  assert.equal((await send('reply-1', 'We are checking.')).remoteId, 'reply-1');
  assert.equal((await send('reply-1', 'We are checking.')).status, 'queued');
  assert.equal(state.ticketReplies.find(value => value.id === 'reply-1').deliveryStatus, 'pending');
  await catalog.command({ action: 'syncExternalTicketThread', ticketId, connectionId: source.id });
  assert.equal(state.ticketReplies.find(value => value.id === 'reply-1').deliveryStatus, 'delivered');
  assert.equal(sends, 1);
  await assert.rejects(send('reply-1', 'Changed text'), /different reply/);
  await assert.rejects(send('uncertain', 'A second reply'), /transport lost/);
  assert.equal(state.ticketReplies.find(value => value.id === 'uncertain').status, 'outcome-unknown');
  await assert.rejects(send('uncertain', 'A second reply'), /Check whether the earlier/);
  assert.equal(sends, 2);
  const reconciled = await catalog.command({ action: 'reconcileExternalTicketReply', requestId: 'uncertain', remoteId: 'reply-2' });
  assert.equal(reconciled.status, 'queued');
  assert.equal(reconciled.remoteId, 'reply-2');

  const firstConcurrentSend = send('concurrent-first', 'We are checking.');
  await concurrentStarted;
  await assert.rejects(send('concurrent-second', 'We are checking.'), error => {
    assert.equal(error.code, 'TICKET_REPLY_UNRESOLVED');
    assert.equal(error.outcome, 'not-dispatched');
    assert.equal(error.blockingReplyRequestId, 'concurrent-first');
    assert.equal(error.blockingReplyStatus, 'pending');
    return true;
  });
  assert.equal(sends, 3);
  releaseConcurrentSend();
  assert.equal((await firstConcurrentSend).status, 'queued');
  assert.equal(sends, 3);
});

test('source status follows a delivered reply and is idempotent on the ticket projection', async () => {
  let writes = 0;
  let delivered = false;
  const { catalog, state } = fixture({
    listIssues: async () => [{ remoteId: '41', remoteKey: 'SUP-41', title: 'Question', status: 'Open', rawStatus: 'open', remoteVersion: '4' }],
    postReply: async () => ({ remoteId: '12', deliveryStatus: 'pending' }),
    listComments: async () => [{ remoteId: '12', body: 'Please clarify', authorRole: 'team', direction: 'outbound', createdAt: '2026-09-24T12:00:00Z', deliveryStatus: delivered ? 'delivered' : 'pending' }],
    setStatus: async (_source, _remoteId, input) => {
      writes++;
      assert.deepEqual(input, { status: 'waiting', remoteVersion: '4', evidenceMessageId: '12', requestId: 'status-41' });
      return { remoteId: '41', rawStatus: 'waiting', status: 'Waiting', remoteVersion: '5' };
    },
  });
  const manifest = { apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource',
    connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_READ_TEST' },
      writeAuthentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_WRITE_TEST' } },
    operations: { list: { method: 'GET', path: 'tickets', response: { items: '$.items' } },
      thread: { method: 'GET', path: 'tickets/${remoteId}/comments', response: { items: '$.items' } },
      reply: { method: 'POST', path: 'tickets/${remoteId}/comments', response: { commentId: '$.commentId' } },
      status: { method: 'PATCH', path: 'tickets/${remoteId}/status', request: { status: 'status', remoteVersion: 'expectedRevision', evidenceMessageId: 'replyId' }, response: { item: '$.ticket' } } },
    mapping: { remoteId: '$.id', remoteKey: '$.id', title: '$.title', status: '$.status', remoteVersion: '$.revision' },
    threadMapping: { id: '$.id', body: '$.body', authorRole: '$.role', createdAt: '$.createdAt', deliveryStatus: '$.delivery', directionByAuthorRole: { team: 'outbound' } } };
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Support', manifest });
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  const ticketId = state.tickets[0].id;
  await catalog.command({ action: 'postExternalTicketReply', requestId: 'reply-41', ticketId, connectionId: source.id, body: 'Please clarify' });
  const status = () => catalog.command({ action: 'setExternalTicketStatus', requestId: 'status-41', ticketId, connectionId: source.id, status: 'waiting', evidenceReplyRequestId: 'reply-41' });
  await assert.rejects(status(), /not confirmed delivered/);
  assert.equal(writes, 0);
  delivered = true;
  assert.equal((await status()).state, 'applied');
  assert.equal(state.tickets[0].status, 'Waiting');
  assert.equal(state.tickets[0].externalLinks[0].remoteVersion, '5');
  assert.equal((await status()).state, 'applied');
  assert.equal(writes, 1);
});

test('a board must enable a connection before making it a creation destination', async () => {
  const { catalog } = fixture({ createIssue: async () => { throw new Error('should not publish'); } });
  const { source } = await setup(catalog);
  const board = await catalog.command({ action: 'saveBoard', name: 'Not enabled', projectIds: ['alpha'], columns: [{ id: 'todo', name: 'Todo' }] });
  await assert.rejects(catalog.command({ action: 'saveBoard', ...board, revision: board.revision, creationPolicy: { mode: 'connection', connectionId: source.id } }), /enabled as a destination/);
  await assert.rejects(catalog.command({ action: 'createTicket', requestId: 'not-enabled', boardId: board.id, projectId: 'alpha', title: 'No', destination: source.id }), /not enabled/);
});

test('configured creation publishes once and persists identity before returning', async () => {
  let calls = 0;
  const observed = [];
  const externalTickets = { createIssue: async (_source, ticket) => {
    calls++; observed.push(ticket.externalPublish?.state);
    return { remoteId: 'remote-1', remoteKey: 'LIN-1', url: 'https://linear.app/acme/issue/LIN-1' };
  } };
  const { catalog, state } = fixture(externalTickets);
  const { source, board } = await setup(catalog);
  await catalog.command({ action: 'saveBoard', ...board, revision: board.revision, destinationConnectionIds: [source.id], creationPolicy: { mode: 'connection', connectionId: source.id } });
  const input = { action: 'createTicket', requestId: 'published-1', boardId: board.id, projectId: 'alpha', title: 'Published' };
  const first = await catalog.command(input);
  const repeat = await catalog.command(input);
  assert.equal(first.id, repeat.id);
  assert.equal(calls, 1);
  assert.deepEqual(observed, ['pending']);
  assert.equal(state.tickets[0].externalLinks[0].remoteKey, 'LIN-1');
  assert.equal(state.tickets[0].origin, 'convoy');
});

test('uncertain publish is retained and cannot be retried until reconciled', async () => {
  let calls = 0;
  const { catalog } = fixture({ createIssue: async () => { calls++; throw new Error('timeout'); } });
  const { source, board } = await setup(catalog);
  const ticket = await catalog.command({ action: 'createTicket', requestId: 'local-2', boardId: board.id, projectId: 'alpha', title: 'Local' });
  const pending = await catalog.command({ action: 'publishTicket', requestId: 'publish-2', ticketId: ticket.id, revision: ticket.revision, connectionId: source.id });
  assert.equal(pending.externalPublish.state, 'outcome-unknown');
  await assert.rejects(catalog.command({ action: 'publishTicket', requestId: 'retry-2', ticketId: ticket.id, revision: pending.revision, connectionId: source.id }), /Check whether the earlier/);
  assert.equal(calls, 1);
  await catalog.command({ action: 'reconcileTicketPublish', ticketId: ticket.id, revision: pending.revision, confirmNotCreated: true });
  assert.equal(ticket.externalPublish, undefined);
});

test('import preserves remote identity and does not duplicate on repeat', async () => {
  const item = { id: 'remote-3', identifier: 'LIN-3', url: 'https://linear.app/acme/issue/LIN-3', title: 'Remote', description: 'Details' };
  const { catalog, state } = fixture({ listIssues: async () => [item] });
  const { source } = await setup(catalog);
  const first = await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  const second = await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  assert.deepEqual(first, { imported: 1, updated: 0 });
  assert.deepEqual(second, { imported: 0, updated: 0 });
  assert.equal(state.tickets.length, 1);
  assert.equal(state.tickets[0].origin, 'external');
  assert.equal(state.tickets[0].externalLinks[0].remoteId, 'remote-3');
});

test('one project uses source membership and work type to feed separate boards', async () => {
  const page = [{ id: 'remote-10', identifier: 'SUP-10', url: 'https://linear.app/issue/SUP-10', title: 'Customer report' }];
  const { catalog, state } = fixture({ listIssuesPage: async () => ({ items: page }) });
  const { source } = await setup(catalog);
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Support queue', workType: 'support' });
  const support = await catalog.command({ action: 'saveBoard', name: 'Support', projectIds: ['alpha'], columns: [{ id: 'open', name: 'Open' }], filters: { workTypes: ['support'], importBindingIds: [binding.id] } });
  const triage = await catalog.command({ action: 'saveBoard', name: 'Triage', projectIds: ['alpha'], columns: [{ id: 'inbox', name: 'Inbox' }], filters: { workTypes: ['support'] } });
  const development = await catalog.command({ action: 'saveBoard', name: 'Development', projectIds: ['alpha'], columns: [{ id: 'backlog', name: 'Backlog' }], filters: { workTypes: ['development'] }, creationWorkType: 'development' });
  assert.equal(catalog.boards.visibleTickets(support).length, 0);
  assert.deepEqual(await catalog.command({ action: 'syncTicketImportBinding', id: binding.id }), { imported: 1, updated: 0, complete: true, pages: 1 });
  const imported = state.tickets[0];
  assert.equal(imported.workType, 'support');
  assert.equal(catalog.boards.visibleTickets(support).length, 1);
  assert.equal(catalog.boards.visibleTickets(triage)[0].id, imported.id);
  assert.equal(catalog.boards.visibleTickets(development).length, 0);
  const dev = await catalog.command({ action: 'createRelatedTicket', requestId: 'dev-10', sourceTicketId: imported.id, sourceRevision: imported.revision, boardId: development.id, title: 'Fix report' });
  assert.equal(dev.workType, 'development');
  assert.equal(catalog.boards.visibleTickets(development).length, 1);
  assert.equal(catalog.boards.visibleTickets(support).length, 1);
  assert.equal(state.ticketRelations[0].sourceTicketId, imported.id);
  assert.deepEqual(await catalog.command({ action: 'syncTicketImportBinding', id: binding.id }), { imported: 0, updated: 0, complete: true, pages: 1 });
  assert.equal(state.tickets.length, 2);
});

test('a board fed by one import also takes native tickets, and moving one fires its rules', async () => {
  const { catalog, state } = fixture({ listIssuesPage: async () => ({ items: [{ id: 'remote-20', identifier: 'SUP-20', title: 'Imported report' }] }) });
  const { source } = await setup(catalog);
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Support queue', workType: 'support' });
  const second = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'linear', name: 'Other', teamId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', credentialEnv: 'CONVOY_LINEAR_TOKEN_TEST' });
  const other = await catalog.command({ action: 'saveTicketImportBinding', connectionId: second.id, projectId: 'alpha', name: 'Other queue', workType: 'support' });
  const support = await catalog.command({ action: 'saveBoard', name: 'Support', projectIds: ['alpha'], creationWorkType: 'support',
    columns: [{ id: 'todo', name: 'To do' }, { id: 'doing', name: 'In progress' }], filters: { workTypes: ['support'], importBindingIds: [binding.id] } });
  await catalog.command({ action: 'syncTicketImportBinding', id: other.id });
  assert.equal(catalog.boards.visibleTickets(support).length, 0, 'tickets from another import stay off the board');
  const native = await catalog.command({ action: 'createTicket', requestId: 'native-1', boardId: support.id, projectId: 'alpha', title: 'Reported in chat', status: 'To do' });
  assert.deepEqual(catalog.boards.visibleTickets(support).map(t => t.id), [native.id]);
  await catalog.command({ action: 'updateTicket', taskId: native.id, revision: native.revision, patch: { status: 'In progress' } });
  const moved = state.workFacts.find(fact => fact.event === 'ticket_moved' && fact.ticketId === native.id && fact.boardId === support.id);
  assert.equal(moved?.toColumnId, 'doing');
});

test('a board filtered to a work type creates tickets of that type', async () => {
  const { catalog } = fixture({});
  const support = await catalog.command({ action: 'saveBoard', name: 'Support', projectIds: ['alpha'], creationWorkType: 'task',
    columns: [{ id: 'open', name: 'Open' }], filters: { workTypes: ['support'] } });
  const made = await catalog.command({ action: 'createTicket', requestId: 'typed-1', boardId: support.id, projectId: 'alpha', title: 'Customer question' });
  assert.equal(made.workType, 'support');
  assert.deepEqual(catalog.boards.visibleTickets(support).map(t => t.id), [made.id]);
});

test('adding participant mappings to a linked source preserves its baseline and classifies only new messages', async () => {
  const sourceMessages = [
    { remoteId: 'legacy-1', body: 'Original procurement request', authorRole: 'procurement-contact', createdAt: '2026-09-23T12:00:00Z' },
  ];
  const externalTickets = {
    listIssuesPage: async () => ({ items: [{ remoteId: 'request-1', remoteKey: 'REQ-1', title: 'Purchase review' }] }),
    listComments: async (source) => sourceMessages.map(message => ({
      ...message,
      direction: Object.hasOwn(source.manifest.threadMapping.directionByAuthorRole ?? {}, message.authorRole)
        ? source.manifest.threadMapping.directionByAuthorRole[message.authorRole] : 'unknown',
    })),
  };
  const { catalog, state } = fixture(externalTickets);
  const manifest = {
    apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource',
    connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_SOURCE_TOKEN_TEST' } },
    operations: { list: { method: 'GET', path: 'requests', response: { items: '$.items' } },
      thread: { method: 'GET', path: 'requests/${remoteId}/messages', response: { items: '$.items' } } },
    mapping: { remoteId: '$.id', remoteKey: '$.key', title: '$.title', remoteVersion: '$.version' },
    threadMapping: { id: '$.id', body: '$.body', authorRole: '$.role', createdAt: '$.createdAt' },
  };
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Procurement', manifest });
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Purchases', workType: 'purchase-review' });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  const ticket = state.tickets[0];
  assert.equal(state.ticketThreads[0].messages[0].direction, 'unknown');
  assert.equal(state.ticketImportFacts.some(fact => fact.event === 'ticket_message_received'), false);

  const configured = structuredClone(source.manifest);
  const oldRevision = source.revision;
  configured.threadMapping.directionByAuthorRole = {
    'procurement-contact': 'inbound', 'bulletin-editor': 'outbound',
  };
  const updatedSource = await catalog.command({ action: 'saveTicketConnection', id: source.id, revision: source.revision,
    organizationId: 'org', provider: 'custom-http', name: source.name, manifest: configured });
  assert.equal(updatedSource.revision, oldRevision + 1);
  await catalog.command({ action: 'syncExternalTicketThread', ticketId: ticket.id, connectionId: source.id });
  assert.equal(state.ticketThreads[0].messages[0].direction, 'inbound');
  assert.equal(state.ticketImportFacts.some(fact => fact.event === 'ticket_message_received'), false);

  sourceMessages.push(
    { remoteId: 'internal-2', body: 'Published internally', authorRole: 'bulletin-editor', createdAt: '2026-09-23T13:00:00Z' },
    { remoteId: 'new-3', body: 'Additional purchase detail', authorRole: 'procurement-contact', createdAt: '2026-09-23T14:00:00Z' },
  );
  await catalog.command({ action: 'syncExternalTicketThread', ticketId: ticket.id, connectionId: source.id });
  const facts = state.ticketImportFacts.filter(fact => fact.event === 'ticket_message_received');
  assert.deepEqual(facts.map(fact => fact.messageId), ['new-3']);
  assert.equal(state.ticketThreads[0].messages[1].direction, 'outbound');
});

test('paged binding resumes after failure and prunes membership only after a complete scan', async () => {
  let fail = true;
  const issue = (id) => ({ id, identifier: id, url: `https://linear.app/issue/${id}`, title: id });
  const pages = { start: { items: [issue('SUP-1')], nextCursor: 'next' }, next: { items: [issue('SUP-2')] } };
  const { catalog, state } = fixture({ listIssuesPage: async (_source, _limit, cursor) => {
    if (cursor === 'next' && fail) throw new Error('temporary outage');
    return pages[cursor ?? 'start'];
  } });
  const { source } = await setup(catalog);
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Queue', workType: 'support' });
  await assert.rejects(catalog.command({ action: 'syncTicketImportBinding', id: binding.id }), /temporary outage/);
  assert.equal(state.ticketImportBindings[0].cursor, 'next');
  assert.equal(state.ticketImportMemberships.length, 1);
  fail = false;
  assert.deepEqual(await catalog.command({ action: 'syncTicketImportBinding', id: binding.id }), { imported: 1, updated: 0, complete: true, pages: 1 });
  assert.equal(state.ticketImportMemberships.length, 2);
  pages.start = { items: [issue('SUP-2')] };
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  assert.equal(state.ticketImportMemberships.length, 1);
  assert.equal(state.tickets.length, 2);
});

test('binding refuses to move an already linked remote issue to another project', async () => {
  const item = { id: 'remote-20', identifier: 'SUP-20', url: 'https://linear.app/issue/SUP-20', title: 'Report' };
  const { catalog, state } = fixture({ listIssues: async () => [item] });
  const { source } = await setup(catalog);
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  state.projects.push({ id: 'beta', organizationId: 'org', name: 'Beta', revision: 1 });
  await assert.rejects(catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'beta', name: 'Wrong', workType: 'support' }), /another project/);
  assert.equal(state.tickets[0].projectId, 'alpha');
});

test('import binding respects a source-filtered board WIP limit atomically', async () => {
  const issue = (id) => ({ id, identifier: id, url: `https://linear.app/issue/${id}`, title: id });
  const { catalog, state } = fixture({ listIssuesPage: async () => ({ items: [issue('SUP-1'), issue('SUP-2')] }) });
  const { source } = await setup(catalog);
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Queue', workType: 'support' });
  await catalog.command({ action: 'saveBoard', name: 'Capped queue', projectIds: ['alpha'], filters: { importBindingIds: [binding.id] }, columns: [{ id: 'open', name: 'Open', wipLimit: 1 }] });
  await assert.rejects(catalog.command({ action: 'syncTicketImportBinding', id: binding.id }), /is full/);
  assert.equal(state.tickets.length, 0);
  assert.equal(state.ticketImportMemberships.length, 0);
  assert.equal(state.ticketImportBindings[0].cursor, undefined);
});

test('Convoy-owned edits update Linear while imported content remains remote-owned', async () => {
  const updates = [];
  const item = { id: 'remote-4', identifier: 'LIN-4', url: 'https://linear.app/acme/issue/LIN-4', title: 'Remote', description: 'Details' };
  const externalTickets = {
    createIssue: async () => ({ remoteId: 'remote-5', remoteKey: 'LIN-5', url: 'https://linear.app/acme/issue/LIN-5' }),
    updateIssue: async (_source, id, fields) => { updates.push({ id, fields }); return { id, ...fields }; },
    listIssues: async () => [item],
  };
  const { catalog, state } = fixture(externalTickets);
  const { source, board } = await setup(catalog);
  const local = await catalog.command({ action: 'createTicket', requestId: 'local-5', boardId: board.id, projectId: 'alpha', title: 'Local' });
  const published = await catalog.command({ action: 'publishTicket', requestId: 'publish-5', ticketId: local.id, revision: local.revision, connectionId: source.id });
  const changed = await catalog.command({ action: 'updateTicket', taskId: local.id, revision: published.revision, patch: { title: 'Updated' } });
  assert.equal(changed.externalLinks[0].syncState, 'linked');
  assert.deepEqual(updates, [{ id: 'remote-5', fields: { title: 'Updated', description: '' } }]);
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  const imported = state.tickets.find(value => value.externalLinks?.[0]?.remoteId === 'remote-4');
  await assert.rejects(catalog.command({ action: 'updateTicket', taskId: imported.id, revision: imported.revision, patch: { title: 'Local edit' } }), /owned by the external source/);
});

test('remote creation identity is checked before linking after an uncertain outcome', async () => {
  const { catalog } = fixture({
    createIssue: async () => { throw new Error('timeout'); },
    getIssue: async () => ({ id: 'remote-6', identifier: 'LIN-6', url: 'https://linear.app/acme/issue/LIN-6', title: 'Local', description: '', team: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } }),
  });
  const { source, board } = await setup(catalog);
  const local = await catalog.command({ action: 'createTicket', requestId: 'local-6', boardId: board.id, projectId: 'alpha', title: 'Local' });
  const uncertain = await catalog.command({ action: 'publishTicket', requestId: 'publish-6', ticketId: local.id, revision: local.revision, connectionId: source.id });
  const linked = await catalog.command({ action: 'reconcileTicketPublish', ticketId: local.id, revision: uncertain.revision, remoteId: 'remote-6' });
  assert.equal(linked.externalPublish, undefined);
  assert.equal(linked.externalLinks[0].remoteKey, 'LIN-6');
});

test('connections can be tested, disabled, and deleted only when unused', async () => {
  const { catalog } = fixture({ probe: async () => ({ teamName: 'Product' }) });
  const { source, board } = await setup(catalog);
  assert.deepEqual(await catalog.command({ action: 'probeTicketConnection', id: source.id }), { teamName: 'Product' });
  const disabled = await catalog.command({ action: 'saveTicketConnection', ...source, enabled: false, revision: source.revision });
  await assert.rejects(catalog.command({ action: 'createTicket', requestId: 'disabled-create', boardId: board.id, projectId: 'alpha', title: 'No', destination: source.id }), /disabled/);
  await assert.rejects(catalog.command({ action: 'deleteTicketConnection', id: source.id, revision: disabled.revision }), /Remove this connection from boards/);
  await catalog.command({ action: 'saveBoard', ...board, revision: board.revision, destinationConnectionIds: [] });
  assert.deepEqual(await catalog.command({ action: 'deleteTicketConnection', id: source.id, revision: disabled.revision }), { id: source.id, deleted: true });
});

test('custom HTTP connections remain provider-neutral and preview without mutation', async () => {
  const remote = [{ remoteId: 'support-1', remoteKey: 'SUP-1', url: 'https://support.example.com/tickets/1', title: 'Customer report', description: 'Details', status: 'Ready', priority: 'High', remoteVersion: 'v1', fieldOwnership: { title: 'external', description: 'external', status: 'external', priority: 'external' } }];
  const { catalog, state } = fixture({ probe: async source => ({ sourceName: source.name, sample: remote[0] }), listIssues: async () => remote });
  const manifest = { apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource', connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_TOKEN_TEST' } }, operations: { list: { method: 'GET', path: 'tickets', response: { items: '$.items' } } }, mapping: { remoteId: '$.id', remoteKey: '$.key', title: '$.title', description: '$.description', remoteVersion: '$.updatedAt', url: '$.url' } };
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Customer support', manifest });
  assert.equal(source.provider, 'custom-http');
  assert.deepEqual(source.capabilities, { import: true, create: false, update: false, threadRead: false, reply: false, statusWrite: false });
  assert.equal(source.manifest.connection.baseUrl, 'https://support.example.com/api');
  assert.equal((await catalog.command({ action: 'probeTicketConnection', id: source.id })).sample.remoteKey, 'SUP-1');
  const preview = await catalog.command({ action: 'previewExternalTickets', connectionId: source.id, projectId: 'alpha' });
  assert.deepEqual(preview, { wouldImport: 1, wouldUpdate: 0, unchanged: 0, sample: { remoteId: 'support-1', remoteKey: 'SUP-1', title: 'Customer report', description: 'Details' } });
  assert.equal(state.tickets.length, 0);
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  assert.equal(state.tickets[0].title, 'Customer report');
  assert.equal(state.tickets[0].status, 'Ready');
  assert.equal(state.tickets[0].priority, 'High');
  assert.equal(state.tickets[0].externalLinks[0].provider, 'custom-http');
  const board = await catalog.command({ action: 'saveBoard', name: 'Support', projectIds: ['alpha'], columns: [{ id: 'todo', name: 'Todo' }], destinationConnectionIds: [source.id] });
  const local = await catalog.command({ action: 'createTicket', requestId: 'custom-local', boardId: board.id, projectId: 'alpha', title: 'Local' });
  await assert.rejects(catalog.command({ action: 'publishTicket', requestId: 'custom-publish', ticketId: local.id, revision: local.revision, connectionId: source.id }), /read-only/);
  assert.equal(local.externalPublish, undefined);
});

test('an import rejects duplicate remote identities atomically', async () => {
  const duplicate = { remoteId: 'same', remoteKey: 'SUP-1', title: 'One', description: '', remoteVersion: 'v1' };
  const f = fixture({ listIssues: async () => [duplicate, { ...duplicate, title: 'Two' }] });
  const { source } = await setup(f.catalog);
  const savesBeforeImport = f.saved;
  await assert.rejects(
    f.catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' }),
    /duplicate remote identity: same/,
  );
  assert.equal(f.state.tickets.length, 0);
  assert.equal(f.saved, savesBeforeImport);
});

test('reconciliation preserves Convoy-owned status and priority while recording remote observations', async () => {
  let version = 1;
  const remote = () => [{
    remoteId: 'support-owned', remoteKey: 'SUP-OWNED', title: 'Remote', description: '',
    status: version === 1 ? 'Backlog' : 'Done', priority: version === 1 ? 'Low' : 'High',
    remoteVersion: `v${version}`,
    fieldOwnership: { title: 'external', description: 'external', status: 'convoy', priority: 'convoy' },
  }];
  const { catalog, state } = fixture({ listIssues: async () => remote() });
  const { source } = await setup(catalog);
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  const ticket = state.tickets[0];
  ticket.status = 'In progress';
  ticket.priority = 'Medium';
  version = 2;
  assert.deepEqual(
    await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' }),
    { imported: 0, updated: 1 },
  );
  assert.equal(ticket.status, 'In progress');
  assert.equal(ticket.priority, 'Medium');
  assert.equal(ticket.externalLinks[0].remoteStatus, 'Done');
  assert.equal(ticket.externalLinks[0].remotePriority, 'High');
});

test('list-only conflict resolution applies every observed external-owned field and rejects local resolution', async () => {
  let current = {
    remoteId: 'support-conflict', remoteKey: 'SUP-CONFLICT', title: 'First', description: 'First details',
    status: 'Backlog', priority: 'Low', remoteVersion: 'v1',
    fieldOwnership: { title: 'external', description: 'external', status: 'external', priority: 'external' },
  };
  const { catalog, state } = fixture({ listIssues: async () => [current] });
  const manifest = { apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource', connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_TOKEN_TEST' } }, operations: { list: { method: 'GET', path: 'tickets', response: { items: '$.items' } } }, mapping: { remoteId: '$.id', remoteKey: '$.key', title: '$.title', remoteVersion: '$.version' } };
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Support source', manifest });
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  const ticket = state.tickets[0];
  ticket.title = 'Local edit';
  ticket.status = 'Ready';
  current = { ...current, title: 'Remote edit', description: 'Remote details', status: 'Done', priority: 'High', remoteVersion: 'v2' };
  await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  assert.equal(ticket.externalLinks[0].syncState, 'error');
  await assert.rejects(
    catalog.command({ action: 'syncExternalTicket', ticketId: ticket.id, revision: ticket.revision, connectionId: source.id, resolution: 'local' }),
    /read-only/,
  );
  await catalog.command({ action: 'syncExternalTicket', ticketId: ticket.id, revision: ticket.revision, connectionId: source.id, resolution: 'remote' });
  assert.deepEqual(
    { title: ticket.title, description: ticket.description, status: ticket.status, priority: ticket.priority },
    { title: 'Remote edit', description: 'Remote details', status: 'Done', priority: 'High' },
  );
  assert.equal(ticket.externalLinks[0].remoteVersion, 'v2');
  assert.equal(ticket.externalLinks[0].syncState, 'linked');
});

test('first import after adding status observations establishes a baseline without overwriting legacy local values', async () => {
  const remote = { remoteId: 'legacy', remoteKey: 'LEG-1', title: 'Remote', description: '', status: 'Done', priority: 'High', remoteVersion: 'v1' };
  const { catalog, state } = fixture({ listIssues: async () => [remote] });
  const { source } = await setup(catalog);
  state.tickets.push({
    id: 1, projectId: 'alpha', title: 'Remote', description: '', status: 'In progress', priority: 'Low',
    label: 'Core', agent: 'Unassigned', revision: 1, origin: 'external', placement: { mode: 'inherit' }, executionProfile: 'inherit',
    externalLinks: [{ connectionId: source.id, provider: 'linear', remoteId: 'legacy', remoteKey: 'LEG-1', url: 'https://linear.app/issue/LEG-1', syncState: 'linked', remoteTitle: 'Remote', remoteDescription: '', remoteVersion: 'v1', fieldOwnership: { title: 'external', description: 'external' } }],
  });
  assert.deepEqual(await catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' }), { imported: 0, updated: 0 });
  assert.equal(state.tickets[0].status, 'In progress');
  assert.equal(state.tickets[0].priority, 'Low');
  assert.equal(state.tickets[0].externalLinks[0].remoteStatus, 'Done');
  assert.equal(state.tickets[0].externalLinks[0].remotePriority, 'High');
});

async function statusBoardFixture(write) {
  const f = fixture({ listIssues: async () => [{ remoteId: '7', remoteKey: 'STUDY-7', title: 'Research', status: 'Submitted', rawStatus: 'submitted', remoteVersion: '1', fieldOwnership: { status: 'external' } }], setStatus: write });
  const manifest = { apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource',
    connection: { baseUrl: 'https://research.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_READ_TEST' }, writeAuthentication: { type: 'bearer', credential: 'CONVOY_TICKET_SOURCE_WRITE_TEST' } },
    operations: { list: { method: 'GET', path: 'studies', response: { items: '$.items' } }, status: { method: 'PATCH', path: 'studies/${remoteId}/status', request: { status: 'state', remoteVersion: 'version' }, response: { item: '$.study' } } },
    mapping: { remoteId: '$.id', remoteKey: '$.id', title: '$.title', status: '$.state', remoteVersion: '$.version' },
    values: { status: { submitted: 'Submitted', investigating: 'Investigating', accepted: 'Accepted' } } };
  const source = await f.catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Research registry', manifest });
  await f.catalog.command({ action: 'importExternalTickets', connectionId: source.id, projectId: 'alpha' });
  const board = await f.catalog.command({ action: 'saveBoard', name: 'Studies', projectIds: ['alpha'], columns: [{ id: 'inbox', name: 'Inbox', value: 'Submitted' }, { id: 'study', name: 'Study', value: 'Investigating' }, { id: 'accepted', name: 'Accepted', value: 'Accepted' }] });
  return { ...f, board, source, ticket: f.state.tickets[0] };
}

test('source-backed board moves and status edits write through with mapped values and confirmed revisions', async () => {
  const writes = [];
  const f = await statusBoardFixture(async (_source, remoteId, input) => {
    writes.push(input); assert.equal(remoteId, '7');
    return { rawStatus: input.status, status: input.status === 'investigating' ? 'Investigating' : 'Accepted', remoteVersion: String(writes.length + 1) };
  });
  const c = { action: 'setBoardPlacement', boardId: f.board.id, ticketId: f.ticket.id, revision: f.ticket.revision, placement: { columnId: 'study' } };
  const moved = await f.catalog.command(c);
  assert.equal(f.ticket.status, 'Investigating');
  assert.equal(f.ticket.externalLinks[0].remoteVersion, '2');
  assert.equal(moved.fromColumnId, 'inbox'); assert.equal(moved.toColumnId, 'study');
  await f.catalog.workflowEvents.recordCommand(c, moved);
  assert.equal(f.state.workFacts.filter(v => v.event === 'ticket_moved').length, 1);
  await f.catalog.command({ action: 'updateTicket', taskId: f.ticket.id, revision: f.ticket.revision, patch: { status: 'Accepted' } });
  assert.equal(f.ticket.status, 'Accepted');
  assert.deepEqual(writes.map(v => [v.status, v.remoteVersion]), [['investigating', '1'], ['accepted', '2']]);
});

test('failed source writes leave the ticket, placement and move events unchanged', async () => {
  let calls = 0;
  const f = await statusBoardFixture(async () => { calls++; throw Object.assign(new Error('Source revision conflict'), { status: 409 }); });
  const revision = f.ticket.revision;
  await assert.rejects(f.catalog.command({ action: 'setBoardPlacement', boardId: f.board.id, ticketId: f.ticket.id, revision, placement: { columnId: 'study' } }), /Source revision conflict/);
  assert.equal(calls, 1); assert.equal(f.ticket.status, 'Submitted'); assert.equal(f.ticket.revision, revision);
  assert.equal(f.state.workFacts.filter(v => v.event === 'ticket_moved').length, 0);
  assert.equal(f.catalog.snapshot().boards.find(v => v.id === f.board.id).tickets[0].columnId, 'inbox');
});

test('WIP and unsupported mappings reject source moves before dispatch', async () => {
  let calls = 0;
  const f = await statusBoardFixture(async () => { calls++; });
  await f.catalog.command({ action: 'saveBoard', ...f.board, columns: f.board.columns.map(v => v.id === 'study' ? { ...v, wipLimit: 1 } : v) });
  await f.catalog.command({ action: 'createTicket', requestId: 'occupant', projectId: 'alpha', title: 'Occupant', status: 'Investigating' });
  await assert.rejects(f.catalog.command({ action: 'setBoardPlacement', boardId: f.board.id, ticketId: f.ticket.id, revision: f.ticket.revision, placement: { columnId: 'study' } }), /is full/);
  await assert.rejects(f.catalog.command({ action: 'updateTicket', taskId: f.ticket.id, revision: f.ticket.revision, patch: { status: 'Unsupported' } }), /no status matched to Unsupported/);
  assert.equal(calls, 0);
});


test('uncertain status writes retain intent, retry with one identity and block conflicting changes', async () => {
  const writes = [];
  const f = await statusBoardFixture(async (_source, _remoteId, input) => {
    writes.push(input);
    if (writes.length === 1) throw new Error('Lost source response');
    return { status: 'Investigating', rawStatus: 'investigating', remoteVersion: '2' };
  });
  const c = { action: 'setBoardPlacement', boardId: f.board.id, ticketId: f.ticket.id, revision: f.ticket.revision, placement: { columnId: 'study' } };
  await assert.rejects(f.catalog.command(c), /Lost source response/);
  assert.equal(f.state.ticketStatusChanges[0].state, 'outcome-unknown');
  await assert.rejects(f.catalog.command({ action: 'updateTicket', taskId: f.ticket.id, revision: f.ticket.revision, patch: { status: 'Accepted' } }), /awaiting confirmation/);
  assert.equal(writes.length, 1);
  await f.catalog.command(c);
  assert.equal(writes.length, 2); assert.deepEqual(writes[0], writes[1]);
  assert.equal(f.ticket.status, 'Investigating'); assert.equal(f.state.ticketStatusChanges[0].state, 'applied');
});

test('ambiguous status mappings and read-only connections cannot dispatch changes', async () => {
  let calls = 0;
  const f = await statusBoardFixture(async () => { calls++; });
  f.source.manifest.values.status.other = 'Accepted';
  await assert.rejects(f.catalog.command({ action: 'updateTicket', taskId: f.ticket.id, revision: f.ticket.revision, patch: { status: 'Accepted' } }), /no status matched to Accepted/);
  f.source.capabilities.statusWrite = false;
  await assert.rejects(f.catalog.command({ action: 'setBoardPlacement', boardId: f.board.id, ticketId: f.ticket.id, revision: f.ticket.revision, placement: { columnId: 'study' } }), /owned by the external source/);
  assert.equal(calls, 0);
});

test('import reads source diagnostics once per remote version and gives them to agents', async () => {
  let version = '1'; let details = 0;
  const externalTickets = {
    listIssuesPage: async () => ({ items: [{ remoteId: '41', remoteKey: '41', title: 'Invoice will not save', remoteVersion: version }] }),
    getIssue: async (_source, remoteId) => {
      details++;
      return { remoteId, remoteKey: remoteId, title: 'Invoice will not save', remoteVersion: version,
        diagnostics: { route: '/invoices/7', buildSha: 'abc123', relatedRecords: { items: [{ entity: 'Invoice', id: 7 }] } } };
    },
  };
  const { catalog, state } = fixture(externalTickets);
  const manifest = {
    apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource',
    connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_SOURCE_TOKEN_TEST' } },
    operations: { list: { method: 'GET', path: 'tickets', response: { items: '$.items' } },
      get: { method: 'GET', path: 'tickets/${remoteId}', response: { item: '$.ticket' } } },
    mapping: { remoteId: '$.id', remoteKey: '$.id', title: '$.subject', remoteVersion: '$.revision' },
  };
  let source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Support', manifest });
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Support', workType: 'support' });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  assert.equal(details, 0);
  // A source that already has linked tickets can start mapping diagnostics.
  source = await catalog.command({ action: 'saveTicketConnection', id: source.id, revision: source.revision, organizationId: 'org',
    provider: 'custom-http', name: 'Support', manifest: { ...manifest, mapping: { ...manifest.mapping, diagnostics: '$.diagnostics' } } });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  assert.equal(details, 1);
  const ticket = state.tickets[0];
  assert.deepEqual(catalog.ticketContext(ticket.id).diagnostics,
    { route: '/invoices/7', buildSha: 'abc123', relatedRecords: { items: [{ entity: 'Invoice', id: 7 }] } });

  version = '2';
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  assert.equal(details, 2);
  assert.equal(ticket.externalLinks[0].diagnosticsVersion, '2');
});

test('tickets read before the source served diagnostics pick them up later', async () => {
  let served = false; let details = 0;
  const externalTickets = {
    listIssuesPage: async () => ({ items: [{ remoteId: '41', remoteKey: '41', title: 'Broken page', remoteVersion: '1' }] }),
    getIssue: async (_source, remoteId) => {
      details++;
      return { remoteId, remoteKey: remoteId, title: 'Broken page', remoteVersion: '1', ...(served ? { diagnostics: {} } : {}) };
    },
  };
  const { catalog, state } = fixture(externalTickets);
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Support', manifest: {
    apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource',
    connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_SOURCE_TOKEN_TEST' } },
    operations: { list: { method: 'GET', path: 'tickets', response: { items: '$.items' } },
      get: { method: 'GET', path: 'tickets/${remoteId}', response: { item: '$.ticket' } } },
    mapping: { remoteId: '$.id', remoteKey: '$.id', title: '$.subject', remoteVersion: '$.revision', diagnostics: '$.diagnostics' },
  } });
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Support', workType: 'support' });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  assert.equal(details, 2);
  // Links an earlier version marked as read without storing anything are read again.
  state.tickets[0].externalLinks[0].diagnosticsVersion = '1';
  served = true;
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  assert.equal(details, 3);
  // An empty object is recorded but gives agents nothing to read.
  assert.equal(catalog.ticketContext(state.tickets[0].id).diagnostics, undefined);
});

test('a failed diagnostics read does not block import and is retried', async () => {
  let fail = true;
  const externalTickets = {
    listIssuesPage: async () => ({ items: [{ remoteId: '41', remoteKey: '41', title: 'Broken page', remoteVersion: '1' }] }),
    getIssue: async (_source, remoteId) => {
      if (fail) throw new Error('Ticket source request failed (503).');
      return { remoteId, remoteKey: remoteId, title: 'Broken page', remoteVersion: '1', diagnostics: { route: '/stock' } };
    },
  };
  const { catalog, state } = fixture(externalTickets);
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'custom-http', name: 'Support', manifest: {
    apiVersion: 'convoy.dev/v1alpha1', kind: 'TicketSource',
    connection: { baseUrl: 'https://support.example.com/api', authentication: { type: 'bearer', credential: 'CONVOY_SOURCE_TOKEN_TEST' } },
    operations: { list: { method: 'GET', path: 'tickets', response: { items: '$.items' } },
      get: { method: 'GET', path: 'tickets/${remoteId}', response: { item: '$.ticket' } } },
    mapping: { remoteId: '$.id', remoteKey: '$.id', title: '$.subject', remoteVersion: '$.revision', diagnostics: '$.diagnostics' },
  } });
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Support', workType: 'support' });
  assert.equal((await catalog.command({ action: 'syncTicketImportBinding', id: binding.id })).imported, 1);
  assert.equal(catalog.ticketContext(state.tickets[0].id).diagnostics, undefined);
  fail = false;
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  assert.deepEqual(catalog.ticketContext(state.tickets[0].id).diagnostics, { route: '/stock' });
});
