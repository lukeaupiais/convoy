/** Turns a field key such as `ticketTitle` or `due_date` into sentence-case words (`ticketId` reads Ticket ID). */
export function humanize(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\bid\b/g, 'ID')
    .replace(/^./, (first) => first.toUpperCase());
}
