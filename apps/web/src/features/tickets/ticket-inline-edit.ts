import type { Ticket } from '../../shared/api/runtime';

export type InlineTextField = 'title' | 'description';
export type InlineTextPatch = Partial<Record<InlineTextField, string>>;

export function inlineTextPatch(
  field: InlineTextField,
  current: string,
  draft: string,
): InlineTextPatch | null {
  const value = field === 'title' ? draft.replace(/\s+/g, ' ').trim() : draft.trimEnd();
  if ((field === 'title' && !value) || value === current) return null;
  return { [field]: value };
}

export function inlineTextEditable(ticket: Ticket, field: InlineTextField) {
  return !ticket.externalLinks?.some(
    (link) => link.fieldOwnership?.[field] === 'external' || link.syncState === 'error',
  );
}
