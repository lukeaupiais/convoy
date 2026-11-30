import { useState } from 'react';
import { command } from '../../shared/api/runtime';
import type {
  ExecutionEnvelope,
  ExecutionProfile,
  ExecutionProfileId,
  Project,
  RuntimeState,
  Ticket,
} from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { errorMessage } from '../../shared/lib/error';

const workspaceAccess: Record<ExecutionEnvelope['filesystem']['workspace'], string> = {
  none: 'No access to project files.',
  'read-only': 'Can read project files.',
  'read-write': 'Can read and edit project files.',
  host: 'Can read and edit files on the computer.',
};
const networkAccess: Record<ExecutionEnvelope['network']['mode'], string> = {
  none: 'No internet access.',
  allowlist: 'Internet access to approved sites only.',
  private: 'Private network access only.',
  host: 'Full internet access.',
};
const reviewerLabel: Record<ExecutionProfile['approval']['reviewer'], string> = {
  user: 'You approve risky steps.',
  policy: 'Risky steps are checked automatically.',
  none: 'Nothing is reviewed.',
};

export function ExecutionProfileEditor({
  state,
  target,
  ticket = false,
}: {
  state: RuntimeState;
  target: Project | Ticket;
  ticket?: boolean;
}) {
  const initial = target.executionProfile ?? (ticket ? 'inherit' : 'ask');
  const [profile, setProfile] = useState<ExecutionProfileId | 'inherit'>(initial);
  const [revision, setRevision] = useState(target.revision);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const selected = state.executionProfiles.find((entry) => entry.id === profile);

  async function save() {
    setWorking(true);
    setMessage('');
    setError('');
    try {
      const result = await command(
        'setExecutionProfile',
        ticket
          ? { taskId: Number(target.id), revision, profile }
          : { projectId: String(target.id), revision, profile: profile as ExecutionProfileId },
      );
      setRevision(result.result.revision);
      setMessage('Permissions saved. Work already assigned keeps the permissions it started with.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="placement-editor">
      <div className="runtime-form">
        <label>
          Permissions
          <Select
            value={profile}
            onChange={(event) => setProfile(event.target.value as ExecutionProfileId | 'inherit')}
          >
            {ticket && <option value="inherit">Project default</option>}
            {state.executionProfiles.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {selected && (
        <p className="muted">
          {selected.envelope.isolation === 'host'
            ? 'Runs directly on a trusted computer, with the access of the user running it.'
            : selected.envelope.isolation === 'none'
              ? 'Agents can’t run anything.'
              : `${workspaceAccess[selected.envelope.filesystem.workspace]} ${networkAccess[selected.envelope.network.mode]}`}{' '}
          {reviewerLabel[selected.approval.reviewer]}
        </p>
      )}
      <button className="secondary" disabled={working} onClick={save}>
        {working ? 'Saving…' : 'Save permissions'}
      </button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
