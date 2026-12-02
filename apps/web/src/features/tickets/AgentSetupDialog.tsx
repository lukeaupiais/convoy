import { Bot, Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { delegation } from './delegate';
import { handOff } from './hand-off';
import './assign-agent-dialog.css';

/**
 * What an agent needs before its first ticket in a project, in order: a model, somewhere to run
 * and a workflow. Each missing step has its own way to finish it; then the ticket can be assigned.
 */
export function AgentSetupDialog({
  state,
  ticket,
  agent,
  runtimeAvailable,
  close,
}: {
  state: RuntimeState;
  ticket: Ticket;
  agent: string;
  runtimeAvailable: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const plan = delegation(state, ticket);
  const project = state.projects.find((value) => value.id === ticket.projectId);
  const runners = state.runners.filter(
    (runner) => runner.enabled && runner.projectIds.includes(ticket.projectId),
  );
  const model = state.modelRoutes?.find((route) => route.id === plan.model)?.name ?? plan.model;

  async function act(work: () => Promise<unknown>, done = false) {
    setWorking(true);
    setError('');
    try {
      await work();
      if (done) dialog.current?.close();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(false);
    }
  }
  const step = (
    number: number,
    ready: boolean,
    title: string,
    detail: string,
    action?: React.ReactNode,
  ) => (
    <li className={ready ? 'is-ready' : undefined}>
      <span className="agent-setup-mark" aria-label={ready ? 'Done' : `Step ${number}`}>
        {ready ? <Check size={12} /> : number}
      </span>
      <span>
        {title}
        <small>{detail}</small>
      </span>
      {!ready && action}
    </li>
  );

  return (
    <dialog
      ref={dialog}
      className="assign-agent-dialog agent-setup-dialog"
      aria-labelledby={`agent-setup-${ticket.id}`}
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void act(
            () =>
              handOff(state, ticket, agent, {
                workflowId: plan.workflow!.id,
                workflowVersion: plan.workflow!.version ?? 1,
                model: plan.model,
                placement: { mode: 'inherit' },
              }),
            true,
          );
        }}
      >
        <h2 id={`agent-setup-${ticket.id}`}>
          <Bot size={16} aria-hidden="true" />
          Get {agent} ready for this project
        </h2>
        <ol className="agent-setup-steps">
          {step(
            1,
            !plan.missing.includes('model'),
            'Connect a model',
            plan.missing.includes('model') ? 'Agents think with a model you connect.' : model,
            <a className="secondary" href="#/settings/providers">
              Connect
            </a>,
          )}
          {step(
            2,
            !plan.missing.includes('runner'),
            'Choose where agents run',
            plan.runnerName ?? 'Agents need a computer to work on a copy of your code.',
            runners.length && project ? (
              <button
                type="button"
                className="primary"
                disabled={working || !runtimeAvailable}
                onClick={() =>
                  void act(() =>
                    command('setPlacement', {
                      projectId: project.id,
                      revision: project.revision,
                      placement: { mode: 'pinned', runnerId: runners[0].id },
                    }),
                  )
                }
              >
                Use {runners[0].name}
              </button>
            ) : (
              <a className="secondary" href="#/settings/environments">
                Add a runner
              </a>
            ),
          )}
          {step(
            3,
            !plan.missing.includes('workflow'),
            'Pick a workflow',
            plan.workflow?.name ?? 'The steps an agent follows, such as plan, build and review.',
            <a className="secondary" href="#/workflows">
              Choose a template
            </a>,
          )}
        </ol>
        {error && <p role="alert">{error}</p>}
        <div className="assign-agent-actions">
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={working || !runtimeAvailable || plan.missing.length > 0}
          >
            Assign and start
          </button>
        </div>
      </form>
    </dialog>
  );
}
