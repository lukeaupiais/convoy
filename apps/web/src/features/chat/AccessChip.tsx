import { Check, ChevronDown, Folder, Globe, Hand, Lock, ShieldCheck } from 'lucide-react';
import type { AgentAccess, Project, Session } from '../../shared/api/runtime';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';
import { aboveLimit, accessOf, accessSettings, noLimit } from '../../shared/lib/agent-access';

const icons = { files: Folder, internet: Globe, approvals: Hand };

/** The chat's settings now: its own, else the project's default. */
export function chatAccess(session: Session, project?: Project): AgentAccess {
  const own = session.executionGrant?.profileId ?? session.executionProfile;
  return accessOf(own && own !== 'inherit' ? own : project?.executionProfile);
}

function sitesLabel(session: Session, project?: Project) {
  const count = new Set([
    ...(session.executionGrant?.envelope.network.allowedDomains ?? []),
    ...(session.approvedSites ?? []),
    ...(project?.approvedSites ?? []),
  ]).size;
  return count === 1 ? '1 site' : `${count} sites`;
}

/** Files, Internet and Approvals for this chat, changed from the composer. */
export function AccessChip({
  session,
  project,
  disabled,
  onChange,
}: {
  session: Session;
  project?: Project;
  disabled?: boolean;
  onChange: (access: AgentAccess) => void;
}) {
  const menu = useDetailsPopover();
  const access = chatAccess(session, project);
  const limit = project?.agentAccessLimit ?? noLimit;
  const parts = [
    { read: 'Read only', edit: 'Edit project', computer: 'Whole computer' }[access.files],
    access.files === 'computer'
      ? null
      : access.internet === 'off'
        ? 'No internet'
        : access.internet === 'on'
          ? 'Internet'
          : sitesLabel(session, project),
    { ask: 'Ask me', auto: 'Auto', never: 'Never ask' }[access.approvals],
  ].filter(Boolean);
  return (
    <details className="composer-popover access-chip" ref={menu}>
      <summary
        aria-label={`Permissions: ${parts.join(', ')}`}
        aria-disabled={disabled}
        onClick={(event) => {
          if (disabled) event.preventDefault();
        }}
      >
        <ShieldCheck size={14} aria-hidden="true" />
        {parts.map((part, index) => (
          <span key={part} className={index === 0 ? 'access-chip-main' : undefined}>
            {part}
          </span>
        ))}
        <ChevronDown size={13} aria-hidden="true" />
      </summary>
      <div className="composer-popover-panel access-menu" role="menu">
        {accessSettings.map((setting) => {
          const Icon = icons[setting.key];
          return (
            <div
              className="access-menu-group"
              key={setting.key}
              role="group"
              aria-label={setting.label}
            >
              <div className="access-menu-heading">
                <Icon size={13} aria-hidden="true" /> {setting.label}
              </div>
              {setting.options.map(([value, label]) => {
                const locked = aboveLimit(setting.key, value, limit);
                const chosen = access[setting.key] === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={chosen}
                    disabled={locked}
                    title={locked ? 'Above this project’s limit' : undefined}
                    onClick={() => {
                      if (menu.current) menu.current.open = false;
                      if (!chosen) onChange({ ...access, [setting.key]: value });
                    }}
                  >
                    <span className="access-menu-check">{chosen && <Check size={14} />}</span>
                    {label}
                    {locked && <Lock size={11} className="access-menu-lock" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </details>
  );
}
