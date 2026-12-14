import { useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { Project } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import './agent-access-settings.css';

/** Files every agent run in the project gets, such as a CV the agent uploads to job forms. */
export function ProjectFilesSettings({ project }: { project: Project }) {
  // What the last change returned, until the project itself arrives newer.
  const [saved, setSaved] = useState<{ from: Project; project: Project }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const current = saved && saved.from === project ? saved.project : project;
  const files = current.files ?? [];

  async function change(
    action: 'attachProjectFile' | 'removeProjectFile',
    input: { name: string; mime: string; data: string } | { attachmentId: string },
  ) {
    setError('');
    setBusy(true);
    try {
      const { result } = await command(action, {
        projectId: current.id,
        revision: current.revision,
        ...input,
      } as never);
      setSaved({ from: project, project: result as Project });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function upload(selected: FileList | null) {
    const file = selected?.[0];
    if (!file) return;
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error(`Couldn’t read ${file.name}.`));
      reader.readAsDataURL(file);
    }).catch((caught) => {
      setError(errorMessage(caught));
      return undefined;
    });
    if (data)
      await change('attachProjectFile', { name: file.name, mime: file.type || 'text/plain', data });
  }

  return (
    <div className="agent-access">
      <div className="settings-rows">
        {files.map((file) => (
          <div className="settings-row project-memory-row" key={file.id}>
            <span>
              <Paperclip size={13} aria-hidden="true" /> {file.name}
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove ${file.name}`}
              title="Remove"
              disabled={busy}
              onClick={() => void change('removeProjectFile', { attachmentId: file.id })}
            >
              <X size={14} />
            </button>
          </div>
        ))}
        <div className="settings-row">
          <span>{files.length ? 'Add a file' : 'Files'}</span>
          <span className="agent-access-pair">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              Upload
            </button>
            <input
              ref={picker}
              type="file"
              hidden
              onChange={(event) => {
                void upload(event.target.files);
                event.target.value = '';
              }}
            />
            <span className="agent-access-upto">
              Every agent run in this project gets these files.
            </span>
          </span>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
