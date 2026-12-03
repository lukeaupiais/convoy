import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, MoreHorizontal, Plus } from 'lucide-react';
import type { RuntimeState } from '../../shared/api/runtime';
import { Menu } from '../../shared/ui/Menu';
import { WorkflowEditor, type WorkflowTemplate } from './WorkflowEditor';
import { NewWorkflowDialog } from './NewWorkflowDialog';
import { WorkflowRuns } from './WorkflowRuns';
import { Automations } from './Automations';
import { workflowOverview, workflowRunLabel, publishedWorkflowsForProject } from './workflow-runs';
import { formatDateTime } from '../../shared/lib/time';
import './workflow.css';
import './workflow-theme.css';
import './workflow-workspace.css';

type WorkflowPane = 'list' | 'workflow' | 'automations' | 'editor';

export function WorkflowWorkspace({
  state,
  projectId,
  workflowRunId,
  onOpenConversation,
  onOpenTicket,
  onRunChange,
}: {
  state: RuntimeState;
  projectId?: string;
  workflowRunId?: string;
  onOpenConversation?: (id: string) => void;
  onOpenTicket?: (id: number) => void;
  onRunChange?: (id?: string) => void;
}) {
  const [pane, setPane] = useState<WorkflowPane>(workflowRunId ? 'workflow' : 'list');
  const [selectedId, setSelectedId] = useState<string | undefined>(
    () => state.workflowRuns?.find((run) => run.id === workflowRunId)?.workflowId,
  );
  const [runId, setRunIdState] = useState(workflowRunId);
  function setRunId(id?: string) {
    setRunIdState(id);
    onRunChange?.(id);
  }
  const [startOpen, setStartOpen] = useState(false);
  const [editor, setEditor] = useState<{ id?: string; template?: WorkflowTemplate; key: number }>();
  const [choosing, setChoosing] = useState(false);
  const rows = projectId ? workflowOverview(state, projectId) : [];
  const canStart =
    projectId && selectedId
      ? publishedWorkflowsForProject(state, projectId).some((value) => value.id === selectedId)
      : false;
  useEffect(() => {
    setStartOpen(false);
  }, [pane, selectedId]);
  const selected = rows.find((row) => row.workflow.id === selectedId);
  // Each pane replaces the last one. When the control that had focus goes with it, focus Back,
  // or on the list the workflow that was just open (else New workflow).
  const workspace = useRef<HTMLElement>(null);
  const lastWorkflow = useRef<string | undefined>(undefined);
  if (selectedId) lastWorkflow.current = selectedId;
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    const root = workspace.current;
    const target =
      pane === 'list'
        ? (root?.querySelector<HTMLElement>(
            `[data-workflow-id="${CSS.escape(lastWorkflow.current ?? '')}"]`,
          ) ?? root?.querySelector<HTMLElement>('.workflow-create'))
        : root?.querySelector<HTMLElement>('.workflow-back');
    target?.focus();
  }, [pane]);
  const workflowChanged = useCallback((id: string) => {
    setEditor((previous) => (previous && previous.id !== id ? { ...previous, id } : previous));
    setSelectedId(id);
  }, []);
  function openRun(id: string) {
    setRunId(id);
    setSelectedId(state.workflowRuns?.find((run) => run.id === id)?.workflowId);
    setPane('workflow');
  }
  useEffect(() => {
    if (workflowRunId) openRun(workflowRunId);
  }, [workflowRunId]);
  function edit(id?: string, template?: WorkflowTemplate) {
    if (template || !editor || editor.id !== id)
      setEditor((previous) => ({ id, template, key: (previous?.key ?? 0) + 1 }));
    setSelectedId(id);
    setPane('editor');
  }
  function back() {
    if ((pane === 'editor' || pane === 'automations') && selectedId) setPane('workflow');
    else {
      setPane('list');
      setSelectedId(undefined);
      setRunId(undefined);
    }
  }

  return (
    <section ref={workspace} className="workflow-workspace" aria-label="Workflow workspace">
      <div className="workflow-workspace-nav">
        {pane !== 'list' && (
          <button className="workflow-back" type="button" onClick={back}>
            <ArrowLeft size={16} aria-hidden="true" />
            <span className="workflow-back-label">
              {(pane === 'editor' || pane === 'automations') && selectedId
                ? 'Back to workflow'
                : 'Back to workflows'}
            </span>
          </button>
        )}
        {pane === 'workflow' && (
          <strong className="workflow-context-name">
            {selected?.workflow.name ?? 'Workflow run'}
          </strong>
        )}
        {pane === 'automations' && (
          <strong className="workflow-context-name">
            {selected ? `Automations · ${selected.workflow.name}` : 'Automations'}
          </strong>
        )}
        {pane === 'workflow' && selected?.draft && (
          <span className="workflow-unsaved">
            {selected.published ? 'Unpublished changes' : 'Not published yet'}
          </span>
        )}
        {pane === 'list' && (
          <button
            className="primary workflow-create"
            disabled={!projectId}
            type="button"
            onClick={() => setChoosing(true)}
          >
            <Plus size={16} />
            New workflow
          </button>
        )}
        {pane === 'workflow' && (
          <button
            className="primary workflow-create"
            type="button"
            disabled={!canStart}
            aria-expanded={startOpen}
            onClick={() => setStartOpen((value) => !value)}
          >
            Run workflow
          </button>
        )}
        {(pane === 'list' || pane === 'workflow') && (
          <Menu
            key={`${pane}:${selectedId ?? ''}`}
            label="Workflow actions"
            className="workflow-actions-menu"
            trigger={<MoreHorizontal size={18} aria-hidden="true" />}
          >
            {selectedId && (
              <button type="button" role="menuitem" onClick={() => edit(selectedId)}>
                Edit workflow
              </button>
            )}
            <button type="button" role="menuitem" onClick={() => setPane('automations')}>
              Automations
            </button>
          </Menu>
        )}
      </div>
      <div className="workflow-workspace-panel">
        {pane === 'list' && (
          <div className="workflow-overview">
            {!projectId ? (
              <p className="field-hint">Choose a project to see its workflows.</p>
            ) : !rows.length ? (
              <p className="field-hint">
                No workflows in this project yet. Use New workflow to set out the steps a ticket
                goes through.
              </p>
            ) : (
              <ul className="workflow-overview-list">
                {rows.map(({ workflow, latestRun, published }) => (
                  <li key={workflow.id}>
                    <button
                      className="workflow-overview-entry"
                      data-workflow-id={workflow.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(workflow.id);
                        setRunId(undefined);
                        setPane('workflow');
                      }}
                    >
                      <strong>{workflow.name}</strong>
                      <span
                        className={`workflow-overview-status ${latestRun && ['failed', 'interrupted'].includes(latestRun.status) ? 'is-failed' : latestRun?.status === 'waiting_gate' ? 'is-waiting' : ''}`}
                      >
                        {latestRun
                          ? workflowRunLabel(latestRun)
                          : published
                            ? 'No runs'
                            : 'Not published yet'}
                      </span>
                      {latestRun && (
                        <time dateTime={latestRun.startedAt}>
                          {formatDateTime(latestRun.startedAt)}
                        </time>
                      )}
                      <ArrowRight size={16} className="workflow-row-arrow" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {pane === 'workflow' && selected && !selected.published && (
          <div className="workflow-unpublished">
            <p>No runs yet. Edit the workflow and apply your changes to run it.</p>
            <button className="secondary" type="button" onClick={() => edit(selected.workflow.id)}>
              Edit workflow
            </button>
          </div>
        )}
        {pane === 'workflow' && (!selected || selected.published) && (
          <WorkflowRuns
            key={selectedId ?? 'run'}
            state={state}
            projectId={projectId}
            workflowId={selectedId}
            initialRunId={runId}
            onOpenConversation={onOpenConversation}
            onOpenTicket={onOpenTicket}
            onOpenRun={openRun}
            startOpen={startOpen}
            closeStart={() => setStartOpen(false)}
          />
        )}
        {pane === 'automations' && (
          <div className="workflow-automations-pane">
            <Automations
              key={`${projectId}:${selectedId}`}
              state={state}
              projectId={projectId}
              workflowId={selectedId}
            />
          </div>
        )}
        {editor && (
          <div className="workflow-editor-pane" hidden={pane !== 'editor'}>
            <WorkflowEditor
              key={editor.key}
              state={state}
              initialWorkflowId={editor.id}
              template={editor.template}
              onWorkflowChange={workflowChanged}
            />
          </div>
        )}
      </div>
      {choosing && (
        <NewWorkflowDialog
          onChoose={(template) => {
            setChoosing(false);
            edit(undefined, template);
          }}
          onClose={() => setChoosing(false)}
        />
      )}
    </section>
  );
}
