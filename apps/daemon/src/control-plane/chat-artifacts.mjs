import { randomUUID } from 'node:crypto';

const EXTENSIONS = { markdown: 'md', html: 'html', code: 'txt', word: 'md', slides: 'md', sheet: 'csv' };
const MAX_ARTIFACTS = 30;
const MAX_VERSIONS = 20;

/**
 * Documents, pages and code the agent makes in a chat, shown beside it. Each
 * version's content is stored as a chat file; the session keeps the list.
 */
export function createChatArtifacts({ contextFiles, event }) {
  async function store(s, artifact, content) {
    const version = artifact.versions.length + 1;
    const file = await contextFiles.add(
      s,
      {
        name: `artifact-${artifact.id}-v${version}.${EXTENSIONS[artifact.kind]}`,
        mime: EXTENSIONS[artifact.kind] === 'md' ? 'text/markdown' : 'text/plain',
        data: Buffer.from(content, 'utf8').toString('base64'),
      },
      'artifact',
      { exactUtf8Snapshot: true },
    );
    artifact.versions.push({ version, fileId: file.id, size: file.size, at: file.at });
    event(s, 'artifact_saved', { artifactId: artifact.id, version, title: artifact.title, kind: artifact.kind });
    return { id: artifact.id, version, note: 'Shown to the user beside the chat.' };
  }

  async function create(s, args) {
    s.artifacts ??= [];
    if (s.artifacts.length >= MAX_ARTIFACTS) throw new Error(`A chat holds up to ${MAX_ARTIFACTS} artifacts. Update one instead.`);
    const artifact = {
      id: randomUUID().slice(0, 8),
      title: args.title.trim(),
      kind: args.kind,
      ...(args.kind === 'code' && args.language ? { language: args.language.trim().toLowerCase() } : {}),
      versions: [],
    };
    const result = await store(s, artifact, args.content);
    s.artifacts.push(artifact);
    return result;
  }

  async function update(s, args) {
    const artifact = s.artifacts?.find((item) => item.id === args.id);
    if (!artifact) throw new Error('No artifact with that id in this chat.');
    if (artifact.versions.length >= MAX_VERSIONS) throw new Error(`An artifact keeps up to ${MAX_VERSIONS} versions. Make a new one.`);
    if (args.title) artifact.title = args.title.trim();
    return store(s, artifact, args.content);
  }

  /** An image the agent drew: stored as a PNG version of an image artifact. */
  async function image(s, { title, prompt, model, size }, data) {
    s.artifacts ??= [];
    if (s.artifacts.length >= MAX_ARTIFACTS) throw new Error(`A chat holds up to ${MAX_ARTIFACTS} artifacts.`);
    const artifact = { id: randomUUID().slice(0, 8), title: title.trim(), kind: 'image', prompt, model, size, versions: [] };
    const file = await contextFiles.add(s, { name: `artifact-${artifact.id}-v1.png`, mime: 'image/png', data }, 'artifact');
    artifact.versions.push({ version: 1, fileId: file.id, size: file.size, at: file.at });
    s.artifacts.push(artifact);
    event(s, 'artifact_saved', { artifactId: artifact.id, version: 1, title: artifact.title, kind: 'image' });
    return { id: artifact.id, note: 'Shown to the user in the chat and beside it.' };
  }

  return {
    image,
    tool: (s, call) => (call.name === 'create_artifact' ? create(s, call.arguments) : update(s, call.arguments)),
  };
}
