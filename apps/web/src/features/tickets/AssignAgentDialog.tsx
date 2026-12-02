import { Bot } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Placement, RuntimeState, Ticket } from '../../shared/api/runtime';
import { newId } from '../../shared/lib/browser';
import { errorMessage } from '../../shared/lib/error';
import { modelChoices } from '../../shared/lib/models';
import { Select } from '../../shared/ui/Select';
import { ProfilePicker, profileRef } from '../library';
import { delegation, projectWorkflows } from './delegate';
import { handOff } from './hand-off';
import { knownAgents, ticketAssignee } from './ticket-assignee';
import './assign-agent-dialog.css';

const projectDefault = 'Project default';

/** A "Runs on" choice as the run's placement. */
function placementFor(value: string): Placement {
  if (value.startsWith('runner:')) return { mode: 'pinned', runnerId: value.slice(7) };
  if (value.startsWith('pool:')) return { mode: 'pool', poolId: value.slice(5) };
  return { mode: value as 'inherit' | 'none' };
}

/**
 * Hand a ticket to an agent with a choice of how it runs. Workflow, model and where it runs start
 * at the project's defaults; permissions, tools and continuing an earlier chat sit under More options.
 */
export function AssignAgentDialog({
  state,
  ticket,
  runtimeAvailable,
  close,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const plan = delegation(state, ticket);
  const assignee = ticketAssignee(ticket);
  const workflows = projectWorkflows(state, ticket.projectId);
  const models = modelChoices(state);
  const [agent, setAgent] = useState(assignee?.kind === 'agent' ? assignee.name : knownAgents[0]);
  const [workflowId, setWorkflowId] = useState(plan.workflow?.id ?? '');
  const [model, setModel] = useState(plan.model);
  const [runsOn, setRunsOn] = useState('inherit');
  const [profile, setProfile] = useState('');
  const [chat, setChat] = useState('new');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  // One request per attempt, so retrying after an unclear failure never starts a second run.
  const request = useRef(newId());
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const workflow = workflows.find((value) => value.id === workflowId);
  const chats = state.sessions.filter(
    (session) =>
      (!session.projectId || session.projectId === ticket.projectId) &&
      (!session.activeTicketId || session.activeTicketId === ticket.id),
  );
  const fixed = !!state.sessions.find((session) => session.id === chat)?.workspace;
  const modelReady = models.some((choice) => choice.id === model && choice.ready);

  async function start() {
    if (!workflow || working) return;
    setWorking(true);
    setError('');
    try {
      await handOff(
        state,
        ticket,
        agent,
        {
          workflowId: workflow.id,
          workflowVersion: workflow.version ?? 1,
          model,
          placement: fixed ? { mode: 'inherit' } : placementFor(runsOn),
          sessionId: chat === 'new' ? undefined : chat,
          ...(profile ? { profile: profileRef(state, profile) } : {}),
        },
        request.current,
      );
      dialog.current?.close();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="assign-agent-dialog"
      aria-labelledby={`assign-agent-${ticket.id}`}
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <h2 id={`assign-agent-${ticket.id}`}>
          <Bot size={16} aria-hidden="true" />
          Assign {agent}
        </h2>
        <label>
          Agent
          <Select value={agent} onChange={(event) => setAgent(event.target.value)}>
            {knownAgents.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          Workflow
          <Select value={workflowId} onChange={(event) => setWorkflowId(event.target.value)}>
            {workflows.map((value) => (
              <option
                key={value.id}
                value={value.id}
                data-description={value.id === plan.workflow?.id ? projectDefault : undefined}
              >
                {value.name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          Model
          <Select value={model} onChange={(event) => setModel(event.target.value)}>
            {models.map((choice) => (
              <option
                key={choice.id}
                value={choice.id}
                data-description={
                  choice.id === plan.model
                    ? projectDefault
                    : choice.ready
                      ? undefined
                      : 'Not connected'
                }
              >
                {choice.name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          Runs on
          <Select
            value={fixed ? 'inherit' : runsOn}
            disabled={fixed}
            onChange={(event) => setRunsOn(event.target.value)}
          >
            <option value="inherit" data-description={fixed ? undefined : projectDefault}>
              {fixed ? 'The chat’s copy of the code' : (plan.runnerName ?? 'Text replies only')}
            </option>
            {state.runners
              .filter((runner) => runner.enabled && runner.projectIds.includes(ticket.projectId))
              .map((runner) => (
                <option
                  key={runner.id}
                  value={`runner:${runner.id}`}
                  data-description={runner.online ? undefined : 'Offline'}
                >
                  {runner.name}
                </option>
              ))}
            {state.runnerPools.map((pool) => (
              <option key={pool.id} value={`pool:${pool.id}`} data-description="Pool">
                {pool.name}
              </option>
            ))}
            <option value="none">Text replies only</option>
          </Select>
        </label>
        <details>
          <summary>More options</summary>
          <label>
            Permissions, tools and skills
            <ProfilePicker
              state={state}
              value={profile}
              emptyLabel="Agent defaults"
              onChange={setProfile}
            />
          </label>
          <label>
            Chat
            <Select value={chat} onChange={(event) => setChat(event.target.value)}>
              <option value="new" data-description="Starts with the ticket as context">
                New chat
              </option>
              {chats.map((session) => (
                <option
                  key={session.id}
                  value={session.id}
                  data-description="Keeps its context and copy of the code"
                >
                  Continue · {session.title}
                </option>
              ))}
            </Select>
          </label>
        </details>
        {!modelReady && (
          <p role="status">
            This model isn’t connected. <a href="#/settings/providers">Connect a provider</a> or
            choose another model.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="assign-agent-actions">
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={working || !runtimeAvailable || !workflow || !modelReady}
          >
            {working ? 'Starting…' : 'Assign and start'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
