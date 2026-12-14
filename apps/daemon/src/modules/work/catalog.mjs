import { createHash, randomUUID } from 'node:crypto';
import { boardCreationType, createBoards } from './boards.mjs';
import { createWorkTypes } from './work-types.mjs';
import { containerKinds, mappedContainer, mappedType, matchTypes } from './source-types.mjs';
import { agreesWith, mappedStatus, matchStatuses, projectStatuses, statusTarget } from './source-statuses.mjs';

/** Sources whose own statuses Convoy reads and matches to board columns. */
const statusReadingProviders = ['linear', 'clickup', 'github-issues'];
import { requiredText as text } from '../../shared/validation.mjs';

const credentialPrefixes = { linear: 'CONVOY_LINEAR_TOKEN_', clickup: 'CONVOY_CLICKUP_TOKEN_' };
function credentialName(provider, value) {
  const prefix = credentialPrefixes[provider];
  if (typeof value !== 'string' || !new RegExp(`^${prefix}[A-Z0-9_]{1,60}$`).test(value)) throw new Error(`Credential environment variable must start with ${prefix}.`);
}
const scopeKinds = { linear: ['team', 'project'], clickup: ['space', 'folder', 'list'] };
/** Where a Linear or ClickUp connection reads from, as chosen in the picker. None means its team or list. */
function sourceScope(c) {
  if (c.scope === undefined || !scopeKinds[c.provider]) return undefined;
  const { kind, id, name } = c.scope ?? {};
  if (!scopeKinds[c.provider].includes(kind)) throw new Error('Choose a team, project, space, folder or list from the picker.');
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,60}$/.test(id)) throw new Error('The chosen container has an invalid ID.');
  if (kind === 'team' && id !== c.teamId) throw new Error('The chosen team must be the connection\'s team.');
  if (kind === 'list' && id !== c.listId) throw new Error('The chosen list must be where new tasks go.');
  if (c.provider === 'clickup' && kind !== 'list' && (typeof c.workspaceId !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(c.workspaceId))) throw new Error('ClickUp spaces and folders need their workspace.');
  return { kind, id, name: text(name, 'Container name', 200) };
}
export const phases = ['Backlog', 'Ready', 'In progress', 'In review', 'Done'];
export function createCatalog({ state, save, execution, externalTickets, contextFiles, referencedColumn, referencedBoard, workTypes: givenWorkTypes, validateRuntimeSelection = () => { throw new Error('Runtime selection unavailable.'); }, replyContext = () => ({}) }) {
  state.projects ??= [{ id: 'agent-platform', organizationId: 'personal', name: 'My project', description: '', revision: 1, placement: { mode: 'none' }, executionProfile: 'ask' }];
  for (const value of state.projects) value.organizationId ??= 'personal';
  const workTypes = givenWorkTypes ?? createWorkTypes({ state });
  workTypes.ensure();
  // The first project used to be called "Workspace", the same word as the settings above it.
  // Like Asana and ClickUp, it is now "My project" until someone renames it.
  for (const value of state.projects) if (value.id === 'agent-platform' && value.name === 'Workspace') value.name = 'My project';
  state.ticketRelations ??= [];
  state.workflowMutationReceipts ??= {};
  state.tickets ??= []; state.ticketRequests ??= {};
  state.ticketImportFacts ??= [];
  state.workFacts ??= [];
  state.ticketThreads ??= [];
  for (const thread of state.ticketThreads) for (const message of thread.messages ?? [])
    message.direction ??= 'unknown';
  state.ticketReplies ??= [];
  state.ticketStatusChanges ??= [];
  state.ticketConnections ??= [];
  state.ticketImportBindings ??= []; state.ticketImportMemberships ??= [];
  for (const value of state.ticketConnections) {
    value.enabled ??= true;
    value.capabilities ??= { import: true, create: value.provider === 'linear', update: value.provider === 'linear' };
    if (statusReadingProviders.includes(value.provider)) value.capabilities.statusWrite = value.statusMode !== 'source';
  }
  for (const value of state.tickets) {
    value.origin ??= value.source === 'browser-import' ? 'browser-import' : value.source === 'session-migration' ? 'session-migration' : 'convoy';
    if (value.externalPublish?.state === 'pending') value.externalPublish.state = 'outcome-unknown';
  }
  const project = id => { const p = state.projects.find(p => p.id === id); if (!p) throw new Error('Project not found.'); return p; };
  const ticket = id => state.tickets.find(t => String(t.id) === String(id));
  const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  const commandDigest = command => createHash('sha256').update(JSON.stringify(canonical(command))).digest('hex');
  const workflowMutationKey = command => command?.workflowRunId && command?.workflowInstance && command?.idempotencyKey
    ? `${command.workflowRunId}:${command.workflowInstance}:${command.action}` : null;
  function existingWorkflowMutation(command) {
    const key = workflowMutationKey(command);
    const receipt = key && state.workflowMutationReceipts[key];
    if (!receipt) return null;
    if (receipt.commandDigest !== commandDigest(command)) throw new Error('Workflow command identity was reused with different Work input.');
    return structuredClone(receipt.result);
  }
  async function recordWorkflowMutation(command, result) {
    const key = workflowMutationKey(command);
    if (!key) return;
    if (Buffer.byteLength(JSON.stringify(command)) > 24_000 || Buffer.byteLength(JSON.stringify(result ?? null)) > 32_000)
      throw new Error('Workflow Work receipt exceeds its bounded size.');
    state.workflowMutationReceipts[key] = { key, action: command.action, workflowRunId: command.workflowRunId,
      workflowInstance: command.workflowInstance, idempotencyKey: command.idempotencyKey,
      commandDigest: commandDigest(command), result: structuredClone(result), at: new Date().toISOString() };
  }
  const workflowMutationReceiptFor = command => {
    const key = workflowMutationKey(command);
    const receipt = key && state.workflowMutationReceipts[key];
    return receipt && receipt.commandDigest === commandDigest(command) ? structuredClone(receipt) : null;
  };
  const replyEvidence = value => value && Object.fromEntries([
    'id', 'ticketId', 'connectionId', 'body', 'status', 'deliveryStatus', 'remoteId',
    'workflowRunId', 'workflowInstance', 'createdAt', 'message',
  ].filter(key => value[key] !== undefined).map(key => [key, structuredClone(value[key])]));
  const statusEvidence = value => value && Object.fromEntries([
    'id', 'ticketId', 'connectionId', 'status', 'evidenceReplyRequestId', 'remoteVersion',
    'state', 'resultRemoteVersion', 'message',
  ].filter(key => value[key] !== undefined).map(key => [key, structuredClone(value[key])]));
  const ticketEvidence = value => value && ({
    id: value.id, projectId: value.projectId, title: value.title, status: value.status, revision: value.revision,
    ...(value.externalPublish ? { externalPublish: Object.fromEntries(['connectionId', 'state', 'message']
      .filter(key => value.externalPublish[key] !== undefined).map(key => [key, value.externalPublish[key]])) } : {}),
    ...(value.externalLinks ? { externalLinks: value.externalLinks.map(link => Object.fromEntries([
      'connectionId', 'remoteId', 'syncState', 'fieldOwnership', 'remoteTitle', 'remoteDescription',
    ].filter(key => link[key] !== undefined).map(key => [key, structuredClone(link[key])]))) } : {}),
  });
  function exactWorkflowReply(command) {
    const value = state.ticketReplies.find(reply => reply.id === command?.requestId);
    if (!value || value.ticketId !== command.ticketId || value.connectionId !== command.connectionId ||
        value.body !== command.body || value.workflowRunId !== command.workflowRunId ||
        value.workflowInstance !== command.workflowInstance) return null;
    return value;
  }
  function workflowActivityEvidence(command, projectId) {
    if (!command || typeof command !== 'object') return null;
    if (command.action === 'workflowReplyEvidence') {
      const value = state.ticketReplies.find(reply => reply.id === command.requestId &&
        reply.ticketId === command.ticketId && reply.connectionId === command.connectionId &&
        ticket(reply.ticketId)?.projectId === projectId);
      return { outcome: !value ? 'unresolved' : ['queued', 'not-posted'].includes(value.status) ? 'resolved' : 'blocked',
        reply: replyEvidence(value) };
    }
    if (command.action === 'postExternalTicketReply') {
      const value = ticket(command.ticketId)?.projectId === projectId ? exactWorkflowReply(command) : null;
      const outcome = !value ? 'absent' : value.status === 'not-posted' ? 'not_applied' :
        value.status === 'queued' ? 'posted' : 'unknown';
      return { outcome, reply: replyEvidence(value) };
    }
    if (command.action === 'setExternalTicketStatus') {
      const value = state.ticketStatusChanges.find(change => change.id === command.requestId &&
        change.ticketId === command.ticketId && change.connectionId === command.connectionId &&
        change.status === command.status && change.evidenceReplyRequestId === command.evidenceReplyRequestId &&
        ticket(change.ticketId)?.projectId === projectId);
      const outcome = value?.state === 'applied' ? 'applied' : value?.state === 'rejected' ? 'rejected' :
        value?.state === 'outcome-unknown' ? 'unknown' : value?.state === 'pending' ? 'pending' : 'absent';
      return { outcome, statusChange: statusEvidence(value) };
    }
    if (command.action === 'createTicket') {
      if (command.projectId !== projectId) return { result: null, ticket: null };
      const receipt = workflowMutationReceiptFor(command);
      const ticketId = state.ticketRequests[command.requestId];
      const value = ticketId === undefined ? null : ticket(ticketId);
      const matchesRequest = value && value.projectId === command.projectId && value.title === command.title &&
        (command.description === undefined || value.description === command.description);
      const original = receipt?.result && receipt.result.projectId === projectId ? receipt.result : null;
      const target = original?.externalLinks?.some(link => link.connectionId === command.destination);
      const legacyTarget = matchesRequest && value.externalLinks?.some(link => link.connectionId === command.destination);
      const externalOutcome = original
        ? (!command.destination || command.destination === 'convoy' ? 'confirmed' :
          original.externalPublish?.state === 'outcome-unknown' ? 'unknown' : target ? 'confirmed' : 'unknown')
        : !matchesRequest ? 'absent' : !command.destination || command.destination === 'convoy' ? 'confirmed' :
          value.externalPublish?.state === 'outcome-unknown' ? 'unknown' : legacyTarget ? 'confirmed' : 'pending';
      return { result: original ? structuredClone(original) : null, hasReceipt: Boolean(original),
        ticket: matchesRequest ? ticketEvidence(value) : null, externalOutcome };
    }
    if (command.action === 'createRelatedTicket') {
      const receipt = workflowMutationReceiptFor(command);
      const ticketId = state.ticketRequests[command.requestId];
      const current = ticketId === undefined ? null : ticket(ticketId);
      const result = receipt?.result ?? current;
      const relation = result && state.ticketRelations.find(value => value.sourceTicketId === command.sourceTicketId &&
        value.targetTicketId === result.id && value.kind === command.kind &&
        ticket(value.sourceTicketId)?.projectId === projectId && ticket(value.targetTicketId)?.projectId === projectId);
      if (ticket(command.sourceTicketId)?.projectId !== projectId) return { result: null, relation: null };
      return { result: result ? structuredClone(result) : null, hasReceipt: Boolean(receipt?.result),
        relationOutcome: relation ? 'applied' : 'unknown' };
    }
    if (command.action === 'updateTicket' || command.action === 'setBoardPlacement') {
      const receipt = workflowMutationReceiptFor(command);
      const result = receipt?.result;
      const current = result?.id === undefined ? null : ticket(result.id);
      if (current?.projectId !== projectId) return { result: null, externalSyncConfirmed: false };
      let externalSyncConfirmed = false;
      if (command.action === 'updateTicket' && result?.externalLinks?.some(link => link.syncState === 'error')) {
        const failedLink = result.externalLinks.find(link => link.syncState === 'error');
        const currentLink = current?.externalLinks?.find(link => link.connectionId === failedLink.connectionId && link.remoteId === failedLink.remoteId);
        externalSyncConfirmed = Boolean(current && current.title === result.title && current.description === result.description &&
          currentLink?.syncState === 'linked' &&
          (currentLink.fieldOwnership?.title !== 'convoy' || currentLink.remoteTitle === result.title) &&
          (currentLink.fieldOwnership?.description !== 'convoy' || currentLink.remoteDescription === result.description));
      }
      return { result: result ? structuredClone(result) : null,
        externalSyncOutcome: !result?.externalLinks?.some(link => link.syncState === 'error') ? 'not-required' :
          externalSyncConfirmed ? 'confirmed' : 'pending' };
    }
    return null;
  }
  async function latestDeliveredWorkflowReply({ ticketId, connectionId, workflowRunId, projectId }) {
    const target = ticket(ticketId);
    if (target?.projectId !== projectId) return null;
    const source = activeConnection(connectionId);
    if (source.organizationId !== project(target.projectId).organizationId)
      throw new Error('Connection is not available to this project.');
    if (!target.externalLinks?.some(value => value.connectionId === connectionId) ||
        !source.capabilities?.threadRead || !externalTickets?.listComments) return null;
    // Delivery selection belongs to Work and uses a fresh canonical source
    // thread. Cached reply.deliveryStatus is only a projection and can lag.
    const thread = await syncThread(target, source);
    if (!thread) return null;
    const value = state.ticketReplies.filter(reply => reply.ticketId === ticketId && reply.connectionId === connectionId &&
      reply.workflowRunId === workflowRunId && reply.status === 'queued' &&
      thread.messages?.some(message => message.remoteId === reply.remoteId && message.body === reply.body &&
        message.direction === 'outbound' && message.deliveryStatus === 'delivered'))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    return value ? { requestId: value.id, ticketId: value.ticketId, connectionId: value.connectionId,
      workflowRunId: value.workflowRunId, remoteId: value.remoteId, deliveryStatus: 'delivered' } : null;
  }
  function workflowReplyConfirmation(command, projectId) {
    if (ticket(command.ticketId)?.projectId !== projectId) return null;
    const reply = exactWorkflowReply(command);
    if (!reply) return { state: 'unknown' };
    if (reply.status === 'not-posted') return { state: 'not_applied' };
    if (reply.status !== 'queued') return { state: 'waiting', effectApplied: false,
      output: { awaitingDelivery: true, replyRequestId: command.requestId,
        deliveryStatus: reply.deliveryStatus ?? 'pending', message: 'Reply delivery is not confirmed by Work.' } };
    const thread = state.ticketThreads.find(value => value.ticketId === command.ticketId && value.connectionId === command.connectionId);
    const message = thread?.messages?.find(value => value.remoteId === reply.remoteId && value.body === command.body && value.direction === 'outbound');
    if (message?.deliveryStatus === 'delivered') return { state: 'completed', output: structuredClone(reply) };
    return { state: 'waiting', effectApplied: Boolean(message), output: { awaitingDelivery: true,
      replyRequestId: command.requestId, deliveryStatus: reply.deliveryStatus ?? message?.deliveryStatus ?? 'pending',
      message: 'Approved reply sent; delivery is not confirmed. Continue to check delivery without resending.' },
      ...(message ? { evidence: { matchingOutbound: true, remoteId: reply.remoteId } } : {}) };
  }
  function workflowTargetTicket(ticketId, projectId) {
    const value = ticket(ticketId);
    return value && (projectId === undefined || value.projectId === projectId)
      ? { id: value.id, projectId: value.projectId, revision: value.revision } : null;
  }
  const relationKind = value => {
    const kind = text(value ?? 'related', 'Relation kind', 80);
    if (!/^[\w-]+$/.test(kind)) throw new Error('Relation kind must use letters, numbers, hyphens or underscores.');
    return kind;
  };
  const sourceTicket = (id, revision) => {
    const value = ticket(id);
    if (!value) throw new Error('Source ticket not found.');
    if (value.revision !== revision) throw new Error('Source ticket changed somewhere else. Reload before linking.');
    return value;
  };
  const linkTickets = (source, target, kind, bumpRevision = true) => {
    if (source.id === target.id || source.projectId !== target.projectId) throw new Error('Related tickets must be distinct and belong to the same project.');
    const existing = state.ticketRelations.find(value => value.sourceTicketId === source.id && value.targetTicketId === target.id && value.kind === kind);
    if (existing) return existing;
    const value = { id: randomUUID(), sourceTicketId: source.id, targetTicketId: target.id, kind, createdAt: new Date().toISOString() };
    state.ticketRelations.push(value);
    if (bumpRevision) source.revision++;
    return value;
  };
  const connection = id => {
    const value = state.ticketConnections.find(item => item.id === id);
    if (!value) throw new Error('Ticket connection not found.');
    return value;
  };
  const activeConnection = id => {
    const value = connection(id);
    if (!value.enabled) throw new Error('Ticket connection is disabled.');
    return value;
  };
  const normalizedRemote = item => item?.remoteId ? item : item && ({ remoteId: item.id, remoteKey: item.identifier, url: item.url, title: item.title, description: item.description ?? '', sourceScope: item.team?.id, fieldOwnership: { title: 'external', description: 'external' } });
  const normalizedRemotePage = remote => {
    const identities = new Set();
    return remote.map(item => {
      const normalized = normalizedRemote(item);
      if (!normalized?.remoteId || !normalized.remoteKey || !normalized.title) throw new Error('Ticket source returned an incomplete issue.');
      if (identities.has(normalized.remoteId)) throw new Error(`Ticket source returned duplicate remote identity: ${normalized.remoteId}.`);
      identities.add(normalized.remoteId);
      return normalized;
    });
  };
  const link = (source, remote) => {
    if (typeof remote.remoteId !== 'string' || !remote.remoteId || typeof remote.remoteKey !== 'string' || !remote.remoteKey) throw new Error('External issue identity is incomplete.');
    const fallbackUrl = source.provider === 'linear' ? `https://linear.app/issue/${encodeURIComponent(remote.remoteKey)}`
      : source.provider === 'clickup' ? `https://app.clickup.com/t/${encodeURIComponent(remote.remoteId)}`
      : source.provider === 'github-issues' ? `https://github.com/${source.repository}/issues/${encodeURIComponent(remote.remoteId)}` : source.manifest?.connection?.baseUrl;
    const url = new URL(remote.url ?? fallbackUrl);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('External issue URL is invalid.');
    if (source.provider === 'linear' && url.hostname !== 'linear.app') throw new Error('Linear issue URL is invalid.');
    if (source.provider === 'github-issues' && (url.protocol !== 'https:' || url.hostname !== 'github.com')) throw new Error('GitHub issue URL is invalid.');
    if (source.provider === 'clickup' && (url.protocol !== 'https:' || !/(^|\.)clickup\.com$/.test(url.hostname))) throw new Error('ClickUp task URL is invalid.');
    return { connectionId: source.id, provider: source.provider, remoteId: remote.remoteId,
      remoteKey: remote.remoteKey, url: url.href, syncState: 'linked', ...(remote.remoteVersion ? { remoteVersion: remote.remoteVersion } : {}) };
  };
  const attachmentOwner = t => ({
    id: `ticket-${t.id}`,
    contextFiles: Object.fromEntries((t.attachments ?? []).map(file => [file.id, file])),
  });
  const customFields = input => {
    if (input === undefined) return {};
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length > 50) throw new Error('Custom fields must be an object with at most 50 entries.');
    const result = {};
    for (const [key, value] of Object.entries(input)) {
      if (!/^[\w-]{1,80}$/.test(key) || typeof value === 'object' && value !== null || typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') throw new Error('Custom field names or values are invalid.');
      if (typeof value === 'string' && value.length > 4000) throw new Error('Custom field text is too long.');
      result[key] = value;
    }
    return result;
  };
  function fields(input) {
    const value = { title: text(input.title, 'Title', 200), description: text(input.description ?? '', 'Description', 12000, true), status: text(input.status ?? 'Backlog', 'Status', 80), label: text(input.label ?? 'Core', 'Label', 80), agent: text(input.agent ?? 'Unassigned', 'Agent', 80), priority: input.priority ?? 'Medium', customFields: customFields(input.customFields) };
    if (!['Low', 'Medium', 'High'].includes(value.priority)) throw new Error('Invalid status or priority.'); return value;
  }
  for (const seed of execution.legacyTicketSeeds()) if (!ticket(seed.id)) state.tickets.push({ id: seed.id, projectId: state.projects[0].id, ...fields({ agent: 'Convoy', ...seed }), revision: 1, source: 'session-migration', placement: { mode: 'inherit' }, executionProfile: 'inherit', createdAt: seed.createdAt });
  if (state.ticketStatusMigrationVersion === undefined) {
    // Preserve the old phase projection once while migrating. Thereafter workflow
    // runs and ticket status are independent; snapshot never projects boardPhase.
    for (const t of state.tickets) {
      const status = execution.migratedStatus(t);
      if (status && phases.includes(status)) t.status = status;
    }
    state.ticketStatusMigrationVersion = 1;
  }
  function statusWriteTarget(t, status) {
    const owners = t.externalLinks?.filter(value => value.fieldOwnership?.status === 'external') ?? [];
    if (owners.length !== 1) throw new Error('Ticket status needs exactly one external owner.');
    const source = activeConnection(owners[0].connectionId);
    if (!source.capabilities?.statusWrite) throw new Error("This ticket's status is owned by the external source, which does not support status writes.");
    const target = statusTarget(source, status);
    if (target === undefined) throw new Error(`${source.name} has no status matched to ${status}.`);
    return { connectionId: source.id, status: target };
  }
  async function writeTicketStatus(t, status, command) {
    const target = statusWriteTarget(t, status);
    return changeExternalStatus({ ...command, ...target, ticketId: t.id, expectedStatus: status,
      requestId: `status-${createHash('sha256').update(JSON.stringify([t.id, command.revision, status])).digest('hex')}` });
  }
  async function changeExternalStatus(c) {
    const requestId = text(c.requestId, 'Request ID', 100);
    if (!/^[\w-]+$/.test(requestId)) throw new Error('Invalid request ID.');
    const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
    const source = activeConnection(c.connectionId);
    if (source.organizationId !== project(t.projectId).organizationId || !source.capabilities?.statusWrite)
      throw new Error('Ticket source cannot change status.');
    const link = t.externalLinks?.find(value => value.connectionId === source.id);
    if (!link || (link.fieldOwnership?.status ?? 'external') !== 'external') throw new Error('External source does not own this ticket status.');
    const rawStatus = text(c.status, 'Source status', 80);
    const remoteVersion = text(link.remoteVersion, 'Remote version', 500);
    const expectedStatus = c.expectedStatus ?? mappedStatus(source, rawStatus);
    if (expectedStatus !== undefined) boards.validateTicketUpdate(t, { status: expectedStatus });
    const unresolved = state.ticketStatusChanges.find(value => value.ticketId === t.id && value.connectionId === source.id && value.id !== requestId && ['pending', 'outcome-unknown'].includes(value.state));
    if (unresolved) throw new Error('A source status change is awaiting confirmation. Refresh before changing status again.');
    const previous = state.ticketStatusChanges.find(value => value.id === requestId);
    if (previous && (previous.ticketId !== t.id || previous.connectionId !== source.id || previous.status !== rawStatus || previous.evidenceReplyRequestId !== c.evidenceReplyRequestId))
      throw new Error('Request ID belongs to a different status change.');
    if (previous?.state === 'applied') return previous;
    if (previous?.state === 'rejected') throw new Error('Status change was rejected by the source. Refresh the ticket.');
    let evidenceMessageId;
    if (c.evidenceReplyRequestId) {
      const reply = state.ticketReplies.find(value => value.id === c.evidenceReplyRequestId && value.ticketId === t.id && value.connectionId === source.id && value.status === 'queued');
      if (!reply?.remoteId) throw new Error('Reply evidence is missing.');
      const thread = await syncThread(t, source);
      const message = thread.messages.find(value => value.remoteId === reply.remoteId && value.body === reply.body &&
        value.direction === 'outbound' && value.deliveryStatus === 'delivered');
      if (!message) throw new Error('Reply is not confirmed delivered by the source.');
      evidenceMessageId = message.remoteId;
    }
    const change = previous ?? { id: requestId, ticketId: t.id, connectionId: source.id, status: rawStatus,
      evidenceReplyRequestId: c.evidenceReplyRequestId, remoteVersion, state: 'pending', createdAt: new Date().toISOString() };
    if (!previous) { state.ticketStatusChanges.push(change); await save(); }
    try {
      const result = await externalTickets.setStatus(source, link.remoteId, {
        status: rawStatus, remoteVersion: change.remoteVersion, evidenceMessageId, requestId,
      });
      // A column that targets the resulting source status keeps the card there (GitHub's Open covers several).
      if (agreesWith(source, c.expectedStatus, result.rawStatus)) result.status = c.expectedStatus;
      if (c.expectedStatus !== undefined && result.status !== c.expectedStatus) throw new Error('Ticket source did not confirm the requested status.');
      if (result.status === undefined) throw new Error('Ticket source did not map the resulting status.');
      boards.validateTicketUpdate(t, { status: result.status });
      recordColumnFacts(t, { ...t, status: result.status, revision: t.revision + 1 }, c);
      t.status = result.status; t.revision++;
      link.remoteStatus = result.rawStatus; link.mappedStatus = result.status;
      link.remoteVersion = result.remoteVersion; link.syncState = 'linked'; delete link.message;
      change.state = 'applied'; change.resultRemoteVersion = result.remoteVersion;
      execution.syncTicket(t); await save(); return change;
    } catch (error) {
      change.state = [409, 422].includes(error.status) ? 'rejected' : 'outcome-unknown';
      change.message = error.message;
      await save(); throw error;
    }
  }
  const boards = createBoards({ state, save, projects: state.projects, ticket, referencedColumn, referencedBoard, writeStatus: writeTicketStatus });
  const syncingBindings = new Set();
  function recordColumnFacts(before, after, command = {}) {
    for (const transition of boards.columnTransitions(before, after)) {
      const key = `column:${after.id}:${after.revision}:${transition.boardId}`;
      if (!state.workFacts.some(f => f.key === key)) state.workFacts.push({ id:key, key, sourceEventId: key,
        event:'ticket_moved', projectId:after.projectId, ticketId:after.id, ...transition,
        payload: { ticketId: after.id, status: after.status, workType: after.workType ?? 'task',
          boardId: transition.boardId, ...(transition.fromColumnId !== undefined ? { fromColumnId: transition.fromColumnId } : {}),
          ...(transition.toColumnId !== undefined ? { toColumnId: transition.toColumnId } : {}) },
        ...(command.workflowRunId ? { causation: { runId: command.workflowRunId, instance: command.workflowInstance } } : {}), status:'pending' });
    }
  }
  // A repeated create returns the ticket it made before. Its creation was already announced, and
  // announcing it again with the ticket's current status conflicts with the first and blocks every later event.
  const replayedCreations = new WeakSet();
  async function recordWorkflowCommandEvent(command, result) {
    if (replayedCreations.has(command)) return;
    let eventNames = [];
    if (command.action === 'createTicket' || command.action === 'createRelatedTicket') eventNames = ['ticket_created'];
    else if (command.action === 'updateTicket') eventNames = ['ticket_updated'];
    else if (command.action === 'setBoardPlacement')
      eventNames = ['board_placement_changed', ...(result?.fromColumnId !== result?.toColumnId ? ['ticket_moved'] : [])];
    if (!eventNames.length) return;
    const id = result?.id ?? result?.ticketId ?? command.ticketId ?? command.taskId;
    const value = ticket(id);
    if (!value) return;
    // Source confirmation already persists the field transition before returning
    // to the board command. Do not emit a second move for the same board.
    if (state.workFacts.some(fact => fact.key === `column:${value.id}:${result?.revision ?? value.revision}:${command.boardId}` && fact.event === 'ticket_moved'))
      eventNames = eventNames.filter(event => event !== 'ticket_moved');
    const actionKey = command.idempotencyKey ?? command.requestId ?? `${command.action}:${value.id}:${result?.revision ?? value.revision}`;
    for (const event of eventNames) {
      const key = `command:${event}:${actionKey}`;
      if (state.workFacts.some(fact => fact.key === key)) continue;
      state.workFacts.push({ id: key, key, sourceEventId: `${event}:${actionKey}`, event, projectId: value.projectId,
        ticketId: value.id, ...(command.boardId ? { boardId: command.boardId } : {}),
        ...(result?.fromColumnId !== undefined ? { fromColumnId: result.fromColumnId } : {}),
        ...(result?.toColumnId !== undefined ? { toColumnId: result.toColumnId } : {}),
        payload: { ticketId: value.id, status: value.status, workType: value.workType ?? 'task',
          ...(command.boardId ? { boardId: command.boardId } : {}),
          ...(result?.fromColumnId !== undefined ? { fromColumnId: result.fromColumnId } : {}),
          ...(result?.toColumnId !== undefined ? { toColumnId: result.toColumnId } : {}) },
        ...(command.workflowRunId ? { causation: { runId: command.workflowRunId, instance: command.workflowInstance } } : {}),
        status: 'pending' });
    }
    await save();
  }
  function pendingWorkflowEvents(limit = 500) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Invalid Work event page size.');
    const rows = [
      ...(state.workFacts ?? []).filter(fact => fact.status === 'pending').map(fact => ({ kind: 'work', fact })),
      ...(state.ticketImportFacts ?? []).filter(fact => fact.status === 'pending').map(fact => ({ kind: 'import', fact })),
    ].slice(0, limit);
    return rows.flatMap(({ kind, fact }) => {
      const current = ticket(fact.ticketId);
      if (!current) return [];
      const projectValue = state.projects.find(value => value.id === current.projectId);
      return [{ kind, key: fact.key, organizationId: projectValue?.organizationId ?? 'personal',
        projectId: current.projectId, event: fact.event, sourceId: `work.${current.projectId}`,
        sourceEventId: fact.sourceEventId ?? fact.key,
        payload: fact.payload ? structuredClone(fact.payload) : { ticketId: current.id, status: current.status, workType: current.workType ?? 'task',
          ...(fact.boardId ? { boardId: fact.boardId } : {}),
          ...(fact.fromColumnId !== undefined ? { fromColumnId: fact.fromColumnId } : {}),
          ...(fact.toColumnId !== undefined ? { toColumnId: fact.toColumnId } : {}),
          ...(fact.bindingId ? { bindingId: fact.bindingId } : {}),
          ...(fact.messageId ? { messageId: fact.messageId } : {}) },
        ...(fact.causation ? { causation: structuredClone(fact.causation) } : {}) }];
    });
  }
  async function acknowledgeWorkflowEvent(kind, key) {
    if (typeof key !== 'string' || key.length > 500) throw new Error('Invalid Work event identity.');
    const collection = kind === 'import' ? state.ticketImportFacts : kind === 'work' ? state.workFacts : null;
    if (!collection) throw new Error('Invalid Work event outbox owner.');
    const fact = collection.find(value => value.key === key);
    if (!fact) return false;
    fact.status = 'observed';
    await save();
    if (kind === 'import') state.ticketImportFacts = state.ticketImportFacts.filter(value => value.status !== 'observed');
    else state.workFacts = state.workFacts.filter(value => value.status !== 'observed');
    await save();
    return true;
  }
  /** Sub-issues keep their place: each linked ticket sits under the ticket linked to its remote parent. */
  function linkSourceParents(source) {
    const linked = new Map();
    for (const t of state.tickets) for (const value of t.externalLinks ?? []) if (value.connectionId === source.id) linked.set(value.remoteId, { t, value });
    for (const { t, value } of linked.values()) {
      if (value.parentRemoteId === undefined) continue;
      if (workTypes.topLevel(t.projectId, t.workType ?? 'task')) {
        // A type mapped to top level (an Epic) leaves the parent its source gave it.
        if (t.parentId !== undefined && ticket(t.parentId)?.externalLinks?.some(v => v.connectionId === source.id)) delete t.parentId;
        continue;
      }
      const parent = value.parentRemoteId === null ? null : linked.get(value.parentRemoteId)?.t;
      if (value.parentRemoteId !== null && (!parent || parent.projectId !== t.projectId)) continue;
      let loop = false;
      for (let at = parent; at && !loop; at = at.parentId !== undefined ? ticket(at.parentId) : null) loop = at.id === t.id;
      if (loop) continue;
      if (parent) t.parentId = parent.id;
      else if (t.parentId !== undefined && ticket(t.parentId)?.externalLinks?.some(v => v.connectionId === source.id)) delete t.parentId;
    }
  }
  /** Match a source's statuses to the project's columns and its types to work types before importing, keeping choices already made. */
  async function matchSourceStatuses(source, projectId) {
    const remote = await externalTickets?.listStatuses?.(source);
    if (remote) Object.assign(source, matchStatuses(remote, projectStatuses(state, projectId), source));
    const types = await externalTickets?.listTypes?.(source);
    if (types) Object.assign(source, matchTypes(source, types, workTypes.list(projectId)));
    if (remote || types) await save();
  }
  /** A ticket that stands for a remote container (a Linear Project, a ClickUp List) its issues sit under. */
  function planContainer(source, projectId, container, planned) {
    const linked = state.tickets.find(t => t.externalLinks?.some(v => v.connectionId === source.id && v.remoteId === container.remoteId))
      ?? planned.find(change => change.next.externalLinks.some(v => v.connectionId === source.id && v.remoteId === container.remoteId))?.next;
    if (linked) {
      const change = planned.find(value => value.next === linked);
      if (linked.title !== container.name && !change) planned.push({ old: linked, next: { ...linked, title: text(container.name, 'Title', 200), revision: linked.revision + 1 }, changed: true });
      return;
    }
    const id = Math.max(0, ...state.tickets.map(t => Number(t.id)), ...planned.map(v => Number(v.next.id)), ...execution.reservedTicketIds()) + 1;
    const containerLink = { connectionId: source.id, provider: source.provider, remoteId: container.remoteId, remoteKey: container.name, url: new URL(container.url).href,
      syncState: 'linked', container: true, remoteTitle: container.name, remoteDescription: '', fieldOwnership: { title: 'external', description: 'convoy', status: 'convoy', priority: 'convoy' } };
    planned.push({ next: { id, projectId, ...fields({ title: container.name }), revision: 1, origin: 'external', workType: container.workType, externalLinks: [containerLink], placement: { mode: 'inherit' }, executionProfile: 'inherit', createdAt: new Date().toISOString() } });
  }
  async function importPage(c, source, remote, binding, runId, nextCursor) {
    const planned = []; let imported = 0; let updated = 0;
    for (const normalized of remote) {
      const existing = state.tickets.find(t => t.externalLinks?.some(value => value.connectionId === source.id && value.remoteId === normalized.remoteId));
      if (existing && existing.projectId !== c.projectId) throw new Error('External issue is already linked to another project.');
      const workType = mappedType(source, normalized) ?? existing?.workType ?? binding?.workType;
      const container = normalized.parentRemoteId === null || normalized.parentRemoteId === undefined ? mappedContainer(source, normalized) : undefined;
      if (container) planContainer(source, c.projectId, container, planned);
      const ownership = normalized.fieldOwnership ?? { title: 'external', description: 'external' };
      const parentRemoteId = container ? container.remoteId : normalized.parentRemoteId;
      const remoteLink = { ...link(source, normalized), ...(parentRemoteId !== undefined ? { parentRemoteId } : {}), remoteTitle: normalized.title, remoteDescription: normalized.description ?? '', ...(normalized.status !== undefined ? { remoteStatus: normalized.rawStatus ?? normalized.status, mappedStatus: normalized.status } : {}), ...(normalized.priority !== undefined ? { remotePriority: normalized.rawPriority ?? normalized.priority, mappedPriority: normalized.priority } : {}), fieldOwnership: ownership };
      if (existing) {
        const previous = existing.externalLinks.find(value => value.connectionId === source.id && value.remoteId === normalized.remoteId);
        // A source that starts owning status (Linear once its states are matched) takes over from Convoy's value.
        const takesStatus = ownership.status === 'external' && !previous.fieldOwnership?.status && normalized.status !== undefined;
        remoteLink.fieldOwnership = { ...(takesStatus ? { status: 'external' } : {}), ...(previous.fieldOwnership ?? ownership) };
        if (previous.diagnostics !== undefined) remoteLink.diagnostics = previous.diagnostics;
        if (previous.diagnosticsVersion !== undefined) remoteLink.diagnosticsVersion = previous.diagnosticsVersion;
        const titleChanged = previous.remoteTitle !== normalized.title;
        const descriptionChanged = previous.remoteDescription !== (normalized.description ?? '');
        const previousStatus = previous.mappedStatus ?? previous.remoteStatus;
        // A card in a column that targets the source status already agrees with it and stays put.
        const agrees = agreesWith(source, takesStatus ? existing.status : previousStatus, normalized.rawStatus);
        if (agrees) remoteLink.mappedStatus = takesStatus ? existing.status : previousStatus;
        const previousPriority = previous.mappedPriority ?? previous.remotePriority;
        const statusChanged = normalized.status !== undefined && !agrees && (takesStatus ? existing.status !== normalized.status : previousStatus !== undefined && previousStatus !== normalized.status);
        const priorityChanged = normalized.priority !== undefined && previousPriority !== undefined && previousPriority !== normalized.priority;
        const typeChanged = workType !== undefined && existing.workType !== workType;
        const changed = titleChanged || descriptionChanged || statusChanged || priorityChanged || typeChanged || previous.remoteVersion !== normalized.remoteVersion;
        const ownedByExternal = field => (remoteLink.fieldOwnership[field] ?? 'external') === 'external';
        const conflict = titleChanged && ownedByExternal('title') && existing.title !== previous.remoteTitle
          || descriptionChanged && ownedByExternal('description') && existing.description !== previous.remoteDescription
          || statusChanged && !takesStatus && ownedByExternal('status') && previousStatus !== undefined && existing.status !== previousStatus
          || priorityChanged && ownedByExternal('priority') && previousPriority !== undefined && existing.priority !== previousPriority;
        const next = { ...existing, ...(workType ? { workType } : {}), externalLinks: existing.externalLinks.map(value => value === previous ? remoteLink : value) };
        if (changed && conflict) {
          remoteLink.syncState = 'error'; remoteLink.message = 'Local and external content changed. Review this ticket.';
        } else if (changed) {
          if (titleChanged && ownedByExternal('title')) next.title = normalized.title;
          if (descriptionChanged && ownedByExternal('description')) next.description = normalized.description ?? '';
          if (statusChanged && ownedByExternal('status')) next.status = normalized.status;
          if (priorityChanged && ownedByExternal('priority')) next.priority = normalized.priority;
          next.revision++; updated++;
        }
        planned.push({ old: existing, next, changed: changed && !conflict });
      } else {
        const id = Math.max(0, ...state.tickets.map(t => Number(t.id)), ...planned.map(v => Number(v.next.id)), ...execution.reservedTicketIds()) + 1;
        const next = { id, projectId: c.projectId, ...fields({ title: normalized.title, description: normalized.description ?? '', status: normalized.status, priority: normalized.priority }), revision: 1, origin: 'external', ...(workType ? { workType } : {}), externalLinks: [remoteLink], placement: { mode: 'inherit' }, executionProfile: 'inherit', createdAt: new Date().toISOString() };
        planned.push({ next }); imported++;
      }
    }
    const provisionalMemberships = binding ? planned.filter(change =>
      !state.ticketImportMemberships.some(value => value.bindingId === binding.id && value.ticketId === change.next.id))
      .map(change => ({ id: `${binding.id}:${change.next.id}`, bindingId: binding.id, ticketId: change.next.id, seenRunId: runId })) : [];
    state.ticketImportMemberships.push(...provisionalMemberships);
    try { boards.validateTicketBatch(planned); }
    catch (error) {
      if (provisionalMemberships.length) {
        const provisionalIds = new Set(provisionalMemberships.map(value => value.id));
        state.ticketImportMemberships = state.ticketImportMemberships.filter(value => !provisionalIds.has(value.id));
      }
      throw error;
    }
    for (const change of planned) {
      if (change.old) recordColumnFacts(change.old, change.next);
      if (change.old) Object.assign(change.old, change.next);
      else state.tickets.push(change.next);
    }
    linkSourceParents(source);
    if (binding) {
      for (const change of planned) {
        const membership = state.ticketImportMemberships.find(value => value.bindingId === binding.id && value.ticketId === change.next.id);
        if (membership) membership.seenRunId = runId;
        else state.ticketImportMemberships.push({ id: `${binding.id}:${change.next.id}`, bindingId: binding.id, ticketId: change.next.id, seenRunId: runId });
      }
      if (nextCursor === undefined) {
        state.ticketImportMemberships = state.ticketImportMemberships.filter(value => value.bindingId !== binding.id || value.seenRunId === runId);
        delete binding.cursor; delete binding.runId;
        binding.lastSyncedAt = new Date().toISOString();
      } else {
        binding.cursor = nextCursor; binding.runId = runId;
      }
      delete binding.lastError;
      binding.revision++;
    }
    if (binding) for (const change of planned) {
      const remoteLink = change.next.externalLinks.find(value => value.connectionId === source.id);
      const event = change.old ? change.changed ? 'ticket_source_updated' : null : 'ticket_imported';
      if (!event) continue;
      const key = `${binding.id}:${change.next.id}:${event}:${remoteLink.remoteVersion}`;
      if (!state.ticketImportFacts.some(value => value.key === key)) state.ticketImportFacts.push({
        id: key, key, event, projectId: binding.projectId, bindingId: binding.id,
        ticketId: change.next.id, payload: { ticketId: change.next.id, status: change.next.status,
          workType: change.next.workType ?? 'task', bindingId: binding.id },
        status: source.capabilities?.threadRead ? 'awaiting_thread' : 'pending',
      });
    }
    await save(); return { imported, updated };
  }
  // Diagnostics come only from the source's detail read, so they are fetched
  // once per remote version rather than on every list page. A read without
  // them is not recorded, so tickets pick them up once the source serves them,
  // including links an earlier version marked as read with nothing stored.
  async function syncDiagnostics(t, source) {
    const link = t.externalLinks?.find(value => value.connectionId === source.id);
    if (!link || !source.manifest?.mapping?.diagnostics || link.diagnostics && link.diagnosticsVersion === link.remoteVersion) return;
    const remote = await externalTickets.getIssue(source, link.remoteId);
    if (remote?.remoteId !== link.remoteId) throw new Error('Ticket source returned a different ticket.');
    if (!remote.diagnostics) return;
    link.diagnostics = remote.diagnostics;
    link.diagnosticsVersion = remote.remoteVersion;
    await save();
  }
  async function syncThread(t, source) {
    const link = t.externalLinks?.find(value => value.connectionId === source.id);
    if (!link) throw new Error('Ticket is not linked to this source.');
    if (!source.capabilities?.threadRead) throw new Error('This ticket source does not provide a thread.');
    const messages = await externalTickets.listComments(source, link.remoteId);
    if (!Array.isArray(messages) || messages.length > 500)
      throw new Error('Ticket source returned an invalid thread.');
    const normalizedMessages = messages.map(value => ({
      ...value,
      direction: ['inbound', 'outbound'].includes(value.direction) ? value.direction : 'unknown',
    }));
    if (normalizedMessages.some(value => !value.remoteId || !value.body || !value.authorRole || !value.createdAt))
      throw new Error('Ticket source returned an invalid thread.');
    const ids = normalizedMessages.map(value => value.remoteId);
    if (new Set(ids).size !== ids.length) throw new Error('Ticket source returned duplicate message IDs.');
    const id = `${source.id}:${t.id}`;
    const previous = state.ticketThreads.find(value => value.id === id);
    const seen = new Set(previous?.messages.map(value => value.remoteId) ?? []);
    if (previous && [...seen].some(remoteId => !ids.includes(remoteId)))
      throw new Error('Ticket source returned an incomplete thread; earlier messages are missing.');
    const record = { id, ticketId: t.id, connectionId: source.id, messages: structuredClone(normalizedMessages),
      revision: (previous?.revision ?? 0) + 1, syncedAt: new Date().toISOString() };
    if (previous) Object.assign(previous, record);
    else state.ticketThreads.push(record);
    for (const reply of state.ticketReplies) {
      if (reply.ticketId !== t.id || reply.connectionId !== source.id || reply.status !== 'queued' || !reply.remoteId) continue;
      const message = normalizedMessages.find(value => value.remoteId === reply.remoteId && value.body === reply.body &&
        value.direction === 'outbound');
      if (message?.deliveryStatus) reply.deliveryStatus = message.deliveryStatus;
    }
    if (previous) for (const message of normalizedMessages) {
      if (seen.has(message.remoteId) || message.direction !== 'inbound') continue;
      const key = `${id}:ticket_message_received:${message.remoteId}`;
      if (!state.ticketImportFacts.some(value => value.key === key)) state.ticketImportFacts.push({
        id: key, key, event: 'ticket_message_received', projectId: t.projectId,
        bindingId: state.ticketImportBindings.find(value => value.connectionId === source.id && value.projectId === t.projectId)?.id,
        ticketId: t.id, messageId: message.remoteId, payload: { ticketId: t.id, status: t.status,
          workType: t.workType ?? 'task', messageId: message.remoteId,
          ...(state.ticketImportBindings.find(value => value.connectionId === source.id && value.projectId === t.projectId)?.id
            ? { bindingId: state.ticketImportBindings.find(value => value.connectionId === source.id && value.projectId === t.projectId).id } : {}) }, status: 'pending',
      });
    }
    for (const fact of state.ticketImportFacts)
      if (fact.ticketId === t.id && fact.status === 'awaiting_thread' && fact.bindingId &&
          state.ticketImportBindings.some(value => value.id === fact.bindingId && value.connectionId === source.id))
        fact.status = 'pending';
    await save();
    return record;
  }
  async function publish(t, source, requestId) {
    if (!externalTickets) throw new Error('External ticket adapter is unavailable.');
    if (source.capabilities?.create === false) throw new Error('This ticket source is read-only.');
    if (t.externalLinks?.some(item => item.connectionId === source.id)) return t;
    if (t.externalLinks?.length) throw new Error('This ticket is already linked to an external issue.');
    if (t.externalPublish) throw new Error('Check whether the earlier attempt created the issue before publishing again.');
    externalTickets.assertReady?.(source);
    t.externalPublish = { connectionId: source.id, requestId, state: 'pending' };
    await save();
    try {
      const remote = await externalTickets.createIssue(source, t);
      t.externalLinks = [...(t.externalLinks ?? []), { ...link(source, remote), remoteTitle: t.title, remoteDescription: t.description, fieldOwnership: { title: 'convoy', description: 'convoy' } }];
      delete t.externalPublish;
    } catch (error) {
      t.externalPublish = { connectionId: source.id, requestId, state: 'outcome-unknown', message: error.message };
    }
    t.revision++;
    await save();
    return t;
  }
  async function pushContent(t, externalLink) {
    const source = activeConnection(externalLink.connectionId);
    if (source.capabilities?.update === false) throw new Error('This ticket source is read-only.');
    if (!externalTickets?.updateIssue) throw new Error('External ticket update adapter is unavailable.');
    if (externalLink.fieldOwnership?.title !== 'convoy' || externalLink.fieldOwnership?.description !== 'convoy') throw new Error('This ticket has external-owned content.');
    externalLink.syncState = 'error';
    externalLink.message = 'Update pending; check the source before retrying.';
    await save();
    try {
      const remote = await externalTickets.updateIssue(source, externalLink.remoteId, { title: t.title, description: t.description });
      externalLink.remoteTitle = remote.title;
      externalLink.remoteDescription = remote.description ?? '';
      externalLink.syncState = 'linked';
      delete externalLink.message;
    } catch (error) {
      externalLink.message = error.message;
    }
    t.revision++;
    await save();
    return t;
  }
  function assertEditable(t, queuedPlacement = false) { execution.assertEditable(t, queuedPlacement); }
  return {
    project, ticket, assertEditable, boards,
    /** Distinct people assigned to tickets, by project, so boards can show their names. */
    /** People shown by name without an open ticket: assignees, and whoever wrote a mention. */
    namedUsers() {
      const seen = new Map();
      const add = (projectId, userId) => seen.set(`${projectId}\u0000${userId}`, { projectId, userId });
      for (const t of state.tickets) if (t.assignee?.kind === 'user') add(t.projectId, t.assignee.id);
      for (const mention of state.mentions ?? []) {
        const projectId = ticket(mention.ticketId)?.projectId;
        if (projectId && mention.by.kind === 'user') add(projectId, mention.by.id);
      }
      return [...seen.values()];
    },
    matchesWorkflowWait({ ticketId, activeTicketId, ticketSource = 'active_ticket', relationKind, status, acceptedStatus }) {
      const current = ticket(ticketId);
      if (!current || status !== undefined && acceptedStatus !== status) return false;
      if (ticketSource === 'related_ticket') return state.ticketRelations?.some(link =>
        String(link.sourceTicketId) === String(activeTicketId) && String(link.targetTicketId) === String(current.id) &&
        (relationKind === undefined || link.kind === relationKind)) ?? false;
      return ticketSource === 'active_ticket' && activeTicketId !== null && activeTicketId !== undefined &&
        String(activeTicketId) === String(current.id);
    },
    ticketContext(ticketId) {
      const thread = state.ticketThreads.find(value => value.ticketId === ticketId);
      const relatedTickets = (state.ticketRelations ?? [])
        .filter(value => value.sourceTicketId === ticketId || value.targetTicketId === ticketId)
        .map(value => ({ relation: value, ticket: state.tickets.find(ticket => ticket.id === (value.sourceTicketId === ticketId ? value.targetTicketId : value.sourceTicketId)) }))
        .filter(value => value.ticket)
        .map(value => ({ id: value.ticket.id, title: value.ticket.title, status: value.ticket.status, kind: value.relation.kind }));
      // Where the ticket sits: its parent and its direct sub-tasks.
      const current = ticket(ticketId); const brief = value => value && { id: value.id, title: value.title, status: value.status };
      const parent = current?.parentId !== undefined ? brief(ticket(current.parentId)) ?? null : null;
      const subTasks = state.tickets.filter(value => value.parentId === ticketId).slice(0, 50).map(brief);
      const diagnostics = current?.externalLinks?.find(value => Object.keys(value.diagnostics ?? {}).length)?.diagnostics;
      return { parent, subTasks, ...(diagnostics ? { diagnostics } : {}), thread: thread ? { syncedAt: thread.syncedAt, totalMessages: thread.messages.length,
        messages: thread.messages.slice(-20).map(value => ({ ...value, body: value.body.slice(0, 1500) })) } : null,
      relatedTickets };
    },
    async readAttachment(ticketId, attachmentId) {
      const t = ticket(ticketId); if (!t) throw new Error('Ticket not found.');
      return contextFiles.read(attachmentOwner(t), attachmentId);
    },
    async command(c) {
      if (c.action === 'saveTicketConnection') {
        const old = c.id ? connection(c.id) : null;
        if (old && c.revision !== old.revision) throw new Error('Ticket connection changed somewhere else.');
        if (old && old.organizationId !== c.organizationId) throw new Error('Connection organization cannot change.');
        if (old && old.provider !== c.provider) throw new Error('Connection provider cannot change.');
        if (!['linear', 'clickup', 'github-issues', 'custom-http'].includes(c.provider)) throw new Error('Ticket connection provider is unsupported.');
        const linked = old && state.tickets.some(t => t.externalLinks?.some(value => value.connectionId === old.id));
        const scope = sourceScope(c);
        if (linked && JSON.stringify([old.scope?.kind, old.scope?.id]) !== JSON.stringify([scope?.kind, scope?.id])) throw new Error('A connection with linked tickets cannot point somewhere else. Add another connection instead.');
        if (c.provider === 'github-issues') {
          if (old && old.repository !== c.repository && linked) throw new Error('A connection with linked tickets cannot change GitHub repositories.');
          if (typeof c.repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(c.repository)) throw new Error('GitHub repository must look like owner/name.');
          if (!/^CONVOY_GITHUB_TOKEN_[A-Z0-9_]{1,60}$/.test(c.credentialEnv)) throw new Error('Credential environment variable must start with CONVOY_GITHUB_TOKEN_.');
          if (c.projectNumber !== undefined && c.projectNumber !== null && !(Number.isInteger(c.projectNumber) && c.projectNumber > 0)) throw new Error('GitHub project number must be the number from the project\'s URL.');
        }
        if (c.provider === 'clickup') {
          if (old && old.listId !== c.listId && linked) throw new Error('A connection with linked tickets cannot change ClickUp lists.');
          if (typeof c.listId !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(c.listId)) throw new Error('ClickUp list ID must be the ID from the list\'s URL.');
          credentialName(c.provider, c.credentialEnv);
        }
        if (c.provider === 'linear') {
          if (old && old.teamId !== c.teamId && state.tickets.some(t => t.externalLinks?.some(value => value.connectionId === old.id))) throw new Error('A connection with linked tickets cannot change Linear teams.');
          if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(c.teamId)) throw new Error('Linear team ID must be a UUID.');
          credentialName(c.provider, c.credentialEnv);
        }
        const manifest = c.provider === 'custom-http' ? structuredClone(c.manifest) : undefined;
        if (c.provider === 'custom-http') {
          if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('Custom ticket source manifest must be an object.');
          externalTickets?.validateConnection?.({ provider: c.provider, manifest });
        }
        if (old && c.provider === 'custom-http' && state.tickets.some(t => t.externalLinks?.some(value => value.connectionId === old.id))) {
          const identity = value => ({ ...value, values: undefined, threadMapping: undefined,
            connection: { ...value.connection, writeAuthentication: undefined }, mapping: { ...value.mapping, remoteVersion: undefined, urlTemplate: undefined, diagnostics: undefined }, operations: {
            ...value.operations,
            thread: undefined,
            reply: undefined,
            status: undefined,
            list: { ...value.operations.list, query: Object.fromEntries(Object.entries(value.operations.list.query ?? {}).filter(([, template]) => template !== '${cursor}')), response: { ...value.operations.list.response, nextCursor: undefined, total: undefined } },
          } });
          if (JSON.stringify(identity(old.manifest)) !== JSON.stringify(identity(manifest))) throw new Error('A connection with linked tickets can change value mappings only. Create another connection for a different source.');
        }
        if (c.enabled !== undefined && typeof c.enabled !== 'boolean') throw new Error('Connection enabled must be a boolean.');
        const providerFields = c.provider === 'linear' ? { teamId: c.teamId, credentialEnv: c.credentialEnv, ...(scope ? { scope } : {}) }
          : c.provider === 'clickup' ? { listId: c.listId, credentialEnv: c.credentialEnv, ...(scope ? { scope, workspaceId: c.workspaceId } : {}) }
          : c.provider === 'github-issues' ? { repository: c.repository, credentialEnv: c.credentialEnv, ...(c.projectNumber ? { projectNumber: c.projectNumber } : {}) } : { manifest };
        // Another GitHub project means other statuses: match them afresh.
        const rematch = c.provider === 'github-issues' && old && (old.projectNumber ?? null) !== (c.projectNumber ?? null);
        const native = statusReadingProviders.includes(c.provider);
        const capabilities = { import: true, create: native, update: native,
          threadRead: Boolean(c.provider === 'custom-http' && manifest?.operations?.thread),
          reply: Boolean(c.provider === 'custom-http' && manifest?.operations?.reply) };
        capabilities.statusWrite = native ? old?.statusMode !== 'source' : Boolean(manifest?.operations?.status);
        const kept = ['statusMode', 'sourceTypes', 'typeMap', 'levelMap', ...(rematch ? [] : ['statusMap', 'statusTargets'])];
        const value = { id: old?.id ?? randomUUID(), organizationId: c.organizationId, provider: c.provider, name: text(c.name, 'Connection name', 100), ...providerFields, ...(old ? Object.fromEntries(kept.filter(key => old[key] !== undefined).map(key => [key, old[key]])) : {}), capabilities, enabled: c.enabled ?? old?.enabled ?? true, revision: (old?.revision ?? 0) + 1 };
        if (old) {
          if (rematch) { delete old.statusMap; delete old.statusTargets; }
          if (!value.projectNumber) delete old.projectNumber;
          Object.assign(old, value);
        } else state.ticketConnections.push(value);
        await save(); return value;
      }
      if (c.action === 'deleteTicketConnection') {
        const source = connection(c.id);
        if (c.revision !== source.revision) throw new Error('Ticket connection changed somewhere else.');
        if (state.boards?.some(board => board.destinationConnectionIds?.includes(source.id) || board.creationPolicy?.connectionId === source.id)) throw new Error('Remove this connection from boards before deleting it.');
        if (state.ticketImportBindings.some(value => value.connectionId === source.id)) throw new Error('Connection has an import binding. Disable it instead.');
        if (state.tickets.some(t => t.externalLinks?.some(value => value.connectionId === source.id) || t.externalPublish?.connectionId === source.id)) throw new Error('Connection has linked or pending tickets. Disable it instead.');
        state.ticketConnections = state.ticketConnections.filter(value => value.id !== source.id);
        await save(); return { id: source.id, deleted: true };
      }
      if (c.action === 'saveSourceMapping') {
        const source = connection(c.id);
        if (c.revision !== source.revision) throw new Error('Ticket connection changed somewhere else.');
        const binding = state.ticketImportBindings.find(value => value.connectionId === source.id);
        if (!binding) throw new Error('Connect this source to a project before mapping it.');
        const record = (value, label) => {
          if (value === undefined) return undefined;
          if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 200) throw new Error(`${label} must be a table of up to 200 rows.`);
          for (const [key, entry] of Object.entries(value)) { text(key, label, 200); if (typeof entry !== 'string' || entry.length > 200) throw new Error(`${label} has an invalid row.`); }
          return { ...value };
        };
        const statuses = projectStatuses(state, binding.projectId); const types = workTypes.list(binding.projectId);
        const statusMap = record(c.statusMap, 'Status mapping'); const statusTargets = record(c.statusTargets, 'Status targets');
        const typeMap = record(c.typeMap, 'Type mapping'); const levelMap = record(c.levelMap, 'Level mapping');
        if (statusMap && Object.values(statusMap).some(value => !statuses.includes(value))) throw new Error('Map each source status to one of the board\'s columns.');
        if (statusTargets && Object.keys(statusTargets).some(value => !statuses.includes(value))) throw new Error('Status targets must be board columns.');
        if (typeMap && Object.values(typeMap).some(value => value !== '' && !types.some(type => type.id === value))) throw new Error('Map each source type to one of the project\'s work types.');
        if (levelMap && Object.entries(levelMap).some(([kind, value]) => !(containerKinds[source.provider] ?? []).includes(kind) || value !== '' && !workTypes.topLevel(binding.projectId, value)))
          throw new Error('Containers can only become top-level work types, like Epic.');
        if (c.statusMode !== undefined) {
          if (!['two-way', 'source'].includes(c.statusMode) || !statusReadingProviders.includes(source.provider)) throw new Error('Status can be two-way or follow the source only.');
          // Source only: Convoy follows the source and its cards can't be moved on the board.
          if (c.statusMode === 'source') source.statusMode = 'source'; else delete source.statusMode;
          source.capabilities.statusWrite = c.statusMode !== 'source';
        }
        Object.assign(source, Object.fromEntries(Object.entries({ statusMap, statusTargets, typeMap, levelMap }).filter(([, value]) => value !== undefined)));
        source.revision++;
        await save(); return source;
      }
      if (c.action === 'browseTicketSource') {
        if (!['linear', 'clickup'].includes(c.provider)) throw new Error('Only Linear and ClickUp can be browsed.');
        credentialName(c.provider, c.credentialEnv);
        if (c.parent !== undefined && (typeof c.parent?.kind !== 'string' || typeof c.parent?.id !== 'string')) throw new Error('Browse from a container Convoy listed.');
        if (!externalTickets?.browse) throw new Error('Ticket source browsing is unavailable.');
        const items = await externalTickets.browse({ provider: c.provider, credentialEnv: c.credentialEnv }, c.parent);
        return { items: Array.isArray(items) ? items.slice(0, 500) : [] };
      }
      if (c.action === 'probeTicketConnection') {
        const source = connection(c.id);
        if (!externalTickets?.probe) throw new Error('External ticket probe is unavailable.');
        return externalTickets.probe(source);
      }
      if (c.action === 'saveProject') {
        const old = c.id ? project(c.id) : null;
        if (old && c.revision !== old.revision) throw new Error('Project changed somewhere else. Reload before saving.');
        if (old && c.organizationId && c.organizationId !== old.organizationId) throw new Error('A project cannot move between organizations.');
        const value = { ...(old ?? { id: randomUUID(), organizationId: c.organizationId ?? 'personal', ...(c.teamId ? { teamId: c.teamId } : {}), placement: { mode: 'none' }, executionProfile: 'ask' }), name: text(c.name, 'Project name', 100), description: text(c.description ?? '', 'Description', 4000, true), revision: (old?.revision ?? 0) + 1 };
        if (c.runtime !== undefined) { validateRuntimeSelection(value.id, c.runtime); value.runtime = structuredClone(c.runtime); }
        if (old) Object.assign(old, value); else { state.projects.push(value); boards.addProjectBoard(value.id); }
        await save(); return value;
      }
      if (c.action === 'createTicket') {
        const cached = existingWorkflowMutation(c); if (cached) return cached;
        const request = text(c.requestId, 'Request ID', 100); if (!/^[\w-]+$/.test(request)) throw new Error('Invalid request ID.');
        if (Object.hasOwn(state.ticketRequests, request)) {
          const existing = ticket(state.ticketRequests[request]);
          if (!existing || existing.projectId !== c.projectId)
            throw new Error('Request ID belongs to a ticket outside this project.');
          replayedCreations.add(c);
          return existing;
        }
        const owner = project(c.projectId); const values = fields(c);
        const board = c.boardId ? boards.board(c.boardId) : null;
        if (board && !board.projectIds.includes(c.projectId)) throw new Error('Project is not available on this board.');
        const policy = board?.creationPolicy ?? { mode: 'convoy' };
        if (policy.mode === 'ask' && c.destination === undefined) throw new Error('Choose where to create this ticket.');
        const destination = c.destination ?? (policy.mode === 'connection' ? policy.connectionId : 'convoy');
        if (destination !== 'convoy' && !board) throw new Error('Choose a board before publishing externally.');
        const source = destination === 'convoy' ? null : activeConnection(destination);
        if (source && !board.destinationConnectionIds?.includes(source.id)) throw new Error('Destination is not enabled for this board.');
        if (source && source.organizationId !== owner.organizationId) throw new Error('Connection is not available to this project.');
        if (source && !externalTickets) throw new Error('External ticket adapter is unavailable.');
        if (source) externalTickets.assertReady?.(source);
        const id = Math.max(0, ...state.tickets.map(t => Number(t.id)), ...execution.reservedTicketIds()) + 1;
        if (id > 9999999999) throw new Error('Ticket ID range exhausted.');
        const value = { id, projectId: c.projectId, ...values, revision: 1, origin: 'convoy', workType: workTypes.creationType(c, board ? boardCreationType(board) : undefined), placement: { mode: 'inherit' }, executionProfile: 'inherit', createdAt: new Date().toISOString() };
        if (board) boards.assertTicketVisible(board.id, value);
        boards.validateNewTicket(value);
        state.tickets.push(value); state.ticketRequests[request] = id; await save();
        const result = source ? await publish(value, source, request) : value;
        await recordWorkflowMutation(c, result);
        await save();
        return result;
      }
      if (c.action === 'createRelatedTicket') {
        const cached = existingWorkflowMutation(c); if (cached) return cached;
        const request = text(c.requestId, 'Request ID', 100);
        if (!/^[\w-]+$/.test(request)) throw new Error('Invalid request ID.');
        const kind = relationKind(c.kind);
        const existingId = state.ticketRequests[request];
        if (existingId) {
          const existing = ticket(existingId);
          if (!existing || !state.ticketRelations.some(value => value.sourceTicketId === c.sourceTicketId && value.targetTicketId === existing.id && value.kind === kind)) throw new Error('Request ID belongs to a different ticket.');
          replayedCreations.add(c);
          return existing;
        }
        const source = sourceTicket(c.sourceTicketId, c.sourceRevision);
        const board = c.boardId ? boards.board(c.boardId) : null;
        if (board && !board.projectIds.includes(source.projectId)) throw new Error('Project is not available on this board.');
        const id = Math.max(0, ...state.tickets.map(t => Number(t.id)), ...execution.reservedTicketIds()) + 1;
        if (id > 9999999999) throw new Error('Ticket ID range exhausted.');
        const initialStatus = c.status || board?.columns[0]?.value;
        const value = { id, projectId: source.projectId, ...fields({ title: c.title, description: c.description, status: initialStatus }), revision: 1, origin: 'convoy', workType: board ? boardCreationType(board) : 'task', placement: { mode: 'inherit' }, executionProfile: 'inherit', createdAt: new Date().toISOString() };
        if (board) boards.assertTicketVisible(board.id, value);
        boards.validateNewTicket(value);
        state.tickets.push(value);
        state.ticketRequests[request] = id;
        linkTickets(source, value, kind);
        await save();
        await recordWorkflowMutation(c, value);
        await save();
        return value;
      }
      if (c.action === 'linkTickets') {
        const source = sourceTicket(c.sourceTicketId, c.sourceRevision);
        const target = ticket(c.targetTicketId);
        if (!target) throw new Error('Target ticket not found.');
        if (target.revision !== c.targetRevision) throw new Error('Target ticket changed somewhere else. Reload before linking.');
        const value = linkTickets(source, target, relationKind(c.kind));
        await save();
        return value;
      }
      if (c.action === 'unlinkTickets') {
        const relation = state.ticketRelations.find(value => value.id === c.relationId);
        if (!relation) throw new Error('Ticket relation not found.');
        const source = sourceTicket(relation.sourceTicketId, c.sourceRevision);
        state.ticketRelations = state.ticketRelations.filter(value => value.id !== relation.id);
        source.revision++;
        await save();
        return { relationId: relation.id };
      }
      if (c.action === 'publishTicket') {
        const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
        if (c.revision !== t.revision) throw new Error('Ticket changed somewhere else.');
        const source = activeConnection(c.connectionId);
        if (source.organizationId !== project(t.projectId).organizationId) throw new Error('Connection is not available to this project.');
        if (!state.boards.some(board => board.projectIds.includes(t.projectId) && board.destinationConnectionIds?.includes(source.id))) throw new Error('Connection is not enabled for this project.');
        return publish(t, source, text(c.requestId, 'Request ID', 100));
      }
      if (c.action === 'reconcileTicketPublish') {
        const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
        if (c.revision !== t.revision) throw new Error('Ticket changed somewhere else.');
        if (t.externalPublish?.state !== 'outcome-unknown') throw new Error('There’s no unconfirmed issue to check.');
        if (Boolean(c.remoteId) === Boolean(c.confirmNotCreated)) throw new Error('Provide a remote issue ID or confirm that no issue was created.');
        if (c.remoteId) {
          const source = connection(t.externalPublish.connectionId);
          if (!externalTickets) throw new Error('External ticket adapter is unavailable.');
          const remote = normalizedRemote(await externalTickets.getIssue(source, text(c.remoteId, 'Remote issue ID', 100)));
          if (!remote || source.provider === 'linear' && remote.sourceScope !== source.teamId) throw new Error('Issue was not found in the configured ticket source.');
          if (state.tickets.some(other => other.id !== t.id && other.externalLinks?.some(value => value.connectionId === source.id && value.remoteId === remote.remoteId))) throw new Error('External issue is already linked to another ticket.');
          t.externalLinks = [...(t.externalLinks ?? []), { ...link(source, remote), remoteTitle: remote.title, remoteDescription: remote.description ?? '', fieldOwnership: { title: 'convoy', description: 'convoy' } }];
        }
        delete t.externalPublish; t.revision++; await save(); return t;
      }
      if (c.action === 'previewExternalTickets') {
        const owner = project(c.projectId); const source = activeConnection(c.connectionId);
        if (source.organizationId !== owner.organizationId) throw new Error('Connection is not available to this project.');
        if (!externalTickets?.listIssues) throw new Error('External ticket adapter is unavailable.');
        const limit = c.limit ?? 10;
        if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new Error('Preview limit must be 1–25.');
        const remote = normalizedRemotePage(await externalTickets.listIssues(source, limit));
        let wouldImport = 0; let wouldUpdate = 0; let unchanged = 0;
        let sample;
        for (const normalized of remote) {
          sample ??= { remoteId: normalized.remoteId, remoteKey: normalized.remoteKey, title: normalized.title, description: normalized.description ?? '' };
          const existing = state.tickets.find(t => t.externalLinks?.some(value => value.connectionId === source.id && value.remoteId === normalized.remoteId));
          if (!existing) { wouldImport++; continue; }
          if (existing.projectId !== owner.id) throw new Error('External issue is already linked to another project.');
          const previous = existing.externalLinks.find(value => value.connectionId === source.id && value.remoteId === normalized.remoteId);
          if (previous.remoteTitle !== normalized.title || previous.remoteDescription !== (normalized.description ?? '') || previous.remoteVersion !== normalized.remoteVersion) wouldUpdate++;
          else unchanged++;
        }
        return { wouldImport, wouldUpdate, unchanged, ...(sample ? { sample } : {}) };
      }
      if (c.action === 'saveTicketImportBinding') {
        const owner = project(c.projectId); const source = connection(c.connectionId);
        if (source.organizationId !== owner.organizationId) throw new Error('Connection is not available to this project.');
        const old = c.id ? state.ticketImportBindings.find(value => value.id === c.id) : null;
        if (c.id && !old) throw new Error('Import binding not found.');
        if (old && old.revision !== c.revision) throw new Error('Ticket import changed somewhere else.');
        if (old && (old.connectionId !== c.connectionId || old.projectId !== c.projectId)) throw new Error('Import binding source and project cannot change.');
        if (!old && state.ticketImportBindings.some(value => value.connectionId === c.connectionId)) throw new Error('Connection already has an import binding.');
        const workType = text(c.workType, 'Work type', 80);
        if (!/^[A-Za-z0-9][\w-]{0,79}$/.test(workType)) throw new Error('Work type must be a stable ID.');
        if (c.enabled !== undefined && typeof c.enabled !== 'boolean') throw new Error('Binding enabled must be a boolean.');
        const pollIntervalMinutes = c.pollIntervalMinutes ?? old?.pollIntervalMinutes ?? 0;
        if (!Number.isInteger(pollIntervalMinutes) || pollIntervalMinutes < 0 || pollIntervalMinutes > 1440)
          throw new Error('Poll interval must be 0–1440 whole minutes.');
        const linked = state.tickets.filter(t => t.externalLinks?.some(link => link.connectionId === source.id));
        if (linked.some(t => t.projectId !== owner.id)) throw new Error('Connection has tickets in another project.');
        const value = { ...(old ?? { id: randomUUID(), connectionId: source.id, projectId: owner.id }), name: text(c.name, 'Binding name', 100), workType, enabled: c.enabled ?? old?.enabled ?? true, pollIntervalMinutes, revision: (old?.revision ?? 0) + 1 };
        if (old) Object.assign(old, value); else state.ticketImportBindings.push(value);
        for (const t of linked) {
          if (!state.ticketImportMemberships.some(m => m.bindingId === value.id && m.ticketId === t.id)) state.ticketImportMemberships.push({ id: `${value.id}:${t.id}`, bindingId: value.id, ticketId: t.id, seenRunId: value.runId ?? 'backfill' });
        }
        await save(); return value;
      }
      if (c.action === 'syncTicketImportBinding') {
        const binding = state.ticketImportBindings.find(value => value.id === c.id);
        if (!binding) throw new Error('Import binding not found.');
        if (syncingBindings.has(binding.id)) throw new Error('Import binding is already syncing.');
        if (!binding.enabled) throw new Error('Import binding is disabled.');
        const owner = project(binding.projectId); const source = activeConnection(binding.connectionId);
        if (source.organizationId !== owner.organizationId) throw new Error('Connection is not available to this project.');
        if (!externalTickets?.listIssuesPage) throw new Error('Paged ticket source adapter is unavailable.');
        const limit = c.limit ?? 100;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Import limit must be 1–100.');
        const runId = binding.runId ?? randomUUID();
        binding.lastAttemptAt = new Date().toISOString();
        await save();
        try { await matchSourceStatuses(source, owner.id); }
        catch (error) { binding.lastError = error.message; await save(); throw error; }
        let imported = 0; let updated = 0; let pages = 0; let cursor = binding.cursor;
        const cursors = new Set();
        syncingBindings.add(binding.id);
        try {
          do {
            if (cursor !== undefined && cursors.has(cursor)) throw new Error('Ticket source repeated a pagination cursor.');
            if (cursor !== undefined) cursors.add(cursor);
            const page = await externalTickets.listIssuesPage(source, limit, cursor);
            if (!page || !Array.isArray(page.items)) throw new Error('Ticket source returned an invalid page.');
            const nextCursor = page.nextCursor == null ? undefined : String(page.nextCursor);
            if (nextCursor === undefined && page.mayBeTruncated && page.items.length === limit) throw new Error('Ticket source page is full but pagination is not configured.');
            if (nextCursor !== undefined && (!nextCursor || nextCursor === cursor || !page.items.length)) throw new Error('Ticket source returned an invalid next cursor.');
            const result = await importPage({ projectId: binding.projectId }, source, normalizedRemotePage(page.items), binding, runId, nextCursor);
            for (const remote of page.items) {
              const local = state.tickets.find(value => value.externalLinks?.some(link => link.connectionId === source.id && link.remoteId === remote.remoteId));
              if (!local) continue;
              // Before the thread, so triage started by the import sees them.
              // A failed detail read leaves the version unset and retries next sync.
              try { await syncDiagnostics(local, source); } catch {}
              if (source.capabilities?.threadRead) await syncThread(local, source);
            }
            imported += result.imported; updated += result.updated; pages++; cursor = nextCursor;
          } while (cursor !== undefined && pages < 100);
          return { imported, updated, complete: cursor === undefined, pages };
        } catch (error) {
          binding.lastError = error.message;
          await save();
          throw error;
        } finally {
          syncingBindings.delete(binding.id);
        }
      }
      if (c.action === 'syncExternalTicketThread') {
        const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
        const source = activeConnection(c.connectionId);
        if (source.organizationId !== project(t.projectId).organizationId) throw new Error('Connection is not available to this project.');
        return syncThread(t, source);
      }
      if (c.action === 'postExternalTicketReply') {
        const requestId = text(c.requestId, 'Request ID', 100);
        if (!/^[\w-]+$/.test(requestId)) throw new Error('Invalid request ID.');
        const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
        const source = activeConnection(c.connectionId);
        if (source.organizationId !== project(t.projectId).organizationId || !source.capabilities?.reply)
          throw new Error('Ticket source cannot send replies.');
        const link = t.externalLinks?.find(value => value.connectionId === source.id);
        if (!link) throw new Error('Ticket is not linked to this source.');
        text(c.body, 'Reply body', 12000);
        const body = c.body;
        const existing = state.ticketReplies.find(value => value.id === requestId);
        if (existing) {
          if (existing.ticketId !== t.id || existing.connectionId !== source.id || existing.body !== body)
            throw new Error('Request ID belongs to a different reply.');
          if (existing.status === 'queued') return existing;
          throw new Error('Check whether the earlier reply was sent before sending another.');
        }
        const unresolved = state.ticketReplies.find(value => value.ticketId === t.id &&
          value.connectionId === source.id && ['pending', 'outcome-unknown'].includes(value.status));
        if (unresolved) {
          const error = new Error('Check whether the earlier reply was sent before sending another.');
          error.code = 'TICKET_REPLY_UNRESOLVED';
          error.outcome = 'not-dispatched';
          error.blockingReplyRequestId = unresolved.id;
          error.blockingReplyStatus = unresolved.status;
          throw error;
        }
        const reply = { id: requestId, ticketId: t.id, connectionId: source.id, body,
          status: 'pending', createdAt: new Date().toISOString(), ...replyContext(t, c) };
        state.ticketReplies.push(reply);
        await save();
        try {
          const result = await externalTickets.postReply(source, link.remoteId, body, requestId);
          reply.status = 'queued'; reply.remoteId = result.remoteId;
          reply.deliveryStatus = result.deliveryStatus;
          await save(); return reply;
        } catch (error) {
          reply.status = 'outcome-unknown'; reply.message = error.message;
          await save();
          // Adapter errors happen after dispatch has begun. Keep their details
          // as a cause, but never let adapter metadata masquerade as Work's
          // pre-dispatch guard result.
          throw new Error(error.message, { cause: error });
        }
      }
      if (c.action === 'setExternalTicketStatus') return changeExternalStatus(c);
      if (c.action === 'reconcileExternalTicketReply') {
        const reply = state.ticketReplies.find(value => value.id === c.requestId);
        if (!reply || !['pending', 'outcome-unknown'].includes(reply.status)) throw new Error('This reply doesn’t need checking.');
        if (Boolean(c.remoteId) === Boolean(c.confirmNotPosted)) throw new Error('Provide a remote message ID or confirm the reply was not posted.');
        if (c.remoteId) {
          const t = ticket(reply.ticketId);
          const source = activeConnection(reply.connectionId);
          const link = t.externalLinks?.find(value => value.connectionId === source.id);
          if (!link || !source.capabilities?.threadRead) throw new Error('Ticket source cannot verify this reply.');
          const messages = await externalTickets.listComments(source, link.remoteId);
          if (!Array.isArray(messages) || messages.length > 500) throw new Error('Ticket source returned an invalid thread.');
          const normalizedMessages = messages.map(value => ({ ...value,
            direction: ['inbound', 'outbound'].includes(value.direction) ? value.direction : 'unknown' }));
          const remote = normalizedMessages.find(value => value.remoteId === c.remoteId && value.body === reply.body && value.direction === 'outbound');
          if (!remote) throw new Error('Matching remote reply was not found.');
          reply.status = 'queued'; reply.remoteId = remote.remoteId; reply.deliveryStatus = remote.deliveryStatus;
        } else reply.status = 'not-posted';
        delete reply.message;
        await save(); return reply;
      }
      if (c.action === 'importExternalTickets') {
        const owner = project(c.projectId); const source = activeConnection(c.connectionId);
        if (source.organizationId !== owner.organizationId) throw new Error('Connection is not available to this project.');
        if (state.ticketImportBindings.some(value => value.connectionId === source.id)) throw new Error('Use the import binding to sync this source.');
        if (!externalTickets) throw new Error('External ticket adapter is unavailable.');
        const limit = c.limit ?? 50;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Import limit must be 1–100.');
        await matchSourceStatuses(source, owner.id);
        const remote = normalizedRemotePage(await externalTickets.listIssues(source, limit));
        return importPage(c, source, remote);
      }
      if (c.action === 'syncExternalTicket') {
        const t = ticket(c.ticketId); if (!t) throw new Error('Ticket not found.');
        if (c.revision !== t.revision) throw new Error('Ticket changed somewhere else.');
        const externalLink = t.externalLinks?.find(value => value.connectionId === c.connectionId);
        if (!externalLink) throw new Error('External link not found.');
        if (c.resolution && !['local', 'remote'].includes(c.resolution)) throw new Error('Unknown sync resolution.');
        if (c.resolution === 'remote') {
          const ownership = externalLink.fieldOwnership ?? { title: 'external', description: 'external' };
          const patch = {};
          if ((ownership.title ?? 'external') === 'external' && externalLink.remoteTitle !== undefined) patch.title = externalLink.remoteTitle;
          if ((ownership.description ?? 'external') === 'external' && externalLink.remoteDescription !== undefined) patch.description = externalLink.remoteDescription;
          if ((ownership.status ?? 'external') === 'external' && (externalLink.mappedStatus ?? externalLink.remoteStatus) !== undefined) patch.status = externalLink.mappedStatus ?? externalLink.remoteStatus;
          if ((ownership.priority ?? 'external') === 'external' && (externalLink.mappedPriority ?? externalLink.remotePriority) !== undefined) patch.priority = externalLink.mappedPriority ?? externalLink.remotePriority;
          if (!Object.keys(patch).length) throw new Error('No observed external values are available to apply. Import the source again.');
          boards.validateTicketUpdate(t, patch);
          Object.assign(t, patch, { revision: t.revision + 1 });
          externalLink.syncState = 'linked'; delete externalLink.message;
          execution.syncTicket(t); await save(); return t;
        }
        if (c.resolution === 'local') {
          const source = activeConnection(c.connectionId);
          if (!source.capabilities?.update) throw new Error('This ticket source is read-only. Use its external values or edit the ticket at the source.');
          externalLink.fieldOwnership = { title: 'convoy', description: 'convoy', status: 'convoy', priority: 'convoy' };
        }
        return pushContent(t, externalLink);
      }
      if (c.action === 'updateTicket') {
        const cached = existingWorkflowMutation(c); if (cached) return cached;
        const t = ticket(c.taskId); if (!t) throw new Error('Ticket not found.'); if (c.revision !== t.revision) throw new Error('Ticket changed somewhere else. Reload before saving.');
        const patch = c.patch ?? {};
        if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(k => !['title', 'description', 'status', 'label', 'agent', 'priority', 'customFields'].includes(k))) throw new Error('Unsupported ticket fields. Use placement and workflow commands for execution settings.');
        for (const field of ['priority']) if (patch[field] !== undefined && patch[field] !== t[field] && t.externalLinks?.some(value => value.fieldOwnership?.[field] === 'external')) throw new Error(`This ticket's ${field} is owned by the external source.`);
        if (Object.keys(patch).some(k => !['status', 'priority', 'label'].includes(k) && JSON.stringify(patch[k]) !== JSON.stringify(t[k]))) assertEditable(t);
        const contentChanged = ['title', 'description'].some(key => patch[key] !== undefined && patch[key] !== t[key]);
        if (contentChanged && t.externalLinks?.some(value => value.fieldOwnership?.title === 'external' && patch.title !== undefined && patch.title !== t.title || value.fieldOwnership?.description === 'external' && patch.description !== undefined && patch.description !== t.description)) throw new Error('This content is owned by the external source. Edit it there, then import again.');
        if (contentChanged && t.externalLinks?.some(value => value.syncState === 'error')) throw new Error('Resolve the external sync issue before editing linked content.');
        boards.validateTicketUpdate(t, patch);
        const value = fields({ ...t, ...patch });
        const externalStatus = patch.status !== undefined && patch.status !== t.status && t.externalLinks?.some(link => link.fieldOwnership?.status === 'external');
        if (externalStatus) await writeTicketStatus(t, value.status, c);
        recordColumnFacts(t, { ...t, ...value, revision: t.revision + 1 }, c);
        Object.assign(t, value, { revision: t.revision + (externalStatus ? 0 : 1) });
        execution.syncTicket(t); await save();
        const outgoing = contentChanged ? t.externalLinks?.find(item => item.fieldOwnership?.title === 'convoy' && item.fieldOwnership?.description === 'convoy') : null;
        const result = outgoing ? await pushContent(t, outgoing) : t;
        await recordWorkflowMutation(c, result);
        await save();
        return result;
      }
      if (c.action === 'attachTicketFile') {
        const t = ticket(c.taskId); if (!t) throw new Error('Ticket not found.');
        if (c.revision !== t.revision) throw new Error('Ticket changed somewhere else. Reload before saving.');
        assertEditable(t);
        const owner = attachmentOwner(t);
        await contextFiles.add(owner, c);
        t.attachments = Object.values(owner.contextFiles);
        t.revision++;
        execution.syncTicket(t); await save(); return t;
      }
      if (c.action === 'attachProjectFile' || c.action === 'removeProjectFile') {
        const value = project(c.projectId);
        if (c.revision !== value.revision) throw new Error('Project changed somewhere else. Reload before saving.');
        const owner = { id: `project-${value.id}`, contextFiles: Object.fromEntries((value.files ?? []).map(file => [file.id, file])) };
        if (c.action === 'attachProjectFile') await contextFiles.add(owner, c);
        else if (!owner.contextFiles[c.attachmentId]) throw new Error('File not found.');
        else delete owner.contextFiles[c.attachmentId];
        value.files = Object.values(owner.contextFiles);
        value.revision++;
        await save(); return value;
      }
      if (c.action === 'removeTicketFile') {
        const t = ticket(c.taskId); if (!t) throw new Error('Ticket not found.');
        if (c.revision !== t.revision) throw new Error('Ticket changed somewhere else. Reload before saving.');
        assertEditable(t);
        if (!(t.attachments ?? []).some(file => file.id === c.attachmentId)) throw new Error('Attachment not found.');
        t.attachments = t.attachments.filter(file => file.id !== c.attachmentId);
        t.revision++;
        execution.syncTicket(t); await save(); return t;
      }
      if (c.action === 'importTickets') {
        project(c.projectId); if (!Array.isArray(c.tickets) || c.tickets.length > 200) throw new Error('Import up to 200 browser tickets at a time.');
        const incoming = c.tickets.map(t => { if (!Number.isSafeInteger(t.id) || t.id < 1 || t.id > 9999999999) throw new Error('Invalid imported ticket ID.'); return { id: t.id, ...fields(t) }; });
        let imported = 0; const conflicts = []; const planned = []; const seen = new Set();
        for (const value of incoming) {
          if (seen.has(value.id)) throw new Error(`Duplicate imported ticket ID ${value.id}.`);
          seen.add(value.id);
          const old = ticket(value.id);
          if (old) {
            if (old.source !== 'session-migration' || old.title !== value.title || old.projectId !== c.projectId || execution.isBusy(old)) { conflicts.push(value.id); continue; }
            const next = { ...old, ...value, projectId: old.projectId, customFields: Object.keys(value.customFields).length ? value.customFields : old.customFields ?? {} };
            planned.push({ old, next });
          } else {
            const next = { ...value, projectId: c.projectId, revision: 1, source: 'browser-import', placement: { mode: 'inherit' }, executionProfile: 'inherit', createdAt: new Date().toISOString() };
            planned.push({ next });
          }
        }
        // Validate the complete final ticket set before changing tickets, placements,
        // or linked session metadata. A rejected batch leaves state untouched.
        boards.validateTicketBatch(planned);
        for (const change of planned) {
          if (change.old) { Object.assign(change.old, change.next, { revision: change.old.revision + 1, source: 'browser-import' }); execution.syncTicket(change.old); }
          else state.tickets.push(change.next);
          imported++;
        }
        await save(); return { imported, conflicts };
      }
      if (['saveBoard', 'deleteBoard', 'saveBoardTemplate', 'deleteBoardTemplate', 'createBoardFromTemplate'].includes(c.action)) return boards.command(c);
      if (c.action === 'setBoardPlacement') {
        const cached = existingWorkflowMutation(c); if (cached) return cached;
        const result = await boards.command(c);
        await recordWorkflowMutation(c, result);
        await save();
        return result;
      }
      throw new Error('Unknown catalog command.');
    },
    workflowMutationReceipt(command) {
      return workflowMutationReceiptFor(command);
    },
    workflowEvents: {
      recordCommand: recordWorkflowCommandEvent,
      pending: pendingWorkflowEvents,
      acknowledge: acknowledgeWorkflowEvent,
    },
    workflowActivityEvidence,
    latestDeliveredWorkflowReply,
    workflowReplyConfirmation,
    workflowTargetTicket,
    snapshot() { return { projects: state.projects, tickets: state.tickets.map(t => ({ ...t, status: t.status, ...execution.projection(t) })), ticketConnections: state.ticketConnections, ticketImportBindings: state.ticketImportBindings, ticketImportMemberships: state.ticketImportMemberships, ticketThreads: state.ticketThreads, ticketReplies: state.ticketReplies, ticketStatusChanges: state.ticketStatusChanges, ticketRelations: state.ticketRelations, ...boards.snapshot() }; },
  };
}
