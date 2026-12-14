import { useEffect, useRef, useState } from 'react';
import {
  command,
  type RuntimeState,
  type AutomationRule,
  type WorkflowJsonSchema,
} from '../../shared/api/runtime';
import { workflowSelectionOptions, publishedWorkflowsForProject } from './workflow-runs';
import { parseActivityJsonEdit } from './workflow-authoring';
import { Select } from '../../shared/ui/Select';
import { NumberInput } from '../../shared/ui/NumberInput';
import { formatDateTime } from '../../shared/lib/time';
import { errorMessage } from '../../shared/lib/error';
import { humanize } from '../../shared/lib/humanize';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
type Input = Omit<AutomationRule, 'id' | 'organizationId' | 'principal' | 'revision'> & {
  id?: string;
};

function ruleInput(rule: AutomationRule): Input {
  return {
    id: rule.id,
    name: rule.name,
    projectId: rule.projectId,
    when: structuredClone(rule.when),
    if: structuredClone(rule.if),
    then: structuredClone(rule.then),
    concurrency: rule.concurrency ? structuredClone(rule.concurrency) : undefined,
    enabled: rule.enabled,
  };
}

/** What happens to a new run once the limit is reached. A limit with "independent" behaves the same. */
function overflowPolicy(rule: Input): 'reject' | 'hold' | 'queue' {
  const concurrency = rule.concurrency;
  if (!concurrency) return 'hold';
  return concurrency.policy === 'independent'
    ? (concurrency.overflowPolicy ?? 'hold')
    : concurrency.policy;
}

