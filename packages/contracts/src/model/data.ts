/** Where a project's database is: an env-file key, a SQLite file or a project secret, never a password. */
export type ProjectDatabase = (
  | { source: 'env'; file: string; key: string }
  | { source: 'sqlite'; path: string }
  /** A pasted URL, kept as an encrypted project secret. */
  | { source: 'secret'; name: string }
) & {
  /** The database's name, shown in Data's top bar. */
  label: string;
  /** The address without its password, such as postgres://app@localhost:5432/app_dev. */
  display?: string;
  readOnly: boolean;
};

/** A database Data found in the repository, which Connect offers. */
export type FoundDatabase =
  | { source: 'env'; file: string; key: string; label: string; display: string }
  | { source: 'sqlite'; path: string; label: string };

/** A query saved with the project, which Data lists under Queries. */
export type SavedDataQuery = { id: string; name: string; sql: string };

export type DataTableRef = { schema: string; name: string };
export type DataTableSummary = DataTableRef & { kind: 'table' | 'view'; rows: number | null };
export type DataColumn = { name: string; type: string };
export type DataCell = string | number | null;
export type DataFilter = {
  column: string;
  op: '=' | '!=' | '<' | '>' | '<=' | '>=' | 'contains' | 'is null' | 'is not null';
  value?: string;
};
export type DataSort = { column: string; direction: 'asc' | 'desc' };
export type DataPage = { columns: DataColumn[]; rows: DataCell[][]; total: number; offset: number };
export type DataStructure = {
  columns: (DataColumn & { nullable: boolean; default: string | null })[];
  indexes: { name: string; definition: string }[];
  foreignKeys: { name: string; definition: string }[];
};
export type DataQueryResult = {
  columns: DataColumn[];
  rows: DataCell[][];
  truncated: boolean;
  /** Rows a statement without results changed, such as an update. */
  changed: number | null;
  command: string | null;
  ms: number;
};
