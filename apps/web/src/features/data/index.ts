import { lazy } from 'react';
// Data loads only when it opens, like Code.
export const DataPage = lazy(() =>
  import('./DataPage').then((module) => ({ default: module.DataPage })),
);
export { newDataQueryEvent } from './events';
