const permissions = new Map([
  ['createProjectDataset', 'project.manage'],
  ['listProjectDatasets', 'project.read'],
  ['getDatasetRecord', 'project.read'],
  ['listDatasetRecords', 'project.read'],
  ['putDatasetRecord', 'project.write'],
]);

const recordLimit = 10;
const maxValueBytes = 4096;
const pageEnvelope = { type: 'object', properties: {}, additionalProperties: true };
const namePattern = /^[a-z][a-z0-9-]{0,63}$/;

function text(value, limit, label) {
  if (typeof value !== 'string' || !value || value.length > limit ||
      /[\u0000-\u001f\u007f]/.test(value) || value.trim() !== value)
    throw new Error(`Invalid ${label}.`);
  return value;
}

function timestamp(value) {
  if (value == null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value))
    throw new Error('Provide a UTC timestamp for the dataset.');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid dataset timestamp.');
  const iso = date.toISOString();
  if (value !== iso && value !== iso.replace('.000Z', 'Z')) throw new Error('Invalid dataset timestamp.');
  return iso;
}

export function createDatasets({ state, now, save, validateSchema, validateValue, digest }) {
  state.datasetDefinitions ??= [];
  state.datasetRecords ??= [];
  state.datasetReceipts ??= [];
  const definitions = new Map(state.datasetDefinitions.map(item => [item.id, item]));
  const records = new Map(state.datasetRecords.map((item, index) => [item.id, index]));
  const receipts = new Map(state.datasetReceipts.map(item => [item.id, item]));

  function datasetId(projectId, dataset) {
    if (typeof dataset !== 'string' || !namePattern.test(dataset)) throw new Error('Use a lowercase dataset name with letters, digits and hyphens.');
    return JSON.stringify([projectId, dataset]);
  }

  function find(projectId, dataset) {
    const definition = definitions.get(datasetId(projectId, dataset));
    if (!definition) throw new Error('Dataset not found in this project.');
    return definition;
  }

  function recordId(definition, key) {
    return JSON.stringify([definition.id, text(key, 300, 'dataset record key')]);
  }

  function publicRecord(item) {
    const { id, datasetId, ...record } = item;
    return structuredClone(record);
  }

  function get(projectId, { dataset, key }) {
    const definition = find(projectId, dataset);
    const result = state.datasetRecords[records.get(recordId(definition, key))];
    return result ? { found: true, record: publicRecord(result) } : { found: false };
  }

  function list(projectId, { dataset, afterKey, dueBefore, limit = recordLimit }) {
    const definition = find(projectId, dataset);
    if (afterKey !== undefined) text(afterKey, 300, 'dataset cursor');
    if (!Number.isInteger(limit) || limit < 1 || limit > recordLimit)
      throw new Error(`Dataset list limit must be between 1 and ${recordLimit}.`);
    const deadline = timestamp(dueBefore);
    const matching = state.datasetRecords.filter(item => item.datasetId === definition.id &&
      (afterKey === undefined || item.key > afterKey) &&
      (!deadline || (item.nextCheckAt && item.nextCheckAt <= deadline)));
    matching.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
    return {
      records: matching.slice(0, limit).map(publicRecord),
      ...(matching.length > limit ? { afterKey: matching[limit - 1].key } : {}),
    };
  }

  async function create(projectId, { dataset, schema }) {
    const id = datasetId(projectId, dataset);
    if (schema?.type !== 'object') throw new Error('Dataset record schemas must describe an object.');
    validateSchema(schema);
    const existing = definitions.get(id);
    if (existing) {
      if (digest(existing.schema) !== digest(schema)) throw new Error('This dataset already has a different schema.');
      await save();
      return structuredClone(existing);
    }
    const definition = { id, projectId, dataset, schema: structuredClone(schema), createdAt: now() };
    definitions.set(id, definition);
    state.datasetDefinitions.push(definition);
    await save();
    return structuredClone(definition);
  }

  function prepare(projectId, { dataset, key, value, expectedRevision, nextCheckAt }) {
    const definition = find(projectId, dataset);
    const id = recordId(definition, key);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw new Error('Expected revision must be a nonnegative integer.');
    const checked = validateValue(value, definition.schema);
    if (Buffer.byteLength(JSON.stringify(checked)) > maxValueBytes) throw new Error('Dataset values are limited to 4096 bytes.');
    // Validate depth in the largest wrapper used by workflow activity results.
    validateValue({ records: [{ value: checked }] }, pageEnvelope);
    return { id, datasetId: definition.id, key, value: checked, expectedRevision, nextCheckAt: timestamp(nextCheckAt) };
  }

  function receiptId(projectId, operationId) {
    return JSON.stringify([projectId, operationId]);
  }

  async function put(projectId, input, { operationId, writer }) {
    const prepared = prepare(projectId, input);
    const { id, datasetId, key, value, expectedRevision, nextCheckAt } = prepared;
    const operation = operationId ? receiptId(projectId, operationId) : null;
    const intentDigest = operation ? digest(prepared) : null;
    const receipt = operation && receipts.get(operation);
    if (receipt) {
      if (receipt.intentDigest !== intentDigest) throw new Error('Dataset operation was already used with different input.');
      await save();
      return { ...receipt.output };
    }
    const index = records.get(id);
    const current = state.datasetRecords[index];
    const revision = current?.revision ?? 0;
    const conflict = revision !== expectedRevision;
    const changed = !conflict && (!current || current.nextCheckAt !== nextCheckAt || digest(current.value) !== digest(value));
    const outcome = conflict ? 'conflict' : changed ? 'written' : 'unchanged';
    const output = { key, revision: revision + Number(changed), outcome };
    if (changed) {
      const record = { id, datasetId, key, value, revision: output.revision, nextCheckAt, updatedAt: now(), writer: structuredClone(writer) };
      if (index === undefined) {
        records.set(id, state.datasetRecords.length);
        state.datasetRecords.push(record);
      } else state.datasetRecords[index] = record;
    }
    if (operation) {
      const entry = { id: operation, intentDigest, output };
      receipts.set(operation, entry);
      state.datasetReceipts.push(entry);
    }
    if (changed || operation) await save();
    return { ...output };
  }

  return {
    id: 'datasets',
    commands: [...permissions.keys()],
    accessForCommand(command) {
      const permission = permissions.get(command.action);
      return permission ? { projectId: command.projectId, permission } : null;
    },
    async command(command, { validateClient, principal }) {
      validateClient(command.client);
      const { projectId } = command;
      switch (command.action) {
        case 'createProjectDataset': return create(projectId, command);
        case 'listProjectDatasets': return structuredClone(state.datasetDefinitions.filter(item => item.projectId === projectId));
        case 'getDatasetRecord': return get(projectId, command);
        case 'listDatasetRecords': return list(projectId, command);
        case 'putDatasetRecord':
          return put(projectId, command, {
            operationId: command.requestId && `command:${text(command.requestId, 100, 'request ID')}`,
            writer: { principal },
          });
      }
      throw new Error('Unknown dataset command.');
    },
    get, list, put, prepare,
    receipt(projectId, operationId) {
      const receipt = receipts.get(receiptId(projectId, operationId));
      return receipt ? { ...receipt.output } : null;
    },
  };
}
