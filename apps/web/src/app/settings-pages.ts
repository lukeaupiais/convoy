/** Settings has its own navigation: the open project's pages, then the workspace's. */
export const settingsGroups: readonly (readonly [
  string,
  readonly (readonly [string, string])[],
])[] = [
  [
    'Project',
    [
      ['Project settings', 'General'],
      ['Project work types', 'Work types'],
      ['Project boards', 'Connected boards'],
      ['Project agents', 'Agents'],
      ['Project secrets', 'Secrets'],
      ['Project production', 'Production'],
    ],
  ],
  [
    'Workspace',
    [
      ['Memory', 'Memory'],
      ['Agents', 'Agent profiles'],
      ['Providers', 'Providers'],
      ['Environments', 'Environments'],
      ['Integrations', 'Integrations'],
      ['Plugins', 'Plugins'],
      ['AI apps', 'AI apps'],
      ['Notifications', 'Notifications'],
    ],
  ],
];

/** Every settings page with its label in the settings navigation. */
export const settingsPages = settingsGroups.flatMap(([, pages]) => pages);

export const isSettingsPage = (page: string) => settingsPages.some(([id]) => id === page);
