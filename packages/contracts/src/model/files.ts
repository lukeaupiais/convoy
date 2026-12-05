export type ContextFile = {
  id: string;
  name: string;
  mime: string;
  size: number;
  hash: string;
  /** PDFs: how many pages; the agent reads their text. */
  pages?: number;
  source?: { path: string; runnerId: string; workspace: string };
  at: string;
};
