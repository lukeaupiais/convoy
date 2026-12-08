import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal, Plus, X, Zap } from 'lucide-react';
import {
  command,
  type AutomationRule,
  type Board,
  type RuntimeState,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { Menu } from '../../shared/ui/Menu';
import { Select } from '../../shared/ui/Select';
import {
  boardRules,
  eventId,
  ruleEvents,
  ruleFields,
  ruleSentence,
  sentenceText,
  type SentencePart,
} from './board-rules';
import { publishedWorkflowsForProject } from './workflow-runs';
import './board-rules.css';

type Props = {
  state: RuntimeState;
  board: Board;
  /** A column's rules only; its new rules start when a ticket enters it. */
  columnId?: string;
  runtimeAvailable: boolean;
};
type Draft = Omit<AutomationRule, 'id' | 'organizationId' | 'principal' | 'revision'> & {
  id?: string;
};

const organizationOf = (state: RuntimeState, projectId: string) =>
  state.projects.find((value) => value.id === projectId)?.organizationId ?? 'personal';

function Sentence({ parts }: { parts: SentencePart[] }) {
  return (
    <span>
      {parts.map((part, index) =>
        part.strong ? <b key={index}>{part.text}</b> : <span key={index}>{part.text}</span>,
      )}
    </span>
  );
}

/** A rule written as one sentence of dropdowns: When … if … start …. */
function RuleEditor({
  state,
  board,
  columnId,
  rule,
  done,
}: Omit<Props, 'runtimeAvailable'> & { rule?: AutomationRule; done: () => void }) {
  const projectId = rule?.projectId ?? board.projectIds[0];
  const workflows = publishedWorkflowsForProject(state, projectId);
  const [draft, setDraft] = useState<Draft>(() =>
    rule
      ? {
          id: rule.id,
          name: rule.name,
          projectId,
          when: structuredClone(rule.when),
          if: structuredClone(rule.if),
          then: structuredClone(rule.then),
          ...(rule.concurrency ? { concurrency: structuredClone(rule.concurrency) } : {}),
          enabled: rule.enabled,
        }
      : {
          name: '',
          projectId,
          when: {
            event: 'ticket_moved',
            boardId: board.id,
            columnId: columnId ?? board.columns[0]?.id,
          },
          if: [],
          then: {
            action: 'start_workflow',
            workflowId: workflows[0]?.id ?? '',
            workflowVersion: workflows[0]?.version ?? 1,
          },
          enabled: true,
        },
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const event = eventId(draft.when.event);
  const setEvent = (value: string) =>
    setDraft((current) => ({
      ...current,
      // Created and updated happen to a project's tickets, not on one board.
      when:
        value === 'ticket_moved'
          ? {
              event: value,
              boardId: board.id,
              columnId: current.when.columnId ?? columnId ?? board.columns[0]?.id,
            }
          : { event: value },
    }));
  const setCondition = (index: number, patch: Partial<Draft['if'][number]>) =>
    setDraft((current) => ({
      ...current,
      if: current.if.map((value, at) => (at === index ? { ...value, ...patch } : value)),
    }));
  async function save() {
    setSaving(true);
    setError('');
    try {
      await command('saveAutomation', {
        organizationId: organizationOf(state, projectId),
        rule: { ...draft, name: sentenceText(ruleSentence(state, board, draft)).slice(0, 120) },
        revision: rule?.revision ?? 0,
      });
      done();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }
  return (
    <form
      className="board-rule-editor"
      onSubmit={(submit) => {
        submit.preventDefault();
        void save();
      }}
    >
      <div className="board-rule-line">
        When
        <Select
          aria-label="When"
          className="board-rule-pick"
          value={event}
          onChange={(change) => setEvent(change.target.value)}
        >
          {ruleEvents.map((value) => (
            <option key={value.id} value={value.id}>
              {value.label}
            </option>
          ))}
        </Select>
        {event === 'ticket_moved' && (
          <Select
            aria-label="Column"
            className="board-rule-pick"
            value={draft.when.columnId ?? ''}
            onChange={(change) =>
              setDraft((current) => ({
                ...current,
                when: { ...current.when, columnId: change.target.value },
              }))
            }
          >
            {board.columns.map((column) => (
              <option key={column.id} value={column.id}>
                {column.name}
              </option>
            ))}
          </Select>
        )}
        {draft.if.map((condition, index) => (
          <span key={index} className="board-rule-condition">
            {index ? 'and' : 'if its'}
            <Select
              aria-label="Field"
              className="board-rule-pick"
              value={condition.field}
              onChange={(change) => setCondition(index, { field: change.target.value, value: '' })}
            >
              {ruleFields.map((field) => (
                <option key={field.id} value={field.id}>
                  {field.label}
                </option>
              ))}
            </Select>
            is
            {condition.field === 'status' ? (
              <Select
                aria-label="Status"
                className="board-rule-pick"
                value={String(condition.value ?? '')}
                onChange={(change) => setCondition(index, { value: change.target.value })}
              >
                <option value="">choose</option>
                {board.columns.map((column) => (
                  <option key={column.id} value={column.value ?? column.name}>
                    {column.name}
                  </option>
                ))}
              </Select>
            ) : (
              <input
                aria-label="Type"
                className="board-rule-text"
                placeholder="Bug"
                value={String(condition.value ?? '')}
                onChange={(change) => setCondition(index, { value: change.target.value })}
              />
            )}
            <button
              type="button"
              className="board-rule-icon"
              aria-label="Remove condition"
              onClick={() =>
                setDraft((current) => ({
                  ...current,
                  if: current.if.filter((_, at) => at !== index),
                }))
              }
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ))}
        <button
          type="button"
          className="board-rule-link"
          onClick={() =>
            setDraft((current) => ({
              ...current,
              if: [...current.if, { field: 'workType', operator: 'equals', value: '' }],
            }))
          }
        >
          <Plus size={12} aria-hidden="true" /> if…
        </button>
      </div>
      <div className="board-rule-line">
        start
        <Select
          aria-label="Workflow"
          className="board-rule-pick"
          value={draft.then.workflowId}
          onChange={(change) => {
            const workflow = workflows.find((value) => value.id === change.target.value);
            setDraft((current) => ({
              ...current,
              then: {
                ...current.then,
                workflowId: change.target.value,
                workflowVersion: workflow?.version ?? 1,
              },
            }));
          }}
        >
          {!workflows.length && <option value="">no published workflows</option>}
          {workflows.map((workflow) => (
            <option key={workflow.id} value={workflow.id}>
              {workflow.name}
            </option>
          ))}
        </Select>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="board-rule-actions">
        <button type="button" className="secondary" onClick={done}>
          Cancel
        </button>
        <button
          type="submit"
          className="primary"
          disabled={
            saving || !draft.then.workflowId || draft.if.some((value) => value.value === '')
          }
        >
          {rule ? 'Save' : 'Add'}
        </button>
      </div>
    </form>
  );
}

function RuleRow({
  state,
  board,
  rule,
  runtimeAvailable,
  edit,
}: Omit<Props, 'columnId'> & { rule: AutomationRule; edit: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const parts = ruleSentence(state, board, rule);
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  const { id, organizationId, principal, revision, ...input } = rule;
  return (
    <li className={rule.enabled ? '' : 'is-off'}>
      <button
        type="button"
        role="switch"
        className="board-rule-switch"
        aria-checked={rule.enabled}
        aria-label={`${sentenceText(parts)}: ${rule.enabled ? 'on' : 'off'}`}
        disabled={busy || !runtimeAvailable}
        onClick={() =>
          void run(() =>
            command('saveAutomation', {
              organizationId,
              rule: { id, ...input, enabled: !rule.enabled },
              revision,
            }),
          )
        }
      />
      <Sentence parts={parts} />
      {runtimeAvailable && (
        <Menu label="Rule options" className="board-rule-menu">
          <button type="button" role="menuitem" onClick={edit}>
            Edit
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() =>
              void (async () => {
                if (
                  await confirmAction('Delete this rule? It won’t start any more runs.', {
                    confirmLabel: 'Delete',
                  })
                )
                  await run(() => command('deleteAutomation', { id, revision }));
              })()
            }
          >
            Delete
          </button>
        </Menu>
      )}
      {error && (
        <p role="alert" className="board-rule-error">
          {error}
        </p>
      )}
    </li>
  );
}

/** The board's ϟ: its rules as sentences, each with an on/off switch, and Add rule. */
export function BoardRules({ state, board, columnId, runtimeAvailable }: Props) {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Once the popover opens it holds the column menu open; closing it closes both.
  if (open && menuOpen) setMenuOpen(false);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [position, setPosition] = useState({ left: 12, top: 12, maxHeight: 400 });
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const column = board.columns.find((value) => value.id === columnId);
  const rules = boardRules(state, board, columnId);
  function close() {
    setOpen(false);
    setEditing(null);
    const button = trigger.current;
    if (button?.isConnected && button.getClientRects().length) button.focus();
    else button?.closest('.custom-column')?.querySelector<HTMLElement>('summary, button')?.focus();
  }
  useLayoutEffect(() => {
    if (!open) return;
    const invoker = trigger.current;
    const update = () => {
      const rect = invoker?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(400, window.innerWidth - 24);
      const top = Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 220));
      setPosition({
        left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
        top,
        maxHeight: window.innerHeight - top - 12,
      });
    };
    update();
    heading.current?.focus();
    // Dropdowns and confirmations open in their own layers; a click there isn't outside.
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (
        !panel.current?.contains(target) &&
        !invoker?.contains(target) &&
        !target.closest?.('.select-popover, .select-scrim, dialog')
      ) {
        setOpen(false);
        setEditing(null);
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', outside);
    const currentPanel = panel.current;
    currentPanel?.addEventListener('keydown', key);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      currentPanel?.removeEventListener('keydown', key);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);
  const button = (
    <button
      ref={trigger}
      type="button"
      className="board-workflow-trigger"
      aria-label={columnId ? `Rules for ${column?.name ?? 'column'}` : 'Board rules'}
      title="Rules"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      onClick={() => (open ? close() : setOpen(true))}
    >
      {columnId && !rules.length ? (
        'Rules'
      ) : columnId ? (
        <Zap size={15} />
      ) : (
        <>
          <Zap size={14} aria-hidden="true" /> Rules
        </>
      )}
    </button>
  );
  return (
    <>
      {columnId && !rules.length ? (
        // The menu stays open while its popover is, because the popover anchors to its button.
        <Menu
          label={`Column options for ${column?.name ?? 'column'}`}
          className="board-workflow-menu"
          trigger={<MoreHorizontal size={15} aria-hidden="true" />}
          open={menuOpen || open}
          onOpenChange={setMenuOpen}
          closeOnSelect={false}
        >
          {button}
        </Menu>
      ) : (
        button
      )}
      {open &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="dialog"
            aria-labelledby={`${id}-title`}
            className="board-rules"
            style={position}
          >
            <h2 className="sr-only" ref={heading} tabIndex={-1} id={`${id}-title`}>
              {columnId ? `Rules for ${column?.name ?? 'column'}` : 'Board rules'}
            </h2>
            <ul>
              {rules.map((rule) =>
                editing === rule.id ? (
                  <li key={rule.id} className="is-editing">
                    <RuleEditor
                      {...{ state, board, columnId, rule }}
                      done={() => setEditing(null)}
                    />
                  </li>
                ) : (
                  <RuleRow
                    key={rule.id}
                    {...{ state, board, rule, runtimeAvailable }}
                    edit={() => setEditing(rule.id)}
                  />
                ),
              )}
            </ul>
            {editing === 'new' ? (
              <RuleEditor {...{ state, board, columnId }} done={() => setEditing(null)} />
            ) : (
              runtimeAvailable && (
                <button type="button" className="board-rule-add" onClick={() => setEditing('new')}>
                  <Plus size={13} aria-hidden="true" /> Add rule
                </button>
              )
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
