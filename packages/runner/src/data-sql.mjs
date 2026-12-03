/** SQL helpers shared by the Postgres and SQLite sides of the Data view. */
export const PAGE_ROWS = 50;
export const MAX_QUERY_ROWS = 1000;
const MAX_CELL_CHARS = 2000;

/** A quoted identifier, the same in Postgres and SQLite. */
export const ident = (name) => `"${String(name).replaceAll('"', '""')}"`;

/** A value the grid can show: long text is cut, binary shown as hex, numbers kept. */
export function cell(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) {
    const hex = Buffer.from(value.subarray(0, 64)).toString('hex');
    return `\\x${hex}${value.length > 64 ? '…' : ''}`;
  }
  if (typeof value === 'object') value = JSON.stringify(value);
  if (typeof value === 'string' && value.length > MAX_CELL_CHARS)
    return `${value.slice(0, MAX_CELL_CHARS)}…`;
  return value;
}

const COMPARE = new Set(['=', '!=', '<', '>', '<=', '>=']);

/**
 * The grid's filter: one column, an operator and a value. The column must be one of the
 * table's, and the value is always a query parameter.
 */
export function filterClause(filter, columns, placeholder, like, asText) {
  if (!filter) return { sql: '', params: [] };
  if (!columns.includes(filter.column)) throw new Error('Filter on one of the table’s columns.');
  const column = ident(filter.column);
  if (filter.op === 'is null' || filter.op === 'is not null')
    return { sql: ` where ${column} ${filter.op}`, params: [] };
  const value = String(filter.value ?? '');
  if (filter.op === 'contains')
    return { sql: ` where ${asText(column)} ${like} ${placeholder()}`, params: [`%${value}%`] };
  if (!COMPARE.has(filter.op)) throw new Error('Choose how to filter.');
  return {
    sql: ` where ${column} ${filter.op === '!=' ? '<>' : filter.op} ${placeholder()}`,
    params: [value],
  };
}

export function orderClause(sort, columns) {
  if (!sort) return '';
  if (!columns.includes(sort.column)) throw new Error('Sort by one of the table’s columns.');
  return ` order by ${ident(sort.column)} ${sort.direction === 'desc' ? 'desc' : 'asc'}`;
}
