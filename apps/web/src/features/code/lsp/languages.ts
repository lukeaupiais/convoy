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
