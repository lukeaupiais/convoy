import { Bot, Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { AuthControls, connectEndpoint } from '../providers';
import { publishWorkflowTemplate, workflowTemplates } from '../workflows';
import { delegation } from './delegate';
import { handOff } from './hand-off';
import './assign-agent-dialog.css';

/**
 * What an agent needs before its first ticket in a project, in order: a model, somewhere to run
 * and a workflow. The first missing step opens in place, so setup never leaves the ticket; then
 * the ticket can be assigned.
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
  const [template, setTemplate] = useState(workflowTemplates[0].id);
  const [endpoint, setEndpoint] = useState('');
  const [key, setKey] = useState('');
  const [folder, setFolder] = useState('');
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
  // Only the first missing step opens; the ones after it wait their turn.
  const open = plan.missing[0];
  const step = (
    number: number,
    ready: boolean,
    title: string,
    detail: string,
    body?: React.ReactNode,
  ) => (
    <li className={ready ? 'is-ready' : undefined}>
      <span className="agent-setup-mark" aria-label={ready ? 'Done' : `Step ${number}`}>
        {ready ? <Check size={12} /> : number}
      </span>
      <span>
        {title}
        <small>{detail}</small>
        {!ready && body && <div className="agent-setup-body">{body}</div>}
      </span>
    </li>
  );
  const folderRunner = () => {
    const repository = folder.trim();
    if (!project || !repository) return;
    const local = state.environments?.find((value) => value.kind === 'local' && value.enabled);
    void act(async () => {
      const runner = (
        await command('registerRunner', {
          ...(local ? { environmentId: local.id } : { kind: 'local' as const }),
          name: repository.split('/').filter(Boolean).at(-1) ?? 'This computer',
          repository,
          projectIds: [project.id],
        })
      ).result;
      await command('setPlacement', {
        projectId: project.id,
        revision: project.revision,
        placement: { mode: 'pinned', runnerId: runner.id },
      });
    });
  };
  const connectKey = () => {
    if (!endpoint.trim()) return;
    void act(async () => {
      await connectEndpoint(state, endpoint.trim(), key);
      setKey('');
    });
  };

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
          void act(async () => {
            const workflow =
              plan.workflow ??
              (await publishWorkflowTemplate(template, {
                organizationId: project?.organizationId,
                teamId: project?.teamId,
                projectId: ticket.projectId,
              }));
            await handOff(state, ticket, agent, {
              workflowId: workflow.id,
              workflowVersion: workflow.version ?? 1,
              model: plan.model,
              placement: { mode: 'inherit' },
            });
          }, true);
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
            open === 'model' && (
              <>
                <AuthControls state={state} signInLabel="Sign in with ChatGPT" />
                <details className="agent-setup-more">
                  <summary>Use an API key or a local model instead</summary>
                  <div className="agent-setup-form">
                    <label>
                      Endpoint
                      <input
                        type="url"
                        value={endpoint}
                        onChange={(event) => setEndpoint(event.target.value)}
                        placeholder="https://api.openai.com/v1"
                      />
                    </label>
                    <label>
                      Key
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={key}
                        onChange={(event) => setKey(event.target.value)}
                        placeholder="Leave empty for a local model"
                      />
                    </label>
                    <div>
                      <button
                        type="button"
                        className="secondary"
                        disabled={working || !runtimeAvailable || !endpoint.trim()}
                        onClick={connectKey}
                      >
                        {working ? 'Connecting…' : 'Connect'}
                      </button>
                    </div>
                  </div>
                </details>
              </>
            ),
          )}
          {step(
            2,
            !plan.missing.includes('runner'),
            'Choose where agents run',
            plan.runnerName ??
              (open === 'runner'
                ? 'Agents work on a copy of this folder, never the folder itself.'
                : 'Agents need a computer to work on a copy of your code.'),
            open === 'runner' && project && (
              <>
                {runners.length > 0 && (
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
                )}
                {!runners.length && (
                  <div className="agent-setup-folder">
                    <label>
                      Folder with your code on this computer
                      <input
                        value={folder}
                        onChange={(event) => setFolder(event.target.value)}
                        placeholder="/home/you/code/project"
                      />
                    </label>
                    <button
                      type="button"
                      className="primary"
                      disabled={working || !runtimeAvailable || !folder.trim()}
                      onClick={folderRunner}
                    >
                      {working ? 'Checking…' : 'Use this folder'}
                    </button>
                  </div>
                )}
                <a className="agent-setup-link" href="#/settings/environments">
                  Use a server over SSH instead
                </a>
              </>
            ),
          )}
          {step(
            3,
            !plan.missing.includes('workflow'),
            'Pick a workflow',
            plan.workflow?.name ??
              (open === 'workflow'
                ? 'You can change it later in Workflows.'
                : 'The steps an agent follows, such as plan, build and review.'),
            open === 'workflow' && (
              <fieldset className="agent-setup-templates">
                <legend className="sr-only">Workflow</legend>
                {workflowTemplates.map((value) => (
                  <label key={value.id}>
                    <input
                      type="radio"
                      name="template"
                      checked={template === value.id}
                      onChange={() => setTemplate(value.id)}
                    />
                    <span>
                      {value.name}
                      <small>{value.steps}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
            ),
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
            disabled={
              working || !runtimeAvailable || plan.missing.some((gap) => gap !== 'workflow')
            }
          >
            Assign and start
          </button>
        </div>
      </form>
    </dialog>
  );
}
