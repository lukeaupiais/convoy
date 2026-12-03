import { useEffect, useState } from 'react';
import { command, type ProductionError } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { ago, trendBars } from './production';

const periods = [
  ['1h', 'Last hour'],
  ['24h', 'Last 24 hours'],
  ['7d', 'Last 7 days'],
  ['14d', 'Last 14 days'],
] as const;

/** Open errors, most recently seen first, as an error tracker's issue list shows them. */
export function ErrorsList({ projectId, open }: { projectId: string; open: (id: string) => void }) {
  const [period, setPeriod] = useState<(typeof periods)[number][0]>('24h');
  const [environment, setEnvironment] = useState('');
  const [errors, setErrors] = useState<ProductionError[]>();
  const [failure, setFailure] = useState('');
  useEffect(() => {
    let current = true;
    setFailure('');
    command('productionErrors', { projectId, period, ...(environment ? { environment } : {}) })
      .then((value) => current && setErrors(value.result.errors))
      .catch((e) => current && setFailure(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId, period, environment]);
  const now = Date.now();
  return (
    <>
      <div className="production-filters">
        <Select
          aria-label="Period"
          value={period}
          onChange={(e) => setPeriod(e.target.value as typeof period)}
        >
          {periods.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <input
          aria-label="Environment"
          placeholder="All environments"
          defaultValue={environment}
          onBlur={(e) => setEnvironment(e.target.value.trim())}
          onKeyDown={(e) => e.key === 'Enter' && setEnvironment(e.currentTarget.value.trim())}
        />
      </div>
      {failure && <p role="alert">{failure}</p>}
      {!failure && !errors && <p role="status">Loading errors…</p>}
      {errors && !errors.length && <p className="field-hint">No open errors in this period.</p>}
      {!!errors?.length && (
        <table className="production-table production-errors">
          <thead>
            <tr>
              <th>Error</th>
              <th className="is-number">Last 24h</th>
              <th>Last seen</th>
              <th className="is-number">Events</th>
              <th className="is-number">Users</th>
            </tr>
          </thead>
          <tbody>
            {errors.map((error) => (
              <tr key={error.id} onClick={() => open(error.id)}>
                <td>
                  <button
                    type="button"
                    className="production-row-title"
                    onClick={() => open(error.id)}
                  >
                    {error.title}
                  </button>
                  {error.ticketId !== undefined && (
                    <span className="production-key">CVY-{error.ticketId}</span>
                  )}
                  <code>{error.culprit}</code>
                </td>
                <td className="is-number">
                  <span className="production-trend" aria-hidden="true">
                    {trendBars(error.trend).map((height, index) => (
                      <i key={index} style={{ height }} />
                    ))}
                  </span>
                </td>
                <td>{ago(error.lastSeen, now)}</td>
                <td className="is-number">{error.events}</td>
                <td className="is-number">{error.users}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
