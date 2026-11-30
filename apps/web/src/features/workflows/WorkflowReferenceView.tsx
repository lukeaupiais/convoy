import { useEffect, useRef } from 'react';
import type { AutomationRule, RuntimeState, WorkflowReference } from '../../shared/api/runtime';
import './board-workflows.css';
import { kindLabels, operationLabels } from './workflow-codec';
import { humanize } from '../../shared/lib/humanize';
import { scalarLabel } from '../../shared/lib/display-value';

const conditionWords: Record<AutomationRule['if'][number]['operator'], string> = {
  equals: 'is',
  notEquals: 'is not',
  exists: 'is set',
  greaterThan: 'is more than',
  lessThan: 'is less than',
};

/** Inspect the exact publication; never load a draft or autosave on navigation. */
export function WorkflowReferenceView({
  state,
  reference,
  onBack,
}: {
  state: RuntimeState;
  reference: WorkflowReference;
  onBack: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const selected = useRef<HTMLElement>(null);
  const workflow = state.workflows.find(
    (value) => value.id === reference.workflowId && value.version === reference.workflowVersion,
  );
  const rule = state.automations?.find((value) => value.id === reference.ruleId);
  useEffect(() => {
    heading.current?.focus();
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [reference]);
  return (
    <section className="workflow-reference">
      <header>
        <h2 ref={heading} tabIndex={-1}>
          {workflow?.name ?? 'Unavailable workflow'}
        </h2>
        <button type="button" onClick={onBack}>
          Workflows
        </button>
      </header>
      {workflow && (
        <>
          {reference.ruleId && (
            <article ref={reference.nodeId ? undefined : selected} data-selected="true">
              {rule ? (
                <>
                  <h3>{rule.name}</h3>
                  {reference.ruleRevision !== undefined &&
                    reference.ruleRevision !== rule.revision && (
                      <p>This automation has changed since then.</p>
                    )}
                  <p>
                    {state.projects.find((p) => p.id === rule.projectId)?.name ??
                      'Unavailable project'}
                    {rule.when.bindingId &&
                      ` · ${state.ticketImportBindings?.find((b) => b.id === rule.when.bindingId)?.name ?? 'Unavailable source'}`}
                    {rule.when.boardId &&
                      ` · ${state.boards?.find((b) => b.id === rule.when.boardId)?.name ?? 'Unavailable board'}`}
                    {rule.when.columnId &&
                      ` · ${state.boards?.find((b) => b.id === rule.when.boardId)?.columns.find((c) => c.id === rule.when.columnId)?.name ?? 'Unavailable column'}`}
                  </p>
                  {rule.if.map((condition, index) => (
                    <p key={index}>
                      If {humanize(condition.field)} {conditionWords[condition.operator]}
                      {condition.operator === 'exists' ? '' : ` ${scalarLabel(condition.value)}`}
                    </p>
                  ))}
                  <p>{rule.enabled ? 'On' : 'Off'}</p>
                  <p>
                    {state.automationCapabilities?.events.find(
                      (event) => event.id === rule.when.event,
                    )?.label ?? humanize(rule.when.event)}{' '}
                    →{' '}
                    {state.workflows.find(
                      (value) =>
                        value.id === rule.then.workflowId &&
                        value.version === rule.then.workflowVersion,
                    )?.name ?? 'Unavailable workflow'}
                  </p>
                  {(rule.then.workflowId !== workflow.id ||
                    rule.then.workflowVersion !== workflow.version) && (
                    <p>This automation now starts a different version of this workflow.</p>
                  )}
                </>
              ) : (
                <p>This automation no longer exists.</p>
              )}
            </article>
          )}
          {Object.values(state.boardAutomations ?? {})
            .flatMap((view) => view.relationships)
            .filter(
              (row) =>
                row.workflowId === workflow.id &&
                row.workflowVersion === workflow.version &&
                row.kind === 'effect' &&
                row.nodeId === reference.nodeId,
            )
            .map((row, index) => (
              <p key={index}>
                {row.label}
                {row.detail ? ` · ${row.detail}` : ''}
                {row.unresolved ? ' · No fixed column' : ''}
              </p>
            ))}
          {workflow.nodes.map((node) => (
            <article
              key={node.id}
              ref={node.id === reference.nodeId ? selected : undefined}
              data-selected={node.id === reference.nodeId}
            >
              <h3>{node.name}</h3>
              <p>
                {kindLabels[node.kind as keyof typeof kindLabels] ?? node.kind}
                {node.id === workflow.entryNode ? ' · First step' : ''}
              </p>
              {node.prompt && <p>{node.prompt}</p>}
              {node.operation && (
                <p>
                  {operationLabels[node.operation as keyof typeof operationLabels] ??
                    humanize(node.operation)}
                </p>
              )}
              {node.input && (
                <details>
                  <summary>Action settings</summary>
                  <pre>{JSON.stringify(node.input, null, 2)}</pre>
                </details>
              )}
              {workflow.edges
                .filter((edge) => edge.from === node.id)
                .map((edge) => (
                  <p key={edge.id}>
                    {humanize(edge.outcome)} →{' '}
                    {workflow.nodes.find((target) => target.id === edge.to)?.name ?? 'Step'}
                  </p>
                ))}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
