import type { DataQueryResult } from '../../shared/api/runtime';

const field = (value: string | number | null) => {
  if (value === null) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Query results as CSV, with a header row and NULL as an empty field. */
export function toCsv(result: Pick<DataQueryResult, 'columns' | 'rows'>) {
  return [result.columns.map((column) => column.name), ...result.rows]
    .map((row) => row.map(field).join(','))
    .join('\r\n');
}
