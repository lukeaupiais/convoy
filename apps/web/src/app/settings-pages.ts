/** The pages behind the sidebar's one Settings entry, with their tab labels. */
export const settingsPages = [
  ['Project settings', 'Project'],
  ['Agents', 'Agents'],
  ['Integrations', 'Integrations'],
  ['Providers', 'Providers'],
  ['Environments', 'Environments'],
] as const;

export const isSettingsPage = (page: string) => settingsPages.some(([id]) => id === page);
