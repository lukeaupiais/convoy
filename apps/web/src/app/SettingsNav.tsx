import { ArrowLeft } from 'lucide-react';
import { Select } from '../shared/ui/Select';
import { settingsGroups } from './settings-pages';

/** Settings' own navigation, shown in place of the app's, like Linear and Vercel. */
export function SettingsNav({
  page,
  navigate,
  projects,
  projectId,
  openProject,
}: {
  page: string;
  navigate: (page: string) => void;
  projects: { id: string; name: string }[];
  projectId?: string;
  openProject: (id: string, page: 'Project settings') => void;
}) {
  const project = projects.find((p) => p.id === projectId);
  return (
    <nav className="settings-nav" aria-label="Settings">
      <button className="settings-back" onClick={() => navigate('Project board')}>
        <ArrowLeft size={16} aria-hidden="true" />
        <span className="nav-label-text">Back to {project?.name ?? 'Convoy'}</span>
      </button>
      {settingsGroups.map(([group, pages]) => (
        <section key={group} aria-label={group === 'Project' ? 'Project' : group}>
          <div className="nav-section-label">
            {group === 'Project' && projects.length > 1 ? (
              <Select
                aria-label="Project"
                value={projectId ?? ''}
                onChange={(e) => openProject(e.target.value, 'Project settings')}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            ) : (
              <span className="nav-label-text">
                {group === 'Project' ? (project?.name ?? group) : group}
              </span>
            )}
          </div>
          {pages.map(([id, label]) => (
            <button
              key={id}
              aria-current={page === id ? 'page' : undefined}
              onClick={() => navigate(id)}
            >
              <span className="nav-label-text">{label}</span>
            </button>
          ))}
        </section>
      ))}
    </nav>
  );
}
