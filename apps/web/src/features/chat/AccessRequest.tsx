import { useState } from 'react';
import { Globe, ShieldQuestion } from 'lucide-react';
import type { AgentAccess, Session } from '../../shared/api/runtime';
import type { RuntimeAction } from '../../shared/api/runtime';
import { optionLabel } from '../../shared/lib/agent-access';

const asked: Record<keyof AgentAccess, Record<string, string>> = {
  files: { edit: 'Edit access', computer: 'Whole computer access' },
  internet: { sites: 'Internet access', on: 'Internet access' },
  approvals: { auto: 'Auto approvals', never: 'No approvals' },
};

/** The agent asks for more access; you choose how wide and for how long. */
export function AccessRequest({
  pending,
  working,
  act,
}: {
  pending: NonNullable<Session['pending']> & {
    access: NonNullable<NonNullable<Session['pending']>['access']>;
  };
  working: boolean;
  act: (action: RuntimeAction, input: object) => Promise<void>;
}) {
  const { access } = pending;
  const [breadth, setBreadth] = useState<'site' | 'all'>('site');
  const changed = (Object.keys(asked) as (keyof AgentAccess)[]).filter(
    (key) => access.wanted[key] !== access.current[key],
  );
  const title = changed
    .map((key) => asked[key][access.wanted[key]] ?? optionLabel(key, access.wanted[key]))
    .join(' and ');
  const decide = (decision: string) =>
    void act('decide', { approvalId: pending.id, decision, ...(access.site ? { breadth } : {}) });
  return (
    <article className="tool-card tool-approval access-request">
      <div className="tool-card-title">
        {changed.includes('internet') ? <Globe size={16} /> : <ShieldQuestion size={16} />}
        <span>
          <strong>{title || 'More access'}</strong>
        </span>
        <small className="tool-status">Approval needed</small>
      </div>
      <div className="tool-card-content">
        {access.reason && <p>{access.reason}</p>}
        {access.site && (
          <div className="access-request-breadth" role="radiogroup" aria-label="Which sites">
            <button
              type="button"
              role="radio"
              aria-checked={breadth === 'site'}
              onClick={() => setBreadth('site')}
            >
              {access.site}
            </button>
            {access.allSites && (
              <button
                type="button"
                role="radio"
                aria-checked={breadth === 'all'}
                onClick={() => setBreadth('all')}
              >
                All sites
              </button>
            )}
          </div>
        )}
        <div className="tool-approval-actions">
          <button
            type="button"
            className="primary"
            disabled={working}
            onClick={() => decide('allow_chat')}
          >
            Allow for this chat
          </button>
          <button
            type="button"
            className="secondary"
            disabled={working}
            onClick={() => decide('allow_once')}
          >
            Once
          </button>
          <button
            type="button"
            className="secondary"
            disabled={working}
            onClick={() => decide('allow_always')}
          >
            Always
          </button>
          <button
            type="button"
            className="secondary"
            disabled={working}
            onClick={() => decide('deny')}
          >
            Deny
          </button>
        </div>
      </div>
    </article>
  );
}

/** The quiet line a chat shows when its access changes. */
export function accessChangeText(event: { access?: AgentAccess; site?: string; scope?: string }) {
  const summary = event.access
    ? (Object.keys(asked) as (keyof AgentAccess)[])
        .map((key) => optionLabel(key, event.access![key]))
        .join(' · ')
    : '';
  if (event.scope === 'restored') return `Permissions back to ${summary}`;
  const scope =
    event.scope === 'once'
      ? ' for one command'
      : event.scope === 'project'
        ? ' for this project'
        : ' for this chat';
  return event.site
    ? `Allowed ${event.site}${scope}`
    : `Permissions${event.scope === 'chat' ? '' : scope}: ${summary}`;
}
