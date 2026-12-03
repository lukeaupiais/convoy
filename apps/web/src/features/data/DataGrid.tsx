import type { DataCell, DataColumn } from '../../shared/api/runtime';

const NUMERIC = /^(int|smallint|bigint|integer|numeric|decimal|real|double|float|serial|money)/i;

/**
 * Rows in a grid as TablePlus shows them: row numbers, column names with their types, numbers
 * right-aligned and NULL in italics. Clicking a column name sorts by it when `sort` is given.
 */
export function DataGrid({
  columns,
  rows,
  offset = 0,
  sorted,
  sort,
}: {
  columns: DataColumn[];
  rows: DataCell[][];
  offset?: number;
  sorted?: { column: string; direction: 'asc' | 'desc' };
  sort?: (column: string) => void;
}) {
  const numeric = columns.map((column) => NUMERIC.test(column.type));
  return (
    <div className="data-grid">
      <table>
        <thead>
          <tr>
            <th className="data-rownum" aria-label="Row" />
            {columns.map((column, index) => {
              const direction = sorted?.column === column.name ? sorted.direction : undefined;
              const label = (
                <>
                  {column.name}
                  {column.type && <i>{column.type}</i>}
                  {direction && <span aria-hidden="true">{direction === 'asc' ? ' ↑' : ' ↓'}</span>}
                </>
              );
              return (
                <th
                  key={index}
                  aria-sort={
                    direction ? (direction === 'asc' ? 'ascending' : 'descending') : undefined
                  }
                >
                  {sort ? <button onClick={() => sort(column.name)}>{label}</button> : label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              <td className="data-rownum">{offset + index + 1}</td>
              {row.map((value, column) => (
                <td
                  key={column}
                  className={value === null ? 'is-null' : numeric[column] ? 'is-number' : undefined}
                  title={typeof value === 'string' && value.length > 40 ? value : undefined}
                >
                  {value === null ? 'NULL' : String(value)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
