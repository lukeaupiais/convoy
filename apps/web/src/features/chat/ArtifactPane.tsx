import {
  BookOpen,
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Presentation,
  Sheet,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { command, type Session } from '../../shared/api/runtime';
import { copyText } from '../../shared/lib/browser';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { wikiHref } from '../knowledge';
import { SheetPreview, SlidesPreview } from './OfficePreview';

export type Artifact = NonNullable<Session['artifacts']>[number];
const KINDS = {
  markdown: 'Document',
  html: 'Page',
  code: 'Code',
  word: 'Word document',
  slides: 'Slides',
  sheet: 'Spreadsheet',
  image: 'Image',
} as const;
/** Kinds the agent writes as Markdown or CSV that download as Office files. */
const OFFICE = {
  word: { extension: 'docx', app: 'Word' },
  slides: { extension: 'pptx', app: 'PowerPoint' },
  sheet: { extension: 'xlsx', app: 'Excel' },
} as const;
const officeOf = (kind: Artifact['kind']) =>
  kind === 'word' || kind === 'slides' || kind === 'sheet' ? OFFICE[kind] : undefined;
const ICONS = { slides: Presentation, sheet: Sheet, markdown: FileText, word: FileText } as const;

const fileUrl = (sessionId: string, fileId: string) =>
  `/api/context/${encodeURIComponent(sessionId)}/${fileId}`;
/** Where an image artifact's picture is, to show it in the chat. */
export function artifactImage(session: Session, id: string, version = 1) {
  const artifact = session.artifacts?.find((item) => item.id === id);
  const entry = artifact?.versions.find((item) => item.version === version);
  return artifact?.kind === 'image' && entry
    ? fileUrl(String(session.id), entry.fileId)
    : undefined;
}

/** The card an artifact leaves in the chat; it opens the artifact beside the chat. */
export function ArtifactCard({
  title,
  kind,
  version,
  open,
  selected,
  image,
}: {
  title: string;
  kind: Artifact['kind'];
  version: number;
  open: () => void;
  selected: boolean;
  /** Images show their picture in the card. */
  image?: string;
}) {
  if (image)
    return (
      <button
        type="button"
        className={`artifact-card image${selected ? ' selected' : ''}`}
        onClick={open}
      >
        <img src={image} alt={title} />
        <span>
          <strong>{title}</strong>
          <small>{KINDS[kind]}</small>
        </span>
      </button>
    );
  const Icon = kind in ICONS ? ICONS[kind as keyof typeof ICONS] : FileCode2;
  return (
    <button type="button" className={`artifact-card${selected ? ' selected' : ''}`} onClick={open}>
      <span className="artifact-card-icon">
        <Icon size={17} aria-hidden="true" />
      </span>
      <span>
        <strong>{title}</strong>
        <small>
          {KINDS[kind]} · v{version}
        </small>
      </span>
    </button>
  );
}

const fileName = (artifact: Artifact, extension?: string) =>
  `${artifact.title.replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '') || 'artifact'}.${
    extension ??
    (artifact.kind === 'markdown'
      ? 'md'
      : artifact.kind === 'html'
        ? 'html'
        : artifact.kind === 'sheet'
          ? 'csv'
          : 'txt')
  }`;

/** An artifact beside the chat: rendered, or as source, with its versions. */
export function ArtifactPane({
  sessionId,
  projectId,
  artifact,
  version,
  pick,
  close,
}: {
  sessionId: string;
  projectId?: string;
  artifact: Artifact;
  version: number;
  pick: (version: number) => void;
  close: () => void;
}) {
  const entry =
    artifact.versions.find((item) => item.version === version) ?? artifact.versions.at(-1)!;
  const [content, setContent] = useState<string>();
  const [error, setError] = useState('');
  const [source, setSource] = useState(artifact.kind === 'code');
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState('');
  const office = officeOf(artifact.kind);
  useEffect(() => {
    let live = true;
    setContent(undefined);
    setError('');
    // Images show from their URL; there is no text to load.
    if (artifact.kind === 'image') {
      setContent('');
      return;
    }
    fetch(fileUrl(sessionId, entry.fileId))
      .then(async (response) => {
        if (!response.ok)
          throw new Error((await response.json()).error ?? 'Couldn’t open the artifact.');
        return response.text();
      })
      .then((text) => live && setContent(text))
      .catch((caught) => live && setError(errorMessage(caught)));
    return () => {
      live = false;
    };
  }, [sessionId, entry.fileId, artifact.kind]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([content ?? ''], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName(artifact);
    link.click();
    URL.revokeObjectURL(url);
  };
  const saveToWiki = async () => {
    setError('');
    try {
      const { result } = await command('saveKnowledgeDraft', {
        projectId,
        expectedRevision: 0,
        title: artifact.title,
        body: content ?? '',
      });
      setSaved(result.id);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };
  return (
    <aside className="artifact-pane" aria-label={`Artifact: ${artifact.title}`}>
      <div className="artifact-pane-bar">
        <strong title={artifact.title}>{artifact.title}</strong>
        {artifact.versions.length > 1 ? (
          <Select
            aria-label="Version"
            value={String(entry.version)}
            onChange={(event) => pick(Number(event.target.value))}
          >
            {artifact.versions.map((item) => (
              <option key={item.version} value={item.version}>
                v{item.version}
              </option>
            ))}
          </Select>
        ) : (
          <span className="artifact-pane-version">v1</span>
        )}
        <span className="artifact-pane-gap" />
        {artifact.kind !== 'code' && artifact.kind !== 'image' && (
          <button
            type="button"
            className="artifact-pane-button"
            aria-pressed={source}
            aria-label="Show source"
            title="Show source"
            onClick={() => setSource((value) => !value)}
          >
            <Code2 size={15} aria-hidden="true" />
          </button>
        )}
        {artifact.kind !== 'image' && (
          <button
            type="button"
            className="artifact-pane-button"
            aria-label="Copy"
            title="Copy"
            disabled={content === undefined}
            onClick={() => {
              void copyText(content ?? '');
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
          </button>
        )}
        {office ? (
          <a
            className="artifact-pane-save"
            href={`/api/context/${encodeURIComponent(sessionId)}/${entry.fileId}/${office.extension}`}
            download={fileName(artifact, office.extension)}
            title={`Download as a ${office.app} file`}
          >
            <Download size={15} aria-hidden="true" /> {office.app}
          </a>
        ) : artifact.kind === 'image' ? (
          <a
            className="artifact-pane-button"
            href={fileUrl(sessionId, entry.fileId)}
            download={fileName(artifact, 'png')}
            aria-label="Download"
            title="Download"
          >
            <Download size={15} aria-hidden="true" />
          </a>
        ) : (
          <button
            type="button"
            className="artifact-pane-button"
            aria-label="Download"
            title="Download"
            disabled={content === undefined}
            onClick={download}
          >
            <Download size={15} aria-hidden="true" />
          </button>
        )}
        {artifact.kind === 'markdown' &&
          projectId &&
          (saved ? (
            <a className="artifact-pane-save" href={wikiHref({ projectId, pageId: saved })}>
              <BookOpen size={15} aria-hidden="true" /> Open in wiki
            </a>
          ) : (
            <button
              type="button"
              className="artifact-pane-save"
              disabled={content === undefined}
              onClick={() => void saveToWiki()}
            >
              <BookOpen size={15} aria-hidden="true" /> Save to wiki
            </button>
          ))}
        <button
          type="button"
          className="artifact-pane-button"
          aria-label="Close artifact"
          title="Close"
          onClick={close}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      {error && (
        <p className="artifact-pane-error" role="alert">
          {error}
        </p>
      )}
      {content !== undefined &&
        (source ? (
          <pre className="artifact-pane-source">
            <code>{content}</code>
          </pre>
        ) : artifact.kind === 'html' ? (
          // No same-origin: the page's scripts can't reach Convoy.
          <iframe
            className="artifact-pane-frame"
            title={artifact.title}
            sandbox="allow-scripts"
            srcDoc={content}
          />
        ) : artifact.kind === 'image' ? (
          <figure className="artifact-pane-image">
            <img src={fileUrl(sessionId, entry.fileId)} alt={artifact.prompt ?? artifact.title} />
            <figcaption>
              {[artifact.prompt && `“${artifact.prompt}”`, artifact.size, artifact.model]
                .filter(Boolean)
                .join(' · ')}
            </figcaption>
          </figure>
        ) : artifact.kind === 'slides' ? (
          <SlidesPreview content={content} />
        ) : artifact.kind === 'sheet' ? (
          <SheetPreview content={content} />
        ) : (
          <div className="artifact-pane-document">
            <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
          </div>
        ))}
    </aside>
  );
}
