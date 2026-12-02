import { useState } from 'react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { newId } from '../../shared/lib/browser';
import { Select } from '../../shared/ui/Select';
import { delegation, delegationHint, startColumn, type DelegationGap } from './delegate';
import { assigneeChoices, assigneeValue, parseAssignee, ticketAssignee } from './ticket-assignee';
import { ticketStatusPlacement } from './ticket-status';

const gapMessages: Record<DelegationGap, string> = {
  model: 'Connect a model in Settings first.',
  runner: 'Choose where agents run in the project’s settings first.',
  workflow: 'Publish a workflow for this project first.',
};

/**
 * The ticket's assignee, changed in place. Assigning an agent hands it the ticket: the ticket moves
 * to In progress and the project's default workflow starts on the project's runner.
 */
export function TicketAssignee({
  state,
  ticket,
  runtimeAvailable,
  locked,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
  /** True while a run holds the ticket, which keeps who it's assigned to fixed. */
  locked: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const members = (state.projectMembers ?? []).filter(
    (member) => member.projectId === ticket.projectId,
  );
  const assignee = ticketAssignee(ticket);
  const plan = delegation(state, ticket);
  const choices = assigneeChoices(assignee, members);

  async function assign(value: string) {
    const next = parseAssignee(value);
    setError('');
    if (next?.kind === 'agent' && plan.missing.length) {
      setError(gapMessages[plan.missing[0]]);
      return;
    }
    setBusy(true);
    try {
      let revision = (
        await command('updateTicket', {
          taskId: ticket.id,
          revision: ticket.revision,
          patch: { assignee: next },
        })
      ).result.revision;
      if (next?.kind === 'agent') {
        const placement = ticketStatusPlacement(ticket, state.boards);
        const column = placement && startColumn(placement.board, placement.column.id);
        if (placement && column)
          revision = (
            await command('setBoardPlacement', {
              boardId: placement.board.id,
              ticketId: ticket.id,
              revision,
              placement: { columnId: column.id },
            })
          ).result.revision;
        await command('runTicket', {
          ticketId: ticket.id,
          revision,
          requestId: newId(),
          mode: 'new',
          workflowId: plan.workflow!.id,
          workflowVersion: plan.workflow!.version ?? 1,
          placement: { mode: 'inherit' },
          model: plan.model,
        });
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Select
        aria-label="Assignee"
        className="ticket-property-picker"
        value={assigneeValue(assignee)}
        disabled={busy || locked || !runtimeAvailable}
        onChange={(event) => void assign(event.target.value)}
      >
        <option value="">Unassigned</option>
        <optgroup label="People">
          {choices
            .filter((choice) => choice.group === 'Person')
            .map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
        </optgroup>
        <optgroup label="Agents">
          {choices
            .filter((choice) => choice.group === 'Agent')
            .map((choice) => (
              <option
                key={choice.value}
                value={choice.value}
                data-description={delegationHint(plan)}
              >
                {choice.label}
              </option>
            ))}
        </optgroup>
      </Select>
      {error && (
        <p role="alert" className="ticket-property-error">
          {error}
        </p>
      )}
    </>
  );
}
