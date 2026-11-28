import type { BoardColumn } from '../../shared/api/runtime';

/** The column that holds finished work, which the board shows collapsed: the last one named like Done. */
export function doneColumnId(columns: Pick<BoardColumn, 'id' | 'name'>[]) {
  return [...columns]
    .reverse()
    .find((column) => /^(done|complete|completed|closed|shipped)$/i.test(column.name.trim()))?.id;
}
