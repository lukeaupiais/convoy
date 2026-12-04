export function createTicketSources(adapters) {
  function adapter(connection) {
    const value = adapters[connection?.provider];
    if (!value) throw new Error(`Ticket source provider ${connection?.provider ?? 'unknown'} is unavailable.`);
    return value;
  }
  return {
    validateConnection(connection) { return adapter(connection).validateConnection?.(connection); },
    assertReady(connection) { return adapter(connection).assertReady?.(connection); },
    probe(connection) { return adapter(connection).probe(connection); },
    listIssues(connection, limit) { return adapter(connection).listIssues(connection, limit); },
    async listIssuesPage(connection, limit, cursor) {
      const value = adapter(connection);
      return value.listIssuesPage ? value.listIssuesPage(connection, limit, cursor) : { items: await value.listIssues(connection, limit) };
    },
    /** The source's own statuses, for sources Convoy matches to board columns itself. */
    listStatuses(connection) {
      const value = adapter(connection);
      return value.listStatuses ? value.listStatuses(connection) : null;
    },
    /** The containers under `parent` (or the top ones) that a connection can point at. */
    browse(connection, parent) {
      const value = adapter(connection);
      if (!value.browse) throw new Error('This ticket source has nothing to browse.');
      return value.browse(connection, parent);
    },
    /** The source's own kinds of work, for sources Convoy maps to work types. */
    listTypes(connection) {
      const value = adapter(connection);
      return value.listTypes ? value.listTypes(connection) : null;
    },
    getIssue(connection, remoteId) { return adapter(connection).getIssue(connection, remoteId); },
    async listComments(connection, remoteId) {
      const value = adapter(connection);
      if (!value.listComments) throw new Error('This ticket source does not provide a thread.');
      const messages = await value.listComments(connection, remoteId);
      if (!Array.isArray(messages) || messages.length > 500)
        throw new Error('Ticket source returned an invalid thread.');
      return messages.map(message => ({
        ...message,
        direction: ['inbound', 'outbound'].includes(message.direction) ? message.direction : 'unknown',
      }));
    },
    postReply(connection, remoteId, body, requestId) {
      const value = adapter(connection);
      if (!value.postReply) throw new Error('This ticket source does not support replies.');
      return value.postReply(connection, remoteId, body, requestId);
    },
    setStatus(connection, remoteId, input) {
      const value = adapter(connection);
      if (!value.setStatus) throw new Error('This ticket source does not support status writes.');
      return value.setStatus(connection, remoteId, input);
    },
    createIssue(connection, ticket) {
      const value = adapter(connection);
      if (!value.createIssue) throw new Error('This ticket source is read-only.');
      return value.createIssue(connection, ticket);
    },
    updateIssue(connection, remoteId, fields) {
      const value = adapter(connection);
      if (!value.updateIssue) throw new Error('This ticket source is read-only.');
      return value.updateIssue(connection, remoteId, fields);
    },
  };
}
