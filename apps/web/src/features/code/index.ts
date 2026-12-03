import { lazy } from 'react';
// The editor is large, so it loads only when Code opens.
export const CodePage = lazy(() =>
  import('./CodePage').then((module) => ({ default: module.CodePage })),
);
