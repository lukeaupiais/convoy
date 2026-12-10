import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AtSign, FileText, Paperclip, Plus, X } from 'lucide-react';
import { command, type ContextFile } from '../../shared/api/runtime';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';
import { WorkflowArtifactContent } from '../workflows';
import { errorMessage } from '../../shared/lib/error';
import { countLabel, fileSize } from '../../shared/lib/number';

const url = (sessionId: string, file: ContextFile) =>
  `/api/context/${encodeURIComponent(sessionId)}/${file.id}`;
const previewKind = (file: ContextFile) => {
  const mime = file.mime.split(';')[0].trim().toLowerCase();
  if (mime === 'text/markdown' || (!mime && /\.md(?:own)?$/i.test(file.name))) return 'markdown';
  if (mime === 'text/plain') return 'plain';
  if (mime === 'application/json' || mime.endsWith('+json')) return 'json';
  return undefined;
};
const OFFICE = [
  ['wordprocessingml', 'Word', ''],
  ['spreadsheetml', 'Excel', 'sheet'],
  ['presentationml', 'PowerPoint', 'slide'],
] as const;
/** What the agent reads from a PDF or Office file, such as "Excel · 2 sheets · ". */
const fileKind = (file: ContextFile) => {
  if (file.pages) return `PDF · ${countLabel(file.pages, 'page')} · `;
  const office = OFFICE.find(([mime]) => file.mime.includes(mime));
  if (!office) return '';
  return `${office[1]} · ${office[2] && file.parts ? `${countLabel(file.parts, office[2])} · ` : ''}`;
};
export function AttachmentList({
  sessionId,
  files,
  remove,
  disabled = false,
}: {
  sessionId: string;
  files: ContextFile[];
  remove?: (id: string) => void;
  disabled?: boolean;
}) {
  const [preview, setPreview] = useState<ContextFile | null>(null);
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!preview) return;
    dialog.current?.showModal();
    setText(undefined);
    setError('');
    const controller = new AbortController();
    const kind = previewKind(preview);
    const isJson = kind === 'json';
    if (kind)
      void fetch(url(sessionId, preview), { signal: controller.signal })
        .then(async (r) => {
          if (!r.ok) throw new Error('Couldn’t open this file. Attach it again before sending.');
          const contents = await r.text();
          if (isJson) {
            try {
              setText(JSON.stringify(JSON.parse(contents), null, 2));
            } catch {
              setText(contents);
            }
          } else setText(contents);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(errorMessage(e));
        });
    return () => controller.abort();
  }, [preview, sessionId]);
  return (
    <>
      <div
        className="attachment-list"
        aria-label={remove ? 'Files to attach' : 'Message attachments'}
      >
        {files.map((f) => (
          <div className="attachment-chip" key={f.id}>
            <button
              type="button"
              onClick={() => setPreview(f)}
              title={f.source ? `Copy of ${f.source.path} from the workspace` : f.name}
            >
              {f.mime.startsWith('image/') ? (
                <img src={url(sessionId, f)} alt="" />
              ) : (
                <FileText size={18} />
              )}
              <span>
                <strong>{f.source ? `@${f.source.path}` : f.name}</strong>
                <small>
                  {f.source ? 'Copy of workspace file · ' : ''}
                  {fileKind(f)}
                  {fileSize(f.size)}
                </small>
              </span>
            </button>
            {remove && (
              <button
                type="button"
                className="remove-attachment"
                aria-label={`Remove ${f.name}`}
                disabled={disabled}
                onClick={() => remove(f.id)}
              >
                <X size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
      {preview && (
        <dialog
          ref={dialog}
          className="attachment-preview"
          onClose={() => setPreview(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) dialog.current?.close();
          }}
        >
          <header>
            <strong>{preview.name}</strong>
            <a href={url(sessionId, preview)} download={preview.name}>
              Download
            </a>
            <button
              type="button"
              aria-label="Close file preview"
              onClick={() => dialog.current?.close()}
            >
              <X size={18} />
            </button>
          </header>
          {preview.source && <p>Copy of {preview.source.path} from the workspace</p>}
          {error ? (
            <p role="alert">{error}</p>
          ) : preview.mime.startsWith('image/') ? (
            <img
              src={url(sessionId, preview)}
              alt={preview.name}
              onError={() => setError('Couldn’t show this image.')}
            />
          ) : previewKind(preview) ? (
            text === undefined ? (
              <p role="status">Loading…</p>
            ) : !text ? (
              <p>This file is empty.</p>
            ) : previewKind(preview) === 'markdown' ? (
              <WorkflowArtifactContent text={text} />
            ) : (
              <pre>{text}</pre>
            )
          ) : (
            <div>
              <p>
                {fileKind(preview)
                  ? 'The agent reads this file’s text. Download it to see it as made.'
                  : 'This file type can’t be previewed.'}
              </p>
              <p>
                {fileKind(preview) || `${preview.mime || 'Unknown file type'} · `}
                {fileSize(preview.size)}
              </p>
            </div>
          )}
        </dialog>
      )}
    </>
  );
}

export function AttachmentComposer({
  sessionId,
  files,
  onChange,
  onError,
  onBusy,
  disabled,
  workspace,
  menuItems,
  children,
}: {
  sessionId: string;
  files: ContextFile[];
  onChange: (files: ContextFile[]) => void;
  onError: (message: string) => void;
  onBusy: (busy: boolean) => void;
  disabled: boolean;
  workspace: boolean;
  /** More composer options in the same + menu, like Claude and ChatGPT. */
  menuItems?: (close: () => void) => ReactNode;
  children: (toolbar: ReactNode) => ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const menu = useDetailsPopover();
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState(false);
  const [path, setPath] = useState('');
  const [dragging, setDragging] = useState(false);
  async function attach(upload: File[] | string) {
    if (disabled || lock.current) return;
    lock.current = true;
    setBusy(true);
    onBusy(true);
    onError('');
    const added = [...files];
    try {
      if (added.length + (typeof upload === 'string' ? 1 : upload.length) > 4)
        throw new Error('Choose up to four attachments per message.');
      await command('claim', { sessionId, label: 'Web chat' });
      if (typeof upload === 'string') {
        const { result } = await command('attachContext', {
          sessionId,
          path: upload.trim().replace(/^@/, ''),
        });
        if (!added.some((f) => f.id === result.id)) added.push(result);
        setReference(false);
        setPath('');
      } else
        for (const file of upload) {
          if (!file.size || file.size > 4 * 1024 * 1024)
            throw new Error(`${file.name}: choose a non-empty file up to 4 MB (text: 64 KB).`);
          const data = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1]);
            reader.onerror = () => reject(new Error(`Couldn’t read ${file.name}.`));
            reader.readAsDataURL(file);
          });
          const { result } = await command('attachContext', {
            sessionId,
            name: file.name,
            mime: file.type,
            data,
          });
          if (!added.some((f) => f.id === result.id)) added.push(result);
        }
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      onChange(added);
      lock.current = false;
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <div
      className={`attachment-composer${dragging ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          setDragging(false);
          void attach(Array.from(e.dataTransfer.files));
        }
      }}
      onPaste={(e) => {
        const pasted = Array.from(e.clipboardData.files);
        if (pasted.length) {
          e.preventDefault();
          void attach(pasted);
        }
      }}
    >
      {!!files.length && (
        <AttachmentList
          sessionId={sessionId}
          files={files}
          disabled={disabled || busy}
          remove={(id) => onChange(files.filter((f) => f.id !== id))}
        />
      )}
      {reference && (
        <form
          className="workspace-reference"
          onSubmit={(e) => {
            e.preventDefault();
            void attach(path);
          }}
        >
          <label htmlFor={`context-path-${sessionId}`} className="sr-only">
            Workspace file path
          </label>
          <input
            id={`context-path-${sessionId}`}
            autoFocus
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="src/example.ts"
            maxLength={500}
          />
          <button type="submit" disabled={disabled || busy || !path.trim()}>
            Attach a copy
          </button>
          <button
            type="button"
            aria-label="Cancel adding a workspace file"
            onClick={() => setReference(false)}
          >
            <X size={16} />
          </button>
          <small>Path in this chat’s workspace. Text files up to 64 KB.</small>
        </form>
      )}
      {children(
        <div className="attachment-toolbar">
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept="image/png,image/jpeg,image/webp,application/pdf,.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.tsv,.json,.yaml,.yml,.toml,.xml,.html,.css,.js,.jsx,.ts,.tsx,.py,.go,.rs,.java,.c,.cpp,.h,.sh,.sql,.log,.diff,.patch"
            onChange={(e) => {
              void attach(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
          <details className="composer-popover attachment-menu" ref={menu}>
            <summary
              aria-label="Add files and more"
              title="Add files and more"
              aria-disabled={disabled}
              onClick={(e) => {
                if (disabled) e.preventDefault();
              }}
            >
              <Plus size={18} />
            </summary>
            <div className="composer-popover-panel">
              <button
                type="button"
                disabled={disabled || busy || files.length >= 4}
                onClick={() => {
                  if (menu.current) menu.current.open = false;
                  input.current?.click();
                }}
              >
                <Paperclip size={16} /> Add files or photos
              </button>
              {workspace && (
                <button
                  type="button"
                  disabled={disabled || busy || files.length >= 4}
                  onClick={() => {
                    if (menu.current) menu.current.open = false;
                    setReference(true);
                  }}
                >
                  <AtSign size={16} /> Workspace file
                </button>
              )}
              {menuItems && (
                <div className="composer-menu-extra">
                  {menuItems(() => {
                    if (menu.current) menu.current.open = false;
                  })}
                </div>
              )}
            </div>
          </details>
          {busy && <span role="status">Attaching…</span>}
          {dragging && <span>Drop files to attach</span>}
        </div>,
      )}
    </div>
  );
}
