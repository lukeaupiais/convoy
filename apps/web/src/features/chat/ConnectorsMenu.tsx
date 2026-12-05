import { Plug, Settings } from 'lucide-react';
import type { ExtensionManifest, Session } from '../../shared/api/runtime';
import { countLabel } from '../../shared/lib/number';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';

/** The added plugins and MCP servers, each turned on or off for this chat. */
export function ConnectorsMenu({
  session,
  extensions,
  disabled,
  onChange,
}: {
  session: Session;
  extensions: ExtensionManifest[];
  disabled?: boolean;
  onChange: (extensionId: string, on: boolean) => void;
}) {
  const menu = useDetailsPopover();
  // One row per connector, at its latest revision.
  const latest = [...new Map(extensions.map((extension) => [extension.id, extension])).values()];
  if (!latest.length) return null;
  const fromProfile = new Set((session.capabilityProfile?.extensions ?? []).map((ref) => ref.id));
  const on = new Set([...fromProfile, ...(session.connectors ?? []).map((ref) => ref.id)]);
  return (
    <details className="composer-popover connectors-menu" ref={menu}>
      <summary
        aria-label={`Connectors: ${on.size} on`}
        title="Connectors"
        aria-disabled={disabled}
        onClick={(event) => {
          if (disabled) event.preventDefault();
        }}
      >
        <Plug size={16} aria-hidden="true" />
        {on.size > 0 && <span className="connectors-menu-dot" aria-hidden="true" />}
      </summary>
      <div className="composer-popover-panel connectors-menu-panel" role="menu">
        <div className="connectors-menu-heading">Connectors</div>
        {latest.map((extension) => {
          const locked = fromProfile.has(extension.id);
          const checked = on.has(extension.id);
          return (
            <button
              key={extension.id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={checked}
              disabled={locked}
              title={locked ? 'On in this chat’s profile' : undefined}
              onClick={() => onChange(extension.id, !checked)}
            >
              <span className="connectors-menu-name">{extension.id}</span>
              <small>{countLabel(extension.tools.length, 'tool')}</small>
              <span
                className={`connectors-menu-switch${checked ? ' on' : ''}`}
                aria-hidden="true"
              />
            </button>
          );
        })}
        <a className="connectors-menu-manage" href="#/settings/integrations">
          <Settings size={14} aria-hidden="true" /> Manage connectors
        </a>
      </div>
    </details>
  );
}
