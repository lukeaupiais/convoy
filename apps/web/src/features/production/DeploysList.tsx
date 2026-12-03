import { useEffect, useState } from 'react';
import { command, type ProductionDeploy } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { formatDateTime } from '../../shared/lib/time';

const stateNames: Record<ProductionDeploy['state'], string> = {
  ready: 'Ready',
  building: 'Building',
  failed: 'Failed',
  inactive: 'Inactive',
};

/** Deploys newest first, as a host's deployment list shows them. Convoy never deploys. */
export function DeploysList({
  projectId,
  openTicket,
}: {
  projectId: string;
  openTicket: (id: number) => void;
}) {
  const [deploys, setDeploys] = useState<ProductionDeploy[]>();
  const [environment, setEnvironment] = useState('');
  const [failure, setFailure] = useState('');
  useEffect(() => {
    let current = true;
    command('productionDeploys', { projectId })
      .then((value) => current && setDeploys(value.result.deploys))
      .catch((e) => current && setFailure(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId]);
  const environments = [...new Set(deploys?.map((deploy) => deploy.environment))];
  const shown = deploys?.filter((deploy) => !environment || deploy.environment === environment);
  return (
    <>
      {environments.length > 1 && (
        <div className="production-filters" role="group" aria-label="Environment">
          {['', ...environments].map((value) => (
            <button
              key={value}
              type="button"
              className="secondary"
              aria-pressed={environment === value}
              onClick={() => setEnvironment(value)}
            >
              {value || 'All environments'}
            </button>
          ))}
        </div>
      )}
      {failure && <p role="alert">{failure}</p>}
      {!failure && !deploys && <p role="status">Loading deploys…</p>}
      {shown && !shown.length && <p className="field-hint">No deploys yet.</p>}
      {!!shown?.length && (
        <table className="production-table production-deploys">
          <thead>
            <tr>
              <th>Environment</th>
              <th>Status</th>
              <th>Commit</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((deploy) => (
              <tr
                key={deploy.id}
                onClick={() => deploy.url && window.open(deploy.url, '_blank', 'noopener')}
              >
                <td>
                  {deploy.environment}
                  {deploy.current && <span className="production-current">Current</span>}
                </td>
                <td>
                  <span className={`production-state is-${deploy.state}`}>
                    {stateNames[deploy.state]}
                  </span>
                </td>
                <td>
                  <span className="production-commit">{deploy.message || deploy.ref}</span>
                  {deploy.ticketId !== undefined && (
                    <button
                      type="button"
                      className="production-key-button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openTicket(deploy.ticketId!);
                      }}
                    >
                      CVY-{deploy.ticketId}
                    </button>
                  )}
                  <code>
                    {deploy.sha.slice(0, 7)} · {deploy.author} · {deploy.ref}
                  </code>
                </td>
                <td>{formatDateTime(deploy.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
