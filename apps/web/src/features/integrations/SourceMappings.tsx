import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { RuntimeState, TicketConnection } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { projectWorkTypes } from '../../shared/lib/work-types';
import { Select } from '../../shared/ui/Select';
import { WorkTypeIcon } from '../../shared/ui/WorkTypeIcon';

const containerNames: Record<string, string> = {
  project: 'Linear project',
  folder: 'ClickUp folder',
  list: 'ClickUp list',
};
const appName: Record<string, string> = {
  linear: 'Linear',
  clickup: 'ClickUp',
  'github-issues': 'GitHub',
};

/** The statuses the project's boards group by, in board order. */
export function projectColumns(state: RuntimeState, projectId: string) {
  const values: string[] = [];
  for (const board of state.boards)
    if (!board.projectIds?.length || board.projectIds.includes(projectId))
      for (const column of board.columns)
        if (column.value && !values.includes(column.value)) values.push(column.value);
  return values;
}

/**
 * The three tables that say how a connected board lands here, each filled by name on first sync:
 * its statuses to board columns, its types to work types, and its containers to levels.
 */
export function SourceMappings({
  state,
  connection,
  projectId,
}: {
  state: RuntimeState;
  connection: TicketConnection;
  projectId: string;
}) {
  const [statusMap, setStatusMap] = useState(connection.statusMap ?? {});
  const [statusTargets, setStatusTargets] = useState(connection.statusTargets ?? {});
  const [typeMap, setTypeMap] = useState(connection.typeMap ?? {});
  const [levelMap, setLevelMap] = useState(connection.levelMap ?? {});
  const [statusMode, setStatusMode] = useState<'two-way' | 'source'>(
    connection.statusMode ?? 'two-way',
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const columns = projectColumns(state, projectId);
  const types = projectWorkTypes(state, projectId);
  const app = appName[connection.provider] ?? 'Source';
  const statuses = Object.keys(connection.statusMap ?? {});
  const changed =
    JSON.stringify([statusMap, statusTargets, typeMap, levelMap, statusMode]) !==
    JSON.stringify([
      connection.statusMap ?? {},
      connection.statusTargets ?? {},
      connection.typeMap ?? {},
      connection.levelMap ?? {},
      connection.statusMode ?? 'two-way',
    ]);
  function mapStatus(status: string, column: string) {
    const next = { ...statusMap, [status]: column };
    setStatusMap(next);
    // A column nothing sets yet takes this status for moves made in Convoy.
    if (!statusTargets[column]) setStatusTargets({ ...statusTargets, [column]: status });
  }
  async function save() {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await command('saveSourceMapping', {
        id: connection.id,
        revision: connection.revision,
        statusMap,
        statusTargets,
        statusMode,
        ...(connection.sourceTypes ? { typeMap } : {}),
        ...(Object.keys(levelMap).length ? { levelMap } : {}),
      });
      setMessage('Mapping saved. It applies from the next sync.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="source-mappings">
      {statuses.length > 0 && (
        <fieldset className="source-status-mode">
          <legend>Status</legend>
          <label>
            <input
              type="radio"
              name={`status-mode-${connection.id}`}
              checked={statusMode === 'two-way'}
              onChange={() => setStatusMode('two-way')}
            />
            <span>
              Two-way
              <small>Moving a ticket in Convoy moves it in {app}, and the other way round.</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name={`status-mode-${connection.id}`}
              checked={statusMode === 'source'}
              onChange={() => setStatusMode('source')}
            />
            <span>
              {app} only
              <small>Convoy follows {app}. Its tickets can’t be moved on the board.</small>
            </span>
          </label>
        </fieldset>
      )}
      {statuses.length > 0 && (
        <table className="source-mapping-table">
          <thead>
            <tr>
              <th>{app} status</th>
              <th aria-hidden="true" />
              <th>Board column</th>
              <th>When moved in Convoy</th>
            </tr>
          </thead>
          <tbody>
            {statuses.map((status) => {
              const column = statusMap[status] ?? '';
              const target = statusTargets[column];
              return (
                <tr key={status}>
                  <td>{status}</td>
                  <td aria-hidden="true">
                    <ArrowRight size={14} />
                  </td>
                  <td>
                    <Select
                      aria-label={`Column for ${status}`}
                      value={column}
                      onChange={(e) => mapStatus(status, e.target.value)}
                    >
                      {!column && <option value="">Needs a column</option>}
                      {columns.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td>
                    {!column ? null : target === status ? (
                      <span className="source-mapping-sets">sets {status}</span>
                    ) : (
                      <button
                        type="button"
                        className="link-button"
                        title={`Make a move to ${column} set ${status}`}
                        onClick={() => setStatusTargets({ ...statusTargets, [column]: status })}
                      >
                        uses {target ?? 'nothing'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {(connection.sourceTypes?.length ?? 0) > 0 && (
        <table className="source-mapping-table">
          <thead>
            <tr>
              <th>{app} type</th>
              <th aria-hidden="true" />
              <th>Work type</th>
            </tr>
          </thead>
          <tbody>
            {connection.sourceTypes!.map((type) => (
              <tr key={type.id}>
                <td>{type.name}</td>
                <td aria-hidden="true">
                  <ArrowRight size={14} />
                </td>
                <td>
                  <Select
                    aria-label={`Work type for ${type.name}`}
                    value={typeMap[type.id] ?? ''}
                    onChange={(e) => setTypeMap({ ...typeMap, [type.id]: e.target.value })}
                  >
                    <option value="">Not mapped (import default)</option>
                    {types.map((value) => (
                      <option key={value.id} value={value.id}>
                        {value.name}
                      </option>
                    ))}
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {Object.keys(levelMap).length > 0 && (
        <table className="source-mapping-table">
          <thead>
            <tr>
              <th>{app} container</th>
              <th aria-hidden="true" />
              <th>Becomes</th>
            </tr>
          </thead>
          <tbody>
            {Object.keys(levelMap).map((kind) => (
              <tr key={kind}>
                <td>{containerNames[kind] ?? kind}</td>
                <td aria-hidden="true">
                  <ArrowRight size={14} />
                </td>
                <td>
                  <span className="source-mapping-level">
                    {levelMap[kind] && (
                      <WorkTypeIcon type={types.find((t) => t.id === levelMap[kind]) ?? types[0]} />
                    )}
                    <Select
                      aria-label={`Level for ${containerNames[kind] ?? kind}`}
                      value={levelMap[kind]}
                      onChange={(e) => setLevelMap({ ...levelMap, [kind]: e.target.value })}
                    >
                      <option value="">Nothing; its tickets stay loose</option>
                      {types
                        .filter((value) => value.topLevel)
                        .map((value) => (
                          <option key={value.id} value={value.id}>
                            {value.name}, with its tickets under it
                          </option>
                        ))}
                    </Select>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!statuses.length && !connection.sourceTypes?.length && (
        <p className="field-hint">Sync once to read this board’s statuses and types.</p>
      )}
      <div className="connected-board-actions">
        <button type="button" className="primary" disabled={busy || !changed} onClick={save}>
          {busy ? 'Saving…' : 'Save mapping'}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
