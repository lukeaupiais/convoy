import { lazy } from 'react';
// The editor is large, so it loads only when Code opens.
export const CodePage = lazy(() =>
  import('./CodePage').then((module) => ({ default: module.CodePage })),
);
// The editor itself, for other views that edit text, such as Data's SQL tabs.
export const CodeEditor = lazy(() =>
  import('./CodeEditor').then((module) => ({ default: module.CodeEditor })),
);
