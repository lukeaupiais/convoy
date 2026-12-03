import { AgentMark } from './AgentMark';
import { useDetailsPopover } from './useDetailsPopover';
import './presence.css';

export type PresenceEntry = {
  key: string;
  name: string;
  /** What they are doing here: Viewing, Editing, or Working · <step> for an agent. */
  doing: string;
  /** Agents show their mark; people show initials. */
  agent?: boolean;
  working?: boolean;
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';

function Avatar({ entry }: { entry: PresenceEntry }) {
  return entry.agent ? (
    <span className={`presence-avatar is-agent${entry.working ? ' is-working' : ''}`}>
      <AgentMark id={entry.name} active={entry.working} />
    </span>
  ) : (
    <span className="presence-avatar">{initials(entry.name)}</span>
  );
}

/** Who else is here, as a small avatar stack that lists them on click. Nothing shows when you are alone. */
export function PresenceStack({ entries }: { entries: PresenceEntry[] }) {
  const popover = useDetailsPopover();
  if (!entries.length) return null;
  const shown = entries.slice(0, 3);
  const label = `${entries.map((entry) => entry.name).join(', ')} ${entries.length === 1 ? 'is' : 'are'} here`;
  return (
    <details ref={popover} className="presence">
      <summary aria-label={label} title={label}>
        {shown.map((entry) => (
          <Avatar key={entry.key} entry={entry} />
        ))}
        {entries.length > shown.length && (
          <span className="presence-avatar is-more">+{entries.length - shown.length}</span>
        )}
      </summary>
      <div className="presence-list">
        <p className="presence-heading">Here now</p>
        <ul>
          {entries.map((entry) => (
            <li key={entry.key}>
              <Avatar entry={entry} />
              <span>{entry.name}</span>
              <small>{entry.doing}</small>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

/** A quiet line under something others are changing: "Sam Rivera is editing the description". */
export function PresenceNote({ names, doing }: { names: string[]; doing: string }) {
  if (!names.length) return null;
  const who =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return (
    <p className="presence-note" role="status">
      <span className="presence-avatar" aria-hidden="true">
        {initials(names[0]!)}
      </span>
      {who} {names.length === 1 ? 'is' : 'are'} {doing}
    </p>
  );
}
