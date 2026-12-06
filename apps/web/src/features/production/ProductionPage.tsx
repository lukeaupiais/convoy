import type { RuntimeState } from '../../shared/api/runtime';
import { AlertsList } from './AlertsList';
import { ErrorDetail } from './ErrorDetail';
import { ErrorsList } from './ErrorsList';
import { productionTabs, productionView } from './production';
import { Releases } from './Releases';
import './production.css';

/**
 * A project's production feedback: errors, alerts and deploys read from the tools
 * the project already uses, with deploys read as releases. Convoy only observes; each tab shows
 * when its source exists.
 */
export function ProductionPage({
  state,
  projectId,
  view,
  setView,
  openTicket,
  runtimeAvailable,
}: {
  state: RuntimeState;
  projectId: string;
  view: string;
  setView: (view: string) => void;
  openTicket: (id: number) => void;
  runtimeAvailable: boolean;
}) {
  const source = state.productionSources?.find((value) => value.projectId === projectId);
  const tabs = productionTabs(source);
  const { tab, errorId, releaseSha } = productionView(view, tabs);
  if (!tab)
    return (
      <section className="production" aria-label="Production">
        <p className="field-hint">
          Connect an error tracker, an alert source, or a deploy source in the project's
          Integrations settings to see production here.
        </p>
      </section>
    );
  return (
    <section className="production" aria-label="Production">
      {!errorId && !releaseSha && (
        <nav className="production-tabs" aria-label="Production views">
          {tabs.map((value) => (
            <button
              key={value.tab}
              type="button"
              aria-current={value.tab === tab ? 'page' : undefined}
              onClick={() => setView(value.tab === tabs[0].tab ? '' : value.tab)}
            >
              {value.name}
            </button>
          ))}
        </nav>
      )}
      {tab === 'errors' &&
        (errorId ? (
          <ErrorDetail
            key={errorId}
            projectId={projectId}
            errorId={errorId}
            back={() => setView('')}
            openTicket={openTicket}
            runtimeAvailable={runtimeAvailable}
          />
        ) : (
          <ErrorsList projectId={projectId} open={(id) => setView(`errors/${id}`)} />
        ))}
      {tab === 'alerts' && (
        <AlertsList
          projectId={projectId}
          openTicket={openTicket}
          runtimeAvailable={runtimeAvailable}
        />
      )}
      {tab === 'deploys' && (
        <Releases
          projectId={projectId}
          sha={releaseSha}
          open={(sha) => setView(sha ? `deploys/${sha}` : 'deploys')}
          openTicket={openTicket}
          pullRequests={state.pullRequests}
          tickets={state.tickets}
        />
      )}
    </section>
  );
}
