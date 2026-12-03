/// <reference types="vite/client" />
import manifest from 'material-icon-theme/dist/material-icons.json';
import { iconName, type IconFor } from './file-icons';

// Each icon is its own file, fetched only when a name in the tree needs it.
const urls = import.meta.glob<string>(
  '../../../../../node_modules/material-icon-theme/icons/*.svg',
  {
    eager: true,
    query: '?no-inline',
    import: 'default',
  },
);
const byName = new Map(
  Object.entries(urls).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4), url]),
);

/** Material Icon Theme's icons for Convoy's dark editor. */
export const materialIcons: IconFor = (name, folder, open) =>
  byName.get(iconName(manifest, name, folder, open));
