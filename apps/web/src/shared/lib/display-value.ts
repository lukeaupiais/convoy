/** How a stored scalar reads on screen: Yes/No for booleans and a dash when there is no value. */
export function scalarLabel(value: string | number | boolean | null | undefined): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}
