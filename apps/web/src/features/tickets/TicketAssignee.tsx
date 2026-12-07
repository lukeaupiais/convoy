import { Sailboat } from 'lucide-react';
import { useState } from 'react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { AgentSetupDialog } from './AgentSetupDialog';
import { AssignAgentDialog } from './AssignAgentDialog';
import { delegation, delegationHint } from './delegate';
import { handOff } from './hand-off';
import {
  assigneeChoices,
  assigneeValue,
  knownAgents,
  parseAssignee,
  ticketAssignee,
} from './ticket-assignee';

/** The picker entry that opens the options for handing the ticket to an agent. */
const withOptions = 'agent-options';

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
  const [choosing, setChoosing] = useState(false);
  /** The agent waiting on the project's setup before it can take the ticket. */
  const [settingUp, setSettingUp] = useState('');
  const members = (state.projectMembers ?? []).filter(
    (member) => member.projectId === ticket.projectId,
  );
  const assignee = ticketAssignee(ticket);
  const plan = delegation(state, ticket);
  const choices = assigneeChoices(assignee, members);
  const me = state.currentUser?.id ? `user:${state.currentUser.id}` : '';

  async function assign(value: string) {
    setError('');
    if (value === withOptions) return setChoosing(true);
    const next = parseAssignee(value);
    if (next?.kind === 'agent' && plan.missing.length) return setSettingUp(next.name);
    setBusy(true);
    try {
      if (next?.kind === 'agent')
        await handOff(state, ticket, next.name, {
          workflowId: plan.workflow!.id,
          workflowVersion: plan.workflow!.version ?? 1,
          model: plan.model,
          placement: { mode: 'inherit' },
        });
      else
        await command('updateTicket', {
          taskId: ticket.id,
          revision: ticket.revision,
          patch: { assignee: next },
        });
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
        <option value={withOptions}>Assign an agent with options…</option>
      </Select>
      {me && assigneeValue(assignee) !== me && !locked && (
        <button
          type="button"
          className="ticket-assign-me"
          disabled={busy || !runtimeAvailable}
          onClick={() => void assign(me)}
        >
          Assign to me
        </button>
      )}
      {error && (
        <p role="alert" className="ticket-property-error">
          {error}
        </p>
      )}
      {choosing && (
        <AssignAgentDialog
          state={state}
          ticket={ticket}
          runtimeAvailable={runtimeAvailable}
          close={() => setChoosing(false)}
        />
      )}
      {settingUp && (
        <AgentSetupDialog
          state={state}
          ticket={ticket}
          agent={settingUp}
          runtimeAvailable={runtimeAvailable}
          close={() => setSettingUp('')}
        />
      )}
    </>
  );
}

/**
 * Hand the ticket to an agent in one click from the top of the sidebar: the agent options open at
 * the project's defaults, or the setup checklist when the project isn't ready for agents yet.
 */
export function HandToAgent({
  state,
  ticket,
  runtimeAvailable,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const plan = delegation(state, ticket);
  const current = ticketAssignee(ticket);
  const agent = current?.kind === 'agent' ? current.name : knownAgents[0];
  return (
    <>
      <button
        type="button"
        className="ticket-hand-to-agent"
        disabled={!runtimeAvailable}
        title={delegationHint(plan)}
        onClick={() => setOpen(true)}
      >
        <Sailboat size={15} aria-hidden="true" /> Hand to agent
      </button>
      {open &&
        (plan.missing.length ? (
          <AgentSetupDialog
            state={state}
            ticket={ticket}
            agent={agent}
            runtimeAvailable={runtimeAvailable}
            close={() => setOpen(false)}
          />
        ) : (
          <AssignAgentDialog
            state={state}
            ticket={ticket}
            runtimeAvailable={runtimeAvailable}
            close={() => setOpen(false)}
          />
        ))}
    </>
  );
}
