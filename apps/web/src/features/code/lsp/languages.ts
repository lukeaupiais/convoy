import type { CodePlugin } from '../../../shared/api/runtime';

/** The language server a file needs and the LSP language ID it is opened with, by extension. */
const byExtension: Record<string, { server: string; languageId: string }> = {};
const add = (server: string, languageId: string, extensions: string[]) =>
  extensions.forEach((extension) => (byExtension[extension] = { server, languageId }));
add('typescript', 'typescript', ['ts', 'mts', 'cts']);
add('typescript', 'typescriptreact', ['tsx']);
add('typescript', 'javascript', ['js', 'mjs', 'cjs']);
add('typescript', 'javascriptreact', ['jsx']);
add('json', 'json', ['json']);
add('json', 'jsonc', ['jsonc']);
add('css', 'css', ['css']);
add('css', 'scss', ['scss']);
add('css', 'less', ['less']);
add('html', 'html', ['html', 'htm']);
add('yaml', 'yaml', ['yml', 'yaml']);
add('python', 'python', ['py', 'pyi']);
add('go', 'go', ['go']);
add('rust', 'rust', ['rs']);

export function languageOf(path: string) {
  const name = path.split('/').at(-1) ?? '';
  if (/^(tsconfig|jsconfig)(\..+)?\.json$/.test(name)) return byExtension.jsonc;
  return byExtension[name.split('.').at(-1)?.toLowerCase() ?? ''];
}

/** A server a file uses: Convoy's own for its language, or one a plugin brings for its extension. */
export type FileServer = {
  key: string;
  name: string;
  languageId: string;
  open: { language: string; plugin?: { pluginId: string; server: string } };
};

/** Every server for a file, Convoy's own first, then the plugins' in order. */
export function serversOf(path: string, plugins: CodePlugin[] = []): FileServer[] {
  const own = languageOf(path);
  const name = path.split('/').at(-1) ?? '';
  const extension = name.includes('.') ? `.${name.split('.').at(-1)!.toLowerCase()}` : '';
  return [
    ...(own
      ? [
          {
            key: own.server,
            name: serverNames[own.server],
            languageId: own.languageId,
            open: { language: own.server },
          },
        ]
      : []),
    ...plugins.flatMap((plugin) =>
      plugin.languageServers
        .filter((server) => extension && server.extensionToLanguage[extension])
        .map((server) => {
          const languageId = server.extensionToLanguage[extension];
          return {
            key: `plugin:${plugin.pluginId}:${server.name}`,
            name: plugin.name,
            languageId,
            open: {
              language: languageId,
              plugin: { pluginId: plugin.pluginId, server: server.name },
            },
          };
        }),
    ),
  ];
}

/** How the status bar names a server. */
export const serverNames: Record<string, string> = {
  typescript: 'TypeScript',
  json: 'JSON',
  css: 'CSS',
  html: 'HTML',
  yaml: 'YAML',
  python: 'Python',
  go: 'Go',
  rust: 'Rust',
};

/** The workspace path of a file the server names, or undefined outside the repository. */
export function pathOf(rootUri: string, uri: string) {
  if (!uri.startsWith(`${rootUri}/`)) return undefined;
  return uri
    .slice(rootUri.length + 1)
    .split('/')
    .map(decodeURIComponent)
    .join('/');
}

export const uriOf = (rootUri: string, path: string) =>
  `${rootUri}/${path.split('/').map(encodeURIComponent).join('/')}`;
