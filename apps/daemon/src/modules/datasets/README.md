# Project datasets

A project dataset stores schema-validated records that can be used by several
workflow runs. The deployment owns the data and stores it alongside the project's
other resources. A dataset name belongs to one project. The same name in another
project has its own schema and records.

## Project commands

Use the authenticated runtime command endpoint, `POST /api/runtime`, with the
usual `client` and `projectId` fields.

| Command | Additional fields | Project permission |
| --- | --- | --- |
| `createProjectDataset` | `dataset`, `schema` | Manage |
| `listProjectDatasets` | | Read |
| `getDatasetRecord` | `dataset`, `key` | Read |
| `listDatasetRecords` | `dataset`, optional `afterKey`, `dueBefore`, `limit` | Read |
| `putDatasetRecord` | `dataset`, `key`, `value`, `expectedRevision`, optional `nextCheckAt`, `requestId` | Write |

Definitions use the same object schemas as workflow activities. Creating the same
name with the same schema can be retried. A different schema for an existing name
is rejected. Keys are chosen by the caller. Values are limited to 4 KiB. Writes
replace the value and next check time. Omit the next check time to clear it.

Use revision `0` for a new key. For an existing key, pass the revision from the
record read. A write returns `written`, `unchanged`, or `conflict`, with the
current revision. A conflict leaves the stored data untouched. To retry an exact
command after losing its response, reuse its request ID. To resolve a conflict,
read the record and use a new request ID with the freshly chosen revision.

Reads return up to ten records in key order. Continue with the returned
`afterKey`, if present. A UTC `dueBefore` selects records with a next check time
at or before the cutoff. Omit it to include records without a next check time.

## Workflow activities

The Data group provides `datasets.get-record`, `datasets.list-records`, and
`datasets.put-record`. The workflow run supplies the project and principal.
The run must have execute permission and the corresponding read or write
permission. Reads can pass records to later activities. Writes identify the
originating run, fail the activity on revision conflict, and reconcile from
a receipt saved together with the record.

Source polling, key selection, meaningful change detection, recheck timing,
and any resulting tickets belong to the workflow that uses the dataset.
