/** Work owns completed ticket facts and descriptions of its command effects. */
export const workAutomationCapabilities = {
  events: [
    ['ticket_created','Ticket created','project'], ['ticket_updated','Ticket updated','project'],
    ['ticket_moved','Column entered','board'], ['board_placement_changed','Placement changed','board'],
    ['ticket_imported','Ticket imported','binding'], ['ticket_source_updated','Source updated','binding'],
    ['ticket_message_received','Message received','binding'],
  ].map(([id,label,scope]) => ({id,label,scope,fields:['workType','status']})),
  actions: [
    ['create_ticket','Create ticket'], ['update_ticket','Update ticket'], ['move_ticket','Move ticket'],
    ['create_related_ticket','Create related ticket'], ['set_external_status','Set external status'],
  ].map(([id,label]) => ({id,label})),
};

const workPayload = [
  { path: 'ticketId', type: 'number', required: true },
  { path: 'status', type: 'string' },
  { path: 'workType', type: 'string' },
  { path: 'boardId', type: 'string' },
  { path: 'fromColumnId', type: 'string' },
  { path: 'toColumnId', type: 'string' },
  { path: 'bindingId', type: 'string' },
  { path: 'messageId', type: 'string' },
];

/** Stable Work facts exposed to Workflow subscribers; payloads omit ticket body and thread text. */
export const workWorkflowEventDescriptors = workAutomationCapabilities.events.map(event => ({
  id: `work.${event.id}`, revision: 1, label: event.label,
  source: { owner: 'work' }, tenantScope: 'project', payload: workPayload,
  correlationPaths: ['ticketId'], maxPayloadBytes: 8192, aliases: [event.id],
}));
