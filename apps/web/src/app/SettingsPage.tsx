import type { RuntimeState } from '../shared/api/runtime';
import { AgentSettings } from '../features/library';
import { EnvironmentSettings } from '../features/runners';
import { WorkflowWorkspace } from '../features/workflows/index';
import { ProviderSettings } from '../features/providers';
import { IntegrationSettings } from '../features/integrations';

type SettingsView = 'Providers' | 'Integrations' | 'Environments' | 'Workflows' | 'Agents';

export function SettingsPage({
  runtime,
  view,
  projectId,
  workflowRunId,
  onOpenConversation,
  onOpenTicket,
  onWorkflowRunChange,
}: {
  runtime: { state: RuntimeState | null; error: string; isStale: boolean };
  view: SettingsView;
  projectId?: string;
  workflowRunId?: string;
  onOpenConversation?: (id: string) => void;
  onOpenTicket?: (id: number) => void;
  onWorkflowRunChange?: (id?: string) => void;
}) {
  const { state, isStale } = runtime;
  return (
    <section className="runtime-page">
      <h1 className="sr-only">{view}</h1>
      <fieldset disabled={isStale} style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}>
        {view === 'Environments' && state && <EnvironmentSettings state={state} />}{' '}
        {view === 'Providers' && state && <ProviderSettings state={state} />}{' '}
        {view === 'Integrations' && state && <IntegrationSettings state={state} />}{' '}
        {view === 'Workflows' && state && (
          <WorkflowWorkspace
            state={state}
            projectId={projectId}
            workflowRunId={workflowRunId}
            onOpenConversation={onOpenConversation}
            onOpenTicket={onOpenTicket}
            onRunChange={onWorkflowRunChange}
          />
        )}
        {view === 'Agents' && state && <AgentSettings state={state} />}
      </fieldset>
    </section>
  );
}
