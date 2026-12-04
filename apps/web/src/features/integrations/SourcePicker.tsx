import { useEffect, useState } from 'react';
import { ChevronRight, Folder, LayoutGrid, List, Users } from 'lucide-react';
import { command, type SourceContainer } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

const icons = {
  workspace: LayoutGrid,
  team: Users,
  space: LayoutGrid,
  folder: Folder,
  project: Folder,
  list: List,
};

/**
 * Walks a Linear or ClickUp account the way its own sidebar does (Workspace › Space › Folder › List,
 * or Team › Project) so a connection can point at any level. `path` ends with the chosen container.
 */
export function SourcePicker({
  organizationId,
  provider,
  credentialEnv,
  onChoose,
}: {
  organizationId: string;
  provider: 'linear' | 'clickup';
  credentialEnv: string;
  onChoose: (path: SourceContainer[]) => void;
}) {
  const [path, setPath] = useState<SourceContainer[]>([]);
  const [items, setItems] = useState<SourceContainer[] | null>(null);
  const [error, setError] = useState('');
  const parent = path.at(-1);
  useEffect(() => {
    let live = true;
    setItems(null);
    setError('');
    command('browseTicketSource', {
      organizationId,
      provider,
      credentialEnv,
      ...(parent ? { parent } : {}),
    })
      .then((response) => live && setItems(response.result.items))
      .catch((caught) => live && setError(errorMessage(caught)));
    return () => {
      live = false;
    };
  }, [organizationId, provider, credentialEnv, parent]);
  return (
    <div className="source-picker">
      <nav className="source-picker-path" aria-label="Location">
        <button type="button" className="link-button" onClick={() => setPath([])}>
          {provider === 'linear' ? 'Teams' : 'Workspaces'}
        </button>
        {path.map((item, index) => (
          <span key={`${item.kind}:${item.id}`}>
            <ChevronRight size={12} aria-hidden="true" />
            <button
              type="button"
              className="link-button"
              onClick={() => setPath(path.slice(0, index + 1))}
            >
              {item.name}
            </button>
          </span>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      {!items && !error && <p className="source-picker-empty">Loading…</p>}
      {items?.length === 0 && <p className="source-picker-empty">Nothing here.</p>}
      <ul>
        {items?.map((item) => {
          const Icon = icons[item.kind];
          return (
            <li key={`${item.kind}:${item.id}`}>
              <span className="source-picker-name">
                <Icon size={14} aria-hidden="true" />
                {item.name}
                <span className="source-picker-kind">{item.kind}</span>
              </span>
              {item.selectable && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => onChoose([...path, item])}
                >
                  Choose
                </button>
              )}
              {item.hasChildren && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Open ${item.name}`}
                  onClick={() => setPath([...path, item])}
                >
                  <ChevronRight size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
