import { useState } from 'react';
import { X } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { AgentAccess, Project } from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { errorMessage } from '../../shared/lib/error';
import { aboveLimit, accessOf, accessSettings, noLimit } from '../../shared/lib/agent-access';
import './agent-access-settings.css';

/** What a project's agents start with, the most they can get, and the sites they may reach. */
export function AgentAccessSettings({ project }: { project: Project }) {
  const [saved, setSaved] = useState<Project>(project);
  const [site, setSite] = useState('');
  const [error, setError] = useState('');
  const current = saved.revision >= project.revision ? saved : project;
  const access = accessOf(current.executionProfile);
  const limit = current.agentAccessLimit ?? noLimit;

  async function run(action: Parameters<typeof command>[0], input: object) {
    setError('');
    try {
      const { result } = await command(action, {
        projectId: current.id,
        revision: current.revision,
        ...input,
      } as never);
      setSaved(result as Project);
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    }
  }
  const change = (next: AgentAccess) =>
    run('setExecutionProfile', { profile: `${next.files}/${next.internet}/${next.approvals}` });

  return (
    <div className="agent-access">
      <p className="settings-hint">What a new chat starts with, and the most anyone can give it.</p>
      <div className="settings-rows" role="group" aria-label="What agents can do">
        {accessSettings.map((setting) => (
          <div className="settings-row" key={setting.key}>
            <span>{setting.label}</span>
            <span className="agent-access-pair">
              <Select
                aria-label={`${setting.label} default`}
                value={access[setting.key]}
                onChange={(event) => void change({ ...access, [setting.key]: event.target.value })}
              >
                {setting.options.map(([value, label]) => (
                  <option
                    key={value}
                    value={value}
                    disabled={aboveLimit(setting.key, value, limit)}
                  >
                    {label}
                  </option>
                ))}
              </Select>
              <span className="agent-access-upto">up to</span>
              <Select
                aria-label={`${setting.label} limit`}
                value={limit[setting.key]}
                onChange={(event) =>
                  void run('setAgentAccessLimit', {
                    accessLimit: { ...limit, [setting.key]: event.target.value },
                  })
                }
              >
                {setting.options.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </span>
          </div>
        ))}
        <div className="settings-row">
          <span>Approved sites</span>
          <span className="agent-access-sites">
            {current.approvedSites?.map((name) => (
              <span key={name} className="agent-access-site">
                <code>{name}</code>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${name}`}
                  title="Remove"
                  onClick={() => void run('removeApprovedSite', { site: name })}
                >
                  <X size={14} />
                </button>
              </span>
            ))}
            <form
              className="agent-access-add"
              onSubmit={(event) => {
                event.preventDefault();
                void run('addApprovedSite', { site }).then((done) => done && setSite(''));
              }}
            >
              <input
                aria-label="Site"
                placeholder="api.example.com"
                value={site}
                onChange={(event) => setSite(event.target.value)}
              />
              <button className="secondary" disabled={!site.trim()}>
                Add
              </button>
            </form>
          </span>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
