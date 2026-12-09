import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, MoreHorizontal, Plus } from 'lucide-react';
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

type WorkflowPane = 'list' | 'workflow' | 'automations';
type WorkflowTab = 'editor' | 'runs';

function useSlot(id: string) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(id)), [id]);
  return slot;
}

/**
 * Workflows like n8n: a list, then one page per workflow with Editor and Runs tabs. The page's
 * breadcrumb, tabs and actions sit in the top bar.
 */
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
  const [tab, setTab] = useState<WorkflowTab>(workflowRunId ? 'runs' : 'editor');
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
  const contextSlot = useSlot('workflow-context-slot');
  const actionsSlot = useSlot('workflow-actions-slot');
  const rows = projectId ? workflowOverview(state, projectId) : [];
  const canStart =
    projectId && selectedId
      ? publishedWorkflowsForProject(state, projectId).some((value) => value.id === selectedId)
      : false;
  useEffect(() => {
    setStartOpen(false);
  }, [pane, tab, selectedId]);
  const selected = rows.find((row) => row.workflow.id === selectedId);
  const runCount = selectedId
    ? (state.workflowRuns ?? []).filter(
        (run) => run.projectId === projectId && run.workflowId === selectedId,
      ).length
    : 0;
  // Each pane replaces the last one. When the control that had focus goes with it, focus the
  // breadcrumb, or on the list the workflow that was just open (else New workflow).
  const workspace = useRef<HTMLElement>(null);
  const lastWorkflow = useRef<string | undefined>(undefined);
  if (selectedId) lastWorkflow.current = selectedId;
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    const target =
      pane === 'list'
        ? (workspace.current?.querySelector<HTMLElement>(
            `[data-workflow-id="${CSS.escape(lastWorkflow.current ?? '')}"]`,
          ) ?? actionsSlot?.querySelector<HTMLElement>('.workflow-create'))
        : contextSlot?.querySelector<HTMLElement>('.workflow-crumb-link');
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
    setTab('runs');
  }
  useEffect(() => {
    if (workflowRunId) openRun(workflowRunId);
  }, [workflowRunId]);
  function open(id?: string, template?: WorkflowTemplate) {
    if (template || !editor || editor.id !== id)
      setEditor((previous) => ({ id, template, key: (previous?.key ?? 0) + 1 }));
    setSelectedId(id);
    setRunId(undefined);
    setPane('workflow');
    setTab('editor');
  }
  function toList() {
    setPane('list');
    setSelectedId(undefined);
    setRunId(undefined);
  }
  const name = selected?.workflow.name || 'New workflow';
  const automationsItem = (
    <button type="button" role="menuitem" onClick={() => setPane('automations')}>
      Automations
    </button>
  );

  return (
    <section
      ref={workspace}
      className={`workflow-workspace is-${pane}`}
      aria-label="Workflow workspace"
    >
      {contextSlot &&
        createPortal(
          <nav className="workflow-crumbs" aria-label="Workflow">
            {pane === 'list' ? (
              <strong>Workflows</strong>
            ) : (
              <>
                <button type="button" className="workflow-crumb-link" onClick={toList}>
                  Workflows
                </button>
                {selectedId && (
                  <>
                    <span aria-hidden="true">/</span>
                    {pane === 'automations' ? (
                      <button
                        type="button"
                        className="workflow-crumb-link"
                        onClick={() => setPane('workflow')}
                      >
                        {name}
                      </button>
                    ) : (
                      <strong className="workflow-context-name">{name}</strong>
                    )}
                  </>
                )}
                {pane === 'workflow' && !selectedId && (
                  <>
                    <span aria-hidden="true">/</span>
                    <strong className="workflow-context-name">{name}</strong>
                  </>
                )}
                {pane === 'automations' && (
                  <>
                    <span aria-hidden="true">/</span>
                    <strong>Automations</strong>
                  </>
                )}
              </>
            )}
            {pane === 'workflow' && (
              <div className="workflow-tabs" role="tablist" aria-label="Workflow view">
                {(['editor', 'runs'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={tab === value}
                    className={tab === value ? 'is-selected' : ''}
                    onClick={() => setTab(value)}
                  >
                    {value === 'editor' ? 'Editor' : 'Runs'}
                    {value === 'runs' && runCount > 0 && <span>{runCount}</span>}
                  </button>
                ))}
              </div>
            )}
          </nav>,
          contextSlot,
        )}
      {actionsSlot &&
        (pane === 'list' || (pane === 'workflow' && tab === 'runs')) &&
        createPortal(
          <>
            {pane === 'list' ? (
              <button
                className="primary workflow-create"
                disabled={!projectId}
                type="button"
                onClick={() => setChoosing(true)}
              >
                <Plus size={15} aria-hidden="true" />
                New workflow
              </button>
            ) : (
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
            <Menu
              key={`${pane}:${selectedId ?? ''}`}
              label="Workflow actions"
              className="workflow-actions-menu"
              trigger={<MoreHorizontal size={18} aria-hidden="true" />}
            >
              {automationsItem}
            </Menu>
          </>,
          actionsSlot,
        )}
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
                      onClick={() => open(workflow.id)}
                    >
                      <strong>{workflow.name}</strong>
                      <span
                        className={`workflow-overview-status ${latestRun && ['failed', 'interrupted'].includes(latestRun.status) ? 'is-failed' : latestRun?.status === 'waiting_gate' ? 'is-waiting' : ''}`}
                      >
                        {latestRun
                          ? workflowRunLabel(latestRun)
                          : published
                            ? 'No runs'
                            : 'Not published'}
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
        {pane === 'workflow' && tab === 'runs' && selected && !selected.published && (
          <div className="workflow-unpublished">
            <p>No runs yet. Publish this workflow in the Editor to run it.</p>
          </div>
        )}
        {pane === 'workflow' && tab === 'runs' && (!selected || selected.published) && (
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
          <div className="workflow-editor-pane" hidden={pane !== 'workflow' || tab !== 'editor'}>
            <WorkflowEditor
              key={editor.key}
              state={state}
              initialWorkflowId={editor.id}
              template={editor.template}
              onWorkflowChange={workflowChanged}
              actionsSlot={pane === 'workflow' && tab === 'editor' ? actionsSlot : null}
              menuItems={automationsItem}
            />
          </div>
        )}
      </div>
      {choosing && (
        <NewWorkflowDialog
          onChoose={(template) => {
            setChoosing(false);
            open(undefined, template);
          }}
          onClose={() => setChoosing(false)}
        />
      )}
    </section>
  );
}