type ScheduleDraft = {
  /** Set when editing a saved schedule. */
  saved?: { id: string; revision: number; enabled: boolean; anchorAt?: string };
  /** An edited schedule keeps its saved workflow input until the workflow changes. */
  keepInput?: boolean;
  name: string;
  projectId: string;
  workflowId: string;
  workflowVersion: number;
  runInput: Record<string, unknown>;
  kind: 'interval' | 'calendar';
  everySeconds: number;
  frequency: 'daily' | 'weekly' | 'monthly';
  localTime: string;
  timeZone: string;
  weekday: number;
  dayOfMonth: number;
  missedPolicy: 'skip' | 'coalesce_once' | 'catchUp';
  maxFirings: number;
};
function initialInput(schema: WorkflowJsonSchema) {
  if (schema.enum?.length) return schema.enum[0];
  if (schema.type === 'object') return {};
  if (schema.type === 'array') return [];
  if (schema.type === 'boolean') return false;
  if (schema.type === 'number' || schema.type === 'integer')
    return Math.max(
      schema.minimum ?? 0,
      schema.type === 'integer' ? Math.ceil(schema.minimum ?? 0) : 0,
    );
  if (schema.type === 'null') return null;
  return '';
}
function compatibleEventField(
  field: NonNullable<RuntimeState['workflowEventDescriptors']>[number]['payload'][number],
  schema: WorkflowJsonSchema,
) {
  return (
    (field.type === schema.type || (field.type === 'enum' && schema.type === 'string')) &&
    (!schema.enum ||
      (field.type === 'enum' && field.values?.every((value) => schema.enum?.includes(value))))
  );
}
export function Automations({
  state,
  projectId,
  workflowId,
}: {
  state: RuntimeState;
  projectId?: string;
  workflowId?: string;
}) {
  const [editing, setEditing] = useState<Input | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState<ScheduleDraft | null>(null);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  // When a form closes (Save, Cancel, Delete), put focus back on what opened it.
  const opener = useRef<HTMLElement | null>(null);
  const formOpen = Boolean(editing || scheduleDraft);
  useEffect(() => {
    if (formOpen) return;
    const target = opener.current;
    if (target?.isConnected && document.activeElement === document.body) target.focus();
  }, [formOpen]);
  const [jsonInputDrafts, setJsonInputDrafts] = useState<Record<string, string>>({});
  const [jsonInputErrors, setJsonInputErrors] = useState<Record<string, string>>({});
  const capabilities = state.automationCapabilities;
  const defaultDefinition =
    projectId && workflowId
      ? publishedWorkflowsForProject(state, projectId).find((value) => value.id === workflowId)
      : undefined;
  const project = state.projects.find((p) => p.id === editing?.projectId);
  const event = capabilities?.events.find((e) => e.id === editing?.when.event);
  const eventRef = event?.descriptorId ?? event?.id;
  const eventRevisions = (state.workflowEventDescriptors ?? []).filter(
    (descriptor) =>
      descriptor.id === eventRef || descriptor.aliases.includes(editing?.when.event ?? ''),
  );
  const selectedEventDescriptor =
    eventRevisions.find((descriptor) => descriptor.revision === editing?.when.eventRevision) ??
    eventRevisions.reduce<(typeof eventRevisions)[number] | undefined>(
      (latest, descriptor) =>
        !latest || descriptor.revision > latest.revision ? descriptor : latest,
      undefined,
    );
  const eventPayload = selectedEventDescriptor?.payload ?? event?.payload;
  const scheduleProject = state.projects.find((p) => p.id === scheduleDraft?.projectId);
  const workflows = state.workflows.filter(
    (w) =>
      w.organizationId === project?.organizationId &&
      (!w.projectId || w.projectId === project?.id) &&
      (!w.teamId || w.teamId === project?.teamId),
  );
  const selectedWorkflow = workflows.find(
    (value) =>
      value.id === editing?.then.workflowId && value.version === editing.then.workflowVersion,
  );
  const scheduleWorkflows = state.workflows.filter(
    (w) =>
      w.organizationId === scheduleProject?.organizationId &&
      (!w.projectId || w.projectId === scheduleProject?.id) &&
      (!w.teamId || w.teamId === scheduleProject?.teamId),
  );
  const selectedScheduleWorkflow = scheduleWorkflows.find(
    (value) =>
      value.id === scheduleDraft?.workflowId && value.version === scheduleDraft.workflowVersion,
  );
  const missingAutomationInputs = (selectedWorkflow?.runInputSchema?.required ?? []).some(
    (key) => !Object.hasOwn(editing?.then.inputBindings ?? {}, key),
  );
  const missingScheduleInputs =
    !scheduleDraft?.keepInput &&
    (selectedScheduleWorkflow?.runInputSchema?.required ?? []).some(
      (key) => !Object.hasOwn(scheduleDraft?.runInput ?? {}, key),
    );
  const hasInvalidJsonDraft = Object.values(jsonInputErrors).some(Boolean);
  function begin(rule?: AutomationRule) {
    setScheduleDraft(null);
    setRevision(rule?.revision ?? 0);
    setMessage('');
    setJsonInputDrafts({});
    setJsonInputErrors({});
    setEditing(
      rule
        ? ruleInput(rule)
        : {
            name: '',
            projectId: projectId ?? state.projects[0]?.id ?? '',
            when: { event: '' },
            if: [],
            then: {
              action: 'start_workflow',
              workflowId: defaultDefinition?.id ?? '',
              workflowVersion: defaultDefinition?.version ?? 1,
            },
            enabled: true,
          },
    );
  }
  async function saveSchedule() {
    if (
      !scheduleDraft ||
      !scheduleProject ||
      !scheduleDraft.workflowId ||
      missingScheduleInputs ||
      hasInvalidJsonDraft
    )
      return;
    setSaving(true);
    setMessage('');
    try {
      const saved = scheduleDraft.saved;
      await command('saveWorkflowSchedule', {
        ...(saved ? { id: saved.id, revision: saved.revision } : {}),
        name: scheduleDraft.name,
        projectId: scheduleDraft.projectId,
        workflowId: scheduleDraft.workflowId,
        workflowVersion: scheduleDraft.workflowVersion,
        // Leaving runInput out keeps the input the schedule already has.
        ...(scheduleDraft.keepInput ? {} : { runInput: scheduleDraft.runInput }),
        schedule:
          scheduleDraft.kind === 'interval'
            ? {
                kind: 'interval',
                everySeconds: scheduleDraft.everySeconds,
                anchorAt: saved?.anchorAt ?? new Date().toISOString(),
              }
            : {
                kind: 'calendar',
                frequency: scheduleDraft.frequency,
                localTime: scheduleDraft.localTime,
                timeZone: scheduleDraft.timeZone,
                ...(scheduleDraft.frequency === 'weekly' ? { weekday: scheduleDraft.weekday } : {}),
                ...(scheduleDraft.frequency === 'monthly'
                  ? { dayOfMonth: scheduleDraft.dayOfMonth }
                  : {}),
              },
        missedFirePolicy:
          scheduleDraft.missedPolicy === 'catchUp'
            ? { catchUp: { maxFirings: scheduleDraft.maxFirings } }
            : scheduleDraft.missedPolicy,
        enabled: saved?.enabled ?? true,
      });
      setScheduleDraft(null);
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  async function deleteSchedule() {
    const saved = scheduleDraft?.saved;
    if (
      !saved ||
      !(await confirmAction('Delete this schedule? It won’t start any more runs.', {
        confirmLabel: 'Delete',
      }))
    )
      return;
    setSaving(true);
    setMessage('');
    try {
      await command('deleteWorkflowSchedule', { id: saved.id, revision: saved.revision });
      setScheduleDraft(null);
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  function editSchedule(schedule: NonNullable<RuntimeState['workflowSchedules']>['items'][number]) {
    const timing = schedule.schedule as {
      kind: 'interval' | 'calendar';
      everySeconds?: number;
      anchorAt?: string;
      frequency?: ScheduleDraft['frequency'];
      localTime?: string;
      timeZone?: string;
      weekday?: number;
      dayOfMonth?: number;
    };
    const missed = schedule.missedFirePolicy;
    setEditing(null);
    setJsonInputDrafts({});
    setJsonInputErrors({});
    setScheduleDraft({
      saved: {
        id: schedule.id,
        revision: schedule.revision,
        enabled: schedule.enabled,
        anchorAt: timing.anchorAt,
      },
      keepInput: true,
      name: schedule.name,
      projectId: schedule.projectId,
      workflowId: schedule.workflowId,
      workflowVersion: schedule.workflowVersion,
      runInput: {},
      kind: timing.kind,
      everySeconds: timing.everySeconds ?? 3600,
      frequency: timing.frequency ?? 'daily',
      localTime: timing.localTime ?? '09:00',
      timeZone: timing.timeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
      weekday: timing.weekday ?? 1,
      dayOfMonth: timing.dayOfMonth ?? 1,
      missedPolicy: typeof missed === 'object' ? 'catchUp' : missed,
      maxFirings: typeof missed === 'object' ? missed.catchUp.maxFirings : 3,
    });
  }
  async function toggleSchedule(
    schedule: NonNullable<RuntimeState['workflowSchedules']>['items'][number],
  ) {
    setSaving(true);
    setMessage('');
    try {
      // runInput is left out, so the schedule keeps the input it already has.
      await command('saveWorkflowSchedule', {
        id: schedule.id,
        revision: schedule.revision,
        name: schedule.name,
        projectId: schedule.projectId,
        workflowId: schedule.workflowId,
        workflowVersion: schedule.workflowVersion,
        schedule: schedule.schedule,
        missedFirePolicy: schedule.missedFirePolicy,
        enabled: !schedule.enabled,
      });
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  async function save() {
    if (!editing || !project || !event) return;
    setSaving(true);
    setMessage('');
    try {
      await command('saveAutomation', {
        organizationId: project.organizationId ?? 'personal',
        rule: editing,
        revision,
      });
      setEditing(null);
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  async function toggleAutomation(rule: AutomationRule) {
    setSaving(true);
    setMessage('');
    try {
      await command('saveAutomation', {
        organizationId:
          state.projects.find((value) => value.id === rule.projectId)?.organizationId ?? 'personal',
        rule: { ...ruleInput(rule), enabled: !rule.enabled },
        revision: rule.revision,
      });
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  async function deleteAutomation() {
    if (
      !editing?.id ||
      !(await confirmAction('Delete this automation? It won’t start any more runs.', {
        confirmLabel: 'Delete',
      }))
    )
      return;
    setSaving(true);
    setMessage('');
    try {
      await command('deleteAutomation', { id: editing.id, revision });
      setEditing(null);
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  const schedules = (state.workflowSchedules?.items ?? []).filter(
    (schedule) =>
      (!projectId || schedule.projectId === projectId) &&
      (!workflowId || schedule.workflowId === workflowId),
  );
  const rules = (state.automations ?? []).filter(
    (rule) =>
      (!projectId || rule.projectId === projectId) &&
      (!workflowId || rule.then.workflowId === workflowId),
  );
  return (
    <section
      className="workflow-start-rules"
      aria-label="Automations"
      onFocusCapture={(e) => {
        if (e.target instanceof HTMLElement && !e.target.closest('form')) opener.current = e.target;
      }}
    >
      <header>
        <button onClick={() => begin()} disabled={!capabilities?.events.length}>
          New automation
        </button>
        <button
          onClick={() => {
            setEditing(null);
            setJsonInputDrafts({});
            setJsonInputErrors({});
            setScheduleDraft({
              name: '',
              projectId: projectId ?? state.projects[0]?.id ?? '',
              workflowId: defaultDefinition?.id ?? '',
              workflowVersion: defaultDefinition?.version ?? 1,
              runInput: {},
              kind: 'interval',
              everySeconds: 3600,
              frequency: 'daily',
              localTime: '09:00',
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
              weekday: 1,
              dayOfMonth: 1,
              missedPolicy: 'coalesce_once',
              maxFirings: 3,
            });
          }}
          disabled={!state.projects.length}
        >
          New schedule
        </button>
      </header>
      {!schedules.length && !rules.length && !editing && !scheduleDraft && (
        <p className="field-hint">
          No automations or schedules yet. An automation starts a workflow when something happens in
          Convoy, and a schedule starts one at set times.
        </p>
      )}
      {schedules.map((schedule) => (
        <div className="automation-row" key={`${schedule.id}:${schedule.revision}`}>
          <div>
            <strong>{schedule.name}</strong>
            <span>
              {schedule.enabled ? `Next run ${formatDateTime(schedule.nextFireAt)}` : 'Off'}
            </span>
          </div>
          <div className="automation-row-actions">
            <button
              type="button"
              aria-label={`Edit ${schedule.name}`}
              onClick={() => editSchedule(schedule)}
            >
              Edit
            </button>
            <button type="button" disabled={saving} onClick={() => void toggleSchedule(schedule)}>
              {schedule.enabled ? 'Turn off' : 'Turn on'}
            </button>
          </div>
        </div>
      ))}
      {rules.map((rule) => (
        <div className="automation-row" key={rule.id}>
          <div>
            <strong>{rule.name}</strong>
            <span>
              {capabilities?.events.find((e) => e.id === rule.when.event)?.label ??
                'Unavailable event'}{' '}
              →{' '}
              {state.workflows.find(
                (w) => w.id === rule.then.workflowId && w.version === rule.then.workflowVersion,
              )?.name ?? 'Unavailable workflow'}
              {!rule.enabled && ' · Off'}
            </span>
          </div>
          <div className="automation-row-actions">
            <button type="button" aria-label={`Edit ${rule.name}`} onClick={() => begin(rule)}>
              Edit
            </button>
            <button type="button" disabled={saving} onClick={() => void toggleAutomation(rule)}>
              {rule.enabled ? 'Turn off' : 'Turn on'}
            </button>
          </div>
        </div>
      ))}
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h2>{editing.id ? 'Edit automation' : 'New automation'}</h2>
          <label>
            Name
            <input
              autoFocus
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              required
            />
          </label>
          {!projectId && (
            <label>
              Project
              <Select
                value={editing.projectId}
                disabled={Boolean(projectId || editing.id)}
                onChange={(e) => {
                  setJsonInputDrafts({});
                  setJsonInputErrors({});
                  setEditing({
                    ...editing,
                    projectId: e.target.value,
                    when: { event: editing.when.event },
                    then: {
                      action: 'start_workflow',
                      workflowId: '',
                      workflowVersion: 1,
                      inputBindings: {},
                    },
                  });
                }}
              >
                {state.projects
                  .filter((value) => !projectId || value.id === projectId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          <label>
            When
            <Select
              value={editing.when.event}
              onChange={(e) => {
                const selected = capabilities?.events.find((value) => value.id === e.target.value);
                setJsonInputDrafts({});
                setJsonInputErrors({});
                setEditing({
                  ...editing,
                  when: {
                    event: e.target.value as AutomationRule['when']['event'],
                    ...(selected?.revision ? { eventRevision: selected.revision } : {}),
                  },
                  if: [],
                  then: { ...editing.then, inputBindings: {} },
                });
              }}
            >
              <option value="">Choose event</option>
              {!event &&
                (editing.when.event ? (
                  <option value={editing.when.event}>Unavailable: {editing.when.event}</option>
                ) : null)}
              {capabilities?.events
                // An event is listed once under its own id; its older alias
                // ids show only when a saved rule still uses one.
                .filter(
                  (e) => !e.descriptorId || e.descriptorId === e.id || e.id === editing.when.event,
                )
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.label}
                  </option>
                ))}
            </Select>
          </label>
          {eventRevisions.length > 1 && (
            <label>
              Event version
              <Select
                value={selectedEventDescriptor?.revision ?? event?.revision ?? ''}
                onChange={(e) => {
                  setJsonInputDrafts({});
                  setJsonInputErrors({});
                  setEditing({
                    ...editing,
                    when: { ...editing.when, eventRevision: Number(e.target.value) },
                    then: { ...editing.then, inputBindings: {} },
                  });
                }}
              >
                {eventRevisions
                  .sort((left, right) => right.revision - left.revision)
                  .map((descriptor) => (
                    <option
                      key={`${descriptor.id}:${descriptor.revision}`}
                      value={descriptor.revision}
                    >
                      v{descriptor.revision}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          {event?.scope === 'resource' && (
            <fieldset>
              <legend>Resource</legend>
              <label>
                Resource kind
                <input
                  required
                  value={editing.when.resourceRef?.kind ?? ''}
                  pattern="[A-Za-z][A-Za-z0-9_.-]{0,79}"
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      when: {
                        ...editing.when,
                        ...(e.target.value || editing.when.resourceRef?.id
                          ? {
                              resourceRef: {
                                kind: e.target.value,
                                id: editing.when.resourceRef?.id ?? '',
                              },
                            }
                          : {}),
                      },
                    })
                  }
                />
              </label>
              <label>
                Resource ID
                <input
                  required
                  value={editing.when.resourceRef?.id ?? ''}
                  pattern="[A-Za-z0-9][A-Za-z0-9_.-]{0,119}"
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      when: {
                        ...editing.when,
                        ...(e.target.value || editing.when.resourceRef?.kind
                          ? {
                              resourceRef: {
                                kind: editing.when.resourceRef?.kind ?? '',
                                id: e.target.value,
                              },
                            }
                          : {}),
                      },
                    })
                  }
                />
              </label>
            </fieldset>
          )}
          {event?.scope === 'binding' && (
            <label>
              Source
              <Select
                required
                value={editing.when.bindingId ?? ''}
                onChange={(e) =>
                  setEditing({ ...editing, when: { ...editing.when, bindingId: e.target.value } })
                }
              >
                <option value="">Choose source</option>
                {state.ticketImportBindings
                  ?.filter((b) => b.projectId === editing.projectId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          {event?.scope === 'board' && (
            <>
              <label>
                Board
                <Select
                  value={editing.when.boardId ?? ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      when: {
                        event: editing.when.event,
                        ...(editing.when.eventRevision
                          ? { eventRevision: editing.when.eventRevision }
                          : {}),
                        ...(e.target.value ? { boardId: e.target.value } : {}),
                      },
                    })
                  }
                >
                  <option value="">All boards</option>
                  {state.boards
                    ?.filter((b) => b.projectIds.includes(editing.projectId))
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </Select>
              </label>
              {editing.when.boardId && (
                <label>
                  Column
                  <Select
                    value={editing.when.columnId ?? ''}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        when: { ...editing.when, columnId: e.target.value || undefined },
                      })
                    }
                  >
                    <option value="">Any column</option>
                    {state.boards
                      ?.find((b) => b.id === editing.when.boardId)
                      ?.columns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </Select>
                </label>
              )}
            </>
          )}
          {editing.if.map((condition, index) => (
            <div key={index}>
              <label>
                If
                <Select
                  value={condition.field}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      if: editing.if.map((c, i) =>
                        i === index ? { ...c, field: e.target.value } : c,
                      ),
                    })
                  }
                >
                  {(eventPayload?.map((field) => field.path) ?? event?.fields ?? []).map(
                    (field) => (
                      <option key={field} value={field}>
                        {humanize(field)}
                      </option>
                    ),
                  )}
                </Select>
              </label>
              <Select
                aria-label="Condition"
                value={condition.operator}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    if: editing.if.map((c, i) =>
                      i === index
                        ? {
                            ...c,
                            operator: e.target.value as AutomationRule['if'][number]['operator'],
                            value: undefined,
                          }
                        : c,
                    ),
                  })
                }
              >
                <option value="equals">Equals</option>
                <option value="notEquals">Does not equal</option>
                <option value="exists">Exists</option>
                <option value="greaterThan">Greater than</option>
                <option value="lessThan">Less than</option>
              </Select>
              {condition.operator !== 'exists' &&
              eventPayload?.find((field) => field.path === condition.field)?.type === 'enum' ? (
                <Select
                  aria-label="Condition value"
                  value={String(condition.value ?? '')}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      if: editing.if.map((c, i) =>
                        i === index ? { ...c, value: e.target.value } : c,
                      ),
                    })
                  }
                >
                  <option value="">Choose value</option>
                  {eventPayload
                    .find((field) => field.path === condition.field)
                    ?.values?.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                </Select>
              ) : condition.operator !== 'exists' &&
                eventPayload?.find((field) => field.path === condition.field)?.type ===
                  'boolean' ? (
                <Select
                  aria-label="Condition value"
                  value={String(condition.value ?? '')}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      if: editing.if.map((c, i) =>
                        i === index ? { ...c, value: e.target.value === 'true' } : c,
                      ),
                    })
                  }
                >
                  <option value="">Choose value</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Select>
              ) : (
                condition.operator !== 'exists' && (
                  <input
                    aria-label="Condition value"
                    value={condition.value === undefined ? '' : String(condition.value)}
                    inputMode={
                      eventPayload?.find((field) => field.path === condition.field)?.type ===
                      'number'
                        ? 'decimal'
                        : 'text'
                    }
                    onChange={(e) => {
                      const fieldType = eventPayload?.find(
                        (field) => field.path === condition.field,
                      )?.type;
                      const value =
                        fieldType === 'number' && e.target.value !== ''
                          ? Number(e.target.value)
                          : e.target.value;
                      setEditing({
                        ...editing,
                        if: editing.if.map((c, i) => (i === index ? { ...c, value } : c)),
                      });
                    }}
                  />
                )
              )}
              <button
                type="button"
                aria-label="Remove condition"
                onClick={() =>
                  setEditing({ ...editing, if: editing.if.filter((_, i) => i !== index) })
                }
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={!event}
            onClick={() =>
              setEditing({
                ...editing,
                if: [
                  ...editing.if,
                  {
                    field: eventPayload?.[0]?.path ?? event!.fields[0],
                    operator: 'equals',
                    value: '',
                  },
                ],
              })
            }
          >
            Add condition
          </button>
          <label>
            Then
            <Select
              required
              value={JSON.stringify([editing.then.workflowId, editing.then.workflowVersion])}
              onChange={(e) => {
                const [workflowId, workflowVersion] = JSON.parse(e.target.value);
                setJsonInputDrafts({});
                setJsonInputErrors({});
                setEditing({
                  ...editing,
                  then: {
                    action: 'start_workflow',
                    workflowId,
                    workflowVersion,
                    inputBindings: {},
                  },
                });
              }}
            >
              <option value={JSON.stringify(['', 1])}>Choose a workflow to start</option>
              {workflowSelectionOptions(state, editing.projectId, {
                id: editing.then.workflowId,
                version: editing.then.workflowVersion,
              }).map((w) => (
                <option key={`${w.id}:${w.version}`} value={JSON.stringify([w.id, w.version])}>
                  {w.name}
                </option>
              ))}
            </Select>
          </label>
          {selectedWorkflow?.runInputSchema &&
            Object.entries(selectedWorkflow.runInputSchema.properties ?? {}).map(
              ([key, schema]) => {
                const binding = editing.then.inputBindings?.[key];
                const eventFields = (eventPayload ?? []).filter((field) =>
                  compatibleEventField(field, schema),
                );
                const source =
                  binding && 'from' in binding
                    ? `event:${binding.from.path.join('.')}`
                    : binding
                      ? 'constant'
                      : '';
                const setBinding = (
                  next: NonNullable<AutomationRule['then']['inputBindings']>[string] | undefined,
                ) => {
                  const inputBindings = { ...(editing.then.inputBindings ?? {}) };
                  if (next) inputBindings[key] = next;
                  else delete inputBindings[key];
                  setEditing({ ...editing, then: { ...editing.then, inputBindings } });
                  if (!next)
                    setJsonInputDrafts((value) => {
                      const draft = { ...value };
                      delete draft[`automation:${key}`];
                      return draft;
                    });
                  setJsonInputErrors((value) => {
                    const next = { ...value };
                    delete next[`automation:${key}`];
                    return next;
                  });
                };
                return (
                  <fieldset key={key}>
                    <label>
                      {humanize(key)}
                      {selectedWorkflow.runInputSchema?.required?.includes(key) ? ' *' : ''}
                      <Select
                        value={source}
                        onChange={(e) => {
                          setJsonInputDrafts((current) => {
                            const next = { ...current };
                            delete next[`automation:${key}`];
                            return next;
                          });
                          if (e.target.value === 'constant') {
                            const value = initialInput(schema);
                            setBinding({ value });
                            if (schema.type === 'object' || schema.type === 'array') {
                              const result = parseActivityJsonEdit(JSON.stringify(value), schema);
                              setJsonInputDrafts((current) => ({
                                ...current,
                                [`automation:${key}`]: JSON.stringify(value, null, 2),
                              }));
                              setJsonInputErrors((current) => ({
                                ...current,
                                [`automation:${key}`]: 'value' in result ? '' : result.error,
                              }));
                            }
                          } else if (e.target.value.startsWith('event:'))
                            setBinding({
                              from: {
                                kind: 'event_payload',
                                path: e.target.value.slice(6).split('.'),
                              },
                            });
                          else setBinding(undefined);
                        }}
                      >
                        <option value="">Not set</option>
                        <option value="constant">Configured value</option>
                        {eventFields.map((field) => (
                          <option key={field.path} value={`event:${field.path}`}>
                            Event · {humanize(field.path)}
                          </option>
                        ))}
                      </Select>
                    </label>
                    {binding &&
                      'value' in binding &&
                      (schema.enum?.length ? (
                        <label>
                          Value
                          <Select
                            value={JSON.stringify(binding.value)}
                            onChange={(e) =>
                              setBinding({
                                value: schema.enum?.find(
                                  (value) => JSON.stringify(value) === e.target.value,
                                ),
                              })
                            }
                          >
                            {schema.enum.map((value) => (
                              <option key={JSON.stringify(value)} value={JSON.stringify(value)}>
                                {String(value)}
                              </option>
                            ))}
                          </Select>
                        </label>
                      ) : schema.type === 'boolean' ? (
                        <label>
                          Value
                          <Select
                            required={selectedWorkflow.runInputSchema?.required?.includes(key)}
                            value={String(binding.value)}
                            onChange={(e) => setBinding({ value: e.target.value === 'true' })}
                          >
                            <option value="true">Yes</option>
                            <option value="false">No</option>
                          </Select>
                        </label>
                      ) : schema.type === 'object' || schema.type === 'array' ? (
                        <label>
                          Value
                          <textarea
                            aria-invalid={Boolean(jsonInputErrors[`automation:${key}`])}
                            value={
                              jsonInputDrafts[`automation:${key}`] ??
                              JSON.stringify(binding.value, null, 2)
                            }
                            onChange={(e) => {
                              const text = e.target.value;
                              const result = parseActivityJsonEdit(text, schema);
                              setJsonInputDrafts((value) => ({
                                ...value,
                                [`automation:${key}`]: text,
                              }));
                              setJsonInputErrors((value) => ({
                                ...value,
                                [`automation:${key}`]: 'value' in result ? '' : result.error,
                              }));
                              if ('value' in result) setBinding({ value: result.value });
                            }}
                          />
                          {jsonInputErrors[`automation:${key}`] && (
                            <span role="alert">{jsonInputErrors[`automation:${key}`]}</span>
                          )}
                        </label>
                      ) : schema.type === 'null' ? (
                        <label>
                          Value
                          <Select
                            required={selectedWorkflow.runInputSchema?.required?.includes(key)}
                            value={String(binding.value === null)}
                            onChange={(e) =>
                              e.target.value === 'true'
                                ? setBinding({ value: null })
                                : setBinding(undefined)
                            }
                          >
                            <option value="false">Not set</option>
                            <option value="true">Empty (null)</option>
                          </Select>
                        </label>
                      ) : (
                        <label>
                          Value
                          <input
                            required={selectedWorkflow.runInputSchema?.required?.includes(key)}
                            type={
                              schema.type === 'integer' || schema.type === 'number'
                                ? 'number'
                                : 'text'
                            }
                            min={schema.minimum}
                            max={schema.maximum}
                            step={
                              schema.type === 'integer'
                                ? 1
                                : schema.type === 'number'
                                  ? 'any'
                                  : undefined
                            }
                            minLength={schema.minLength}
                            maxLength={schema.maxLength}
                            value={String(binding.value ?? '')}
                            onChange={(e) =>
                              setBinding({
                                value:
                                  schema.type === 'number' || schema.type === 'integer'
                                    ? Number(e.target.value)
                                    : e.target.value,
                              })
                            }
                          />
                        </label>
                      ))}
                  </fieldset>
                );
              },
            )}
          <label>
            Most runs at the same time
            <NumberInput
              min={1}
              max={100}
              value={editing.concurrency?.maxActiveRuns ?? 1}
              onChange={(value) =>
                setEditing({
                  ...editing,
                  concurrency: { policy: overflowPolicy(editing), maxActiveRuns: value },
                })
              }
            />
          </label>
          <label>
            If that many are already running
            <Select
              value={overflowPolicy(editing)}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  concurrency: {
                    policy: e.target.value as 'reject' | 'hold' | 'queue',
                    maxActiveRuns: editing.concurrency?.maxActiveRuns ?? 1,
                  },
                })
              }
            >
              <option value="reject">Skip the new run</option>
              <option value="queue">Queue the new run and start it when one finishes</option>
              <option value="hold">Hold the new run until someone retries it</option>
            </Select>
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={editing.enabled}
              onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })}
            />
            Turned on
          </label>
          <div className="form-actions">
            <button
              className="primary"
              disabled={
                saving ||
                !event ||
                missingAutomationInputs ||
                hasInvalidJsonDraft ||
                editing.if.some(
                  (c) =>
                    !(
                      eventPayload?.some((field) => field.path === c.field) ??
                      event.fields.includes(c.field)
                    ) ||
                    (c.operator !== 'exists' && c.value === undefined),
                )
              }
            >
              Save
            </button>
            <button type="button" onClick={() => setEditing(null)}>
              Cancel
            </button>
            {editing.id && (
              <button
                type="button"
                className="automation-delete"
                disabled={saving}
                onClick={() => void deleteAutomation()}
              >
                Delete automation
              </button>
            )}
          </div>
        </form>
      )}
      {scheduleDraft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveSchedule();
          }}
        >
          <h2>{scheduleDraft.saved ? 'Edit schedule' : 'New schedule'}</h2>
          <label>
            Name
            <input
              autoFocus
              value={scheduleDraft.name}
              required
              maxLength={120}
              onChange={(e) => setScheduleDraft({ ...scheduleDraft, name: e.target.value })}
            />
          </label>
          {!projectId && !scheduleDraft.saved && (
            <label>
              Project
              <Select
                value={scheduleDraft.projectId}
                disabled={Boolean(projectId)}
                onChange={(e) => {
                  setJsonInputDrafts({});
                  setJsonInputErrors({});
                  setScheduleDraft({
                    ...scheduleDraft,
                    projectId: e.target.value,
                    workflowId: '',
                    runInput: {},
                  });
                }}
              >
                {state.projects
                  .filter((value) => !projectId || value.id === projectId)
                  .map((value) => (
                    <option key={value.id} value={value.id}>
                      {value.name}
                    </option>
                  ))}
              </Select>
            </label>
          )}
          <label>
            Workflow
            <Select
              required
              value={JSON.stringify([scheduleDraft.workflowId, scheduleDraft.workflowVersion])}
              onChange={(e) => {
                const [workflowId, workflowVersion] = JSON.parse(e.target.value);
                setJsonInputDrafts({});
                setJsonInputErrors({});
                setScheduleDraft({
                  ...scheduleDraft,
                  workflowId,
                  workflowVersion,
                  runInput: {},
                  keepInput: false,
                });
              }}
            >
              <option value={JSON.stringify(['', 1])}>Choose workflow</option>
              {workflowSelectionOptions(state, scheduleDraft.projectId, {
                id: scheduleDraft.workflowId,
                version: scheduleDraft.workflowVersion,
              }).map((w) => (
                <option key={`${w.id}:${w.version}`} value={JSON.stringify([w.id, w.version])}>
                  {w.name}
                </option>
              ))}
            </Select>
          </label>
          {scheduleDraft.keepInput && selectedScheduleWorkflow?.runInputSchema?.properties && (
            <p className="field-hint">
              Keeps the workflow input it already has. Choose another workflow to set new input.
            </p>
          )}
          {!scheduleDraft.keepInput &&
            selectedScheduleWorkflow?.runInputSchema &&
            Object.entries(selectedScheduleWorkflow.runInputSchema.properties ?? {}).map(
              ([key, schema]) => {
                const required =
                  selectedScheduleWorkflow.runInputSchema?.required?.includes(key) ?? false;
                const present = Object.hasOwn(scheduleDraft.runInput, key);
                const setScheduleValue = (value: unknown | undefined) => {
                  const runInput = { ...scheduleDraft.runInput };
                  if (value === undefined) delete runInput[key];
                  else runInput[key] = value;
                  setScheduleDraft({ ...scheduleDraft, runInput });
                  if (value === undefined)
                    setJsonInputDrafts((current) => {
                      const next = { ...current };
                      delete next[`schedule:${key}`];
                      return next;
                    });
                  setJsonInputErrors((current) => {
                    const next = { ...current };
                    delete next[`schedule:${key}`];
                    return next;
                  });
                };
                return (
                  <label key={key}>
                    {humanize(key)}
                    {required ? ' · required' : ''}
                    {schema.enum?.length ? (
                      <Select
                        required={required}
                        value={present ? JSON.stringify(scheduleDraft.runInput[key]) : ''}
                        onChange={(e) =>
                          setScheduleValue(
                            e.target.value === ''
                              ? undefined
                              : schema.enum?.find(
                                  (value) => JSON.stringify(value) === e.target.value,
                                ),
                          )
                        }
                      >
                        <option value="">Not set</option>
                        {schema.enum.map((value) => (
                          <option key={JSON.stringify(value)} value={JSON.stringify(value)}>
                            {String(value)}
                          </option>
                        ))}
                      </Select>
                    ) : schema.type === 'boolean' ? (
                      <Select
                        required={required}
                        value={present ? String(scheduleDraft.runInput[key]) : ''}
                        onChange={(e) =>
                          setScheduleValue(
                            e.target.value === '' ? undefined : e.target.value === 'true',
                          )
                        }
                      >
                        <option value="">Not set</option>
                        <option value="false">No</option>
                        <option value="true">Yes</option>
                      </Select>
                    ) : schema.type === 'object' || schema.type === 'array' ? (
                      <>
                        <Select
                          required={required}
                          aria-label={`${key} value state`}
                          value={present ? 'configured' : ''}
                          onChange={(e) => {
                            if (!e.target.value) {
                              setScheduleValue(undefined);
                              return;
                            }
                            const value = initialInput(schema);
                            setScheduleValue(value);
                            const result = parseActivityJsonEdit(JSON.stringify(value), schema);
                            setJsonInputDrafts((current) => ({
                              ...current,
                              [`schedule:${key}`]: JSON.stringify(value, null, 2),
                            }));
                            setJsonInputErrors((current) => ({
                              ...current,
                              [`schedule:${key}`]: 'value' in result ? '' : result.error,
                            }));
                          }}
                        >
                          <option value="">Not set</option>
                          <option value="configured">Configured value</option>
                        </Select>
                        {present && (
                          <>
                            <textarea
                              required={required}
                              aria-invalid={Boolean(jsonInputErrors[`schedule:${key}`])}
                              value={
                                jsonInputDrafts[`schedule:${key}`] ??
                                JSON.stringify(scheduleDraft.runInput[key], null, 2)
                              }
                              onChange={(e) => {
                                const text = e.target.value;
                                const result = parseActivityJsonEdit(text, schema);
                                setJsonInputDrafts((current) => ({
                                  ...current,
                                  [`schedule:${key}`]: text,
                                }));
                                setJsonInputErrors((current) => ({
                                  ...current,
                                  [`schedule:${key}`]: 'value' in result ? '' : result.error,
                                }));
                                if ('value' in result) setScheduleValue(result.value);
                              }}
                            />
                            {jsonInputErrors[`schedule:${key}`] && (
                              <span role="alert">{jsonInputErrors[`schedule:${key}`]}</span>
                            )}
                          </>
                        )}
                      </>
                    ) : schema.type === 'null' ? (
                      <Select
                        required={required}
                        value={present ? 'null' : ''}
                        onChange={(e) =>
                          setScheduleValue(e.target.value === 'null' ? null : undefined)
                        }
                      >
                        <option value="">Not set</option>
                        <option value="null">Empty (null)</option>
                      </Select>
                    ) : (
                      <input
                        required={required}
                        type={
                          schema.type === 'integer' || schema.type === 'number' ? 'number' : 'text'
                        }
                        min={schema.minimum}
                        max={schema.maximum}
                        step={
                          schema.type === 'integer'
                            ? 1
                            : schema.type === 'number'
                              ? 'any'
                              : undefined
                        }
                        minLength={schema.minLength}
                        maxLength={schema.maxLength}
                        value={present ? String(scheduleDraft.runInput[key]) : ''}
                        onChange={(e) =>
                          setScheduleValue(
                            e.target.value === ''
                              ? undefined
                              : schema.type === 'number' || schema.type === 'integer'
                                ? Number(e.target.value)
                                : e.target.value,
                          )
                        }
                      />
                    )}
                  </label>
                );
              },
            )}
          <label>
            Schedule
            <Select
              value={scheduleDraft.kind}
              onChange={(e) =>
                setScheduleDraft({
                  ...scheduleDraft,
                  kind: e.target.value as ScheduleDraft['kind'],
                })
              }
            >
              <option value="interval">At a fixed interval</option>
              <option value="calendar">On a calendar</option>
            </Select>
          </label>
          {scheduleDraft.kind === 'interval' ? (
            <label>
              Run every (minutes)
              <NumberInput
                min={1}
                max={525600}
                value={Math.round(scheduleDraft.everySeconds / 60)}
                onChange={(minutes) =>
                  setScheduleDraft({
                    ...scheduleDraft,
                    everySeconds: minutes * 60,
                  })
                }
              />
            </label>
          ) : (
            <>
              <label>
                Frequency
                <Select
                  value={scheduleDraft.frequency}
                  onChange={(e) =>
                    setScheduleDraft({
                      ...scheduleDraft,
                      frequency: e.target.value as ScheduleDraft['frequency'],
                    })
                  }
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </Select>
              </label>
              <label>
                Local time
                <input
                  type="time"
                  required
                  value={scheduleDraft.localTime}
                  onChange={(e) =>
                    setScheduleDraft({ ...scheduleDraft, localTime: e.target.value })
                  }
                />
              </label>
              <label>
                IANA time zone
                <input
                  required
                  value={scheduleDraft.timeZone}
                  onChange={(e) => setScheduleDraft({ ...scheduleDraft, timeZone: e.target.value })}
                  placeholder="Europe/Lisbon"
                />
              </label>
              {scheduleDraft.frequency === 'weekly' && (
                <label>
                  Day of week
                  <Select
                    value={scheduleDraft.weekday}
                    onChange={(e) =>
                      setScheduleDraft({ ...scheduleDraft, weekday: Number(e.target.value) })
                    }
                  >
                    {[
                      'Sunday',
                      'Monday',
                      'Tuesday',
                      'Wednesday',
                      'Thursday',
                      'Friday',
                      'Saturday',
                    ].map((day, index) => (
                      <option key={day} value={index}>
                        {day}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              {scheduleDraft.frequency === 'monthly' && (
                <label>
                  Day of month
                  <NumberInput
                    min={1}
                    max={28}
                    value={scheduleDraft.dayOfMonth}
                    onChange={(value) =>
                      setScheduleDraft({
                        ...scheduleDraft,
                        dayOfMonth: value,
                      })
                    }
                  />
                </label>
              )}
            </>
          )}
          <label>
            If runs were missed
            <Select
              value={scheduleDraft.missedPolicy}
              onChange={(e) =>
                setScheduleDraft({
                  ...scheduleDraft,
                  missedPolicy: e.target.value as ScheduleDraft['missedPolicy'],
                })
              }
            >
              <option value="coalesce_once">Run once to catch up</option>
              <option value="skip">Skip them</option>
              <option value="catchUp">Run each one, up to a limit</option>
            </Select>
          </label>
          {scheduleDraft.missedPolicy === 'catchUp' && (
            <label>
              Most missed runs to start
              <NumberInput
                min={1}
                max={100}
                value={scheduleDraft.maxFirings}
                onChange={(value) =>
                  setScheduleDraft({
                    ...scheduleDraft,
                    maxFirings: value,
                  })
                }
              />
            </label>
          )}
          <div className="form-actions">
            <button
              className="primary"
              disabled={
                saving || !scheduleDraft.workflowId || missingScheduleInputs || hasInvalidJsonDraft
              }
            >
              Save schedule
            </button>
            <button type="button" onClick={() => setScheduleDraft(null)}>
              Cancel
            </button>
            {scheduleDraft.saved && (
              <button
                type="button"
                className="automation-delete"
                disabled={saving}
                onClick={() => void deleteSchedule()}
              >
                Delete schedule
              </button>
            )}
          </div>
        </form>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
