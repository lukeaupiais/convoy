import { useEffect, useState } from 'react';
import { command, type ProductionAlert } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { ago } from './production';

/** Firing alerts, as Alertmanager lists them; any of them can become a ticket. */
export function AlertsList({
  projectId,
  openTicket,
  runtimeAvailable,
}: {
  projectId: string;
  openTicket: (id: number) => void;
  runtimeAvailable: boolean;
}) {
  const [alerts, setAlerts] = useState<ProductionAlert[]>();
  const [failure, setFailure] = useState('');
  const [creating, setCreating] = useState('');
  useEffect(() => {
    let current = true;
    command('productionAlerts', { projectId })
      .then((value) => current && setAlerts(value.result.alerts))
      .catch((e) => current && setFailure(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId]);
  async function createTicket(alert: ProductionAlert) {
    setCreating(alert.id);
    setFailure('');
    try {
      const ticket = (await command('createTicketFromAlert', { projectId, alertId: alert.id }))
        .result;
      setAlerts((list) =>
        list?.map((value) => (value.id === alert.id ? { ...value, ticketId: ticket.id } : value)),
      );
      openTicket(ticket.id);
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setCreating('');
    }
  }
  const now = Date.now();
  return (
    <>
      {failure && <p role="alert">{failure}</p>}
      {!failure && !alerts && <p role="status">Loading alerts…</p>}
      {alerts && !alerts.length && <p className="field-hint">No alerts are firing.</p>}
      {!!alerts?.length && (
        <table className="production-table production-alerts">
          <thead>
            <tr>
              <th>Alert</th>
              <th>Severity</th>
              <th>Started</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {alerts.map((alert) => (
              <tr key={alert.id}>
                <td>
                  <details>
                    <summary className="production-row-title">
                      {alert.name}
                      {alert.summary && (
                        <span className="production-summary-text">{alert.summary}</span>
                      )}
                    </summary>
                    {alert.description && <p>{alert.description}</p>}
                    <p>
                      <a href={alert.url} target="_blank" rel="noreferrer">
                        Open in {alert.source}
                      </a>
                    </p>
                  </details>
                  <code>
                    {alert.labels.map((label) => `${label.key}=${label.value}`).join('  ')}
                  </code>
                </td>
                <td>
                  <span className={`production-severity is-${alert.severity}`}>
                    {alert.severity}
                  </span>
                </td>
                <td>{ago(alert.startsAt, now)}</td>
                <td className="is-number">
                  {alert.ticketId !== undefined ? (
                    <button
                      type="button"
                      className="production-key-button"
                      onClick={() => openTicket(alert.ticketId!)}
                    >
                      CVY-{alert.ticketId}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      disabled={!!creating || !runtimeAvailable}
                      onClick={() => void createTicket(alert)}
                    >
                      {creating === alert.id ? 'Creating…' : 'Create ticket'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
