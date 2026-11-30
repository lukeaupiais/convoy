import { formatDateTime } from './time';

/** A saved skill version by name and when it was saved, never by its id or digest. */
export const savedVersionLabel = (snapshot?: { name: string; capturedAt: string }) =>
  snapshot
    ? `${snapshot.name} · saved ${formatDateTime(snapshot.capturedAt)}`
    : 'Unavailable saved version';
