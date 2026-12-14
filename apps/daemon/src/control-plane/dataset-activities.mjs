const text = maxLength => ({ type: 'string', maxLength });
const object = (properties, required = [], additionalProperties = false) => ({
  type: 'object', properties, required, additionalProperties,
});
const dataset = text(64);
const key = text(300);
const revision = { type: 'integer', minimum: 0 };
const record = object({ key, value: object({}, [], true), revision }, ['key', 'value', 'revision'], true);
const putOutput = object({ key, revision,
  outcome: { type: 'string', enum: ['written', 'unchanged', 'conflict'] },
}, ['key', 'revision', 'outcome']);

export function datasetActivities(datasets) {
  function observation(id, label, method, inputSchema, outputSchema) {
    return {
      descriptor: {
        ref: { id: `datasets.${id}`, revision: 1 }, inputSchema, outputSchema, resources: { location: 'daemon' },
        effect: 'observation', approval: { required: false },
        cancellation: 'cooperative', confirmation: 'result', reconciliation: 'none',
        presentation: { label, group: 'Data' },
      },
      implementation: {
        async prepare() { return {}; },
        async dispatch({ run }, input) {
          return { state: 'completed', output: method(run.projectId, input) };
        },
      },
    };
  }

  return [
    observation('get-record', 'Read dataset record', datasets.get,
      object({ dataset, key }, ['dataset', 'key']),
      object({ found: { type: 'boolean' }, record }, ['found'])),
    observation('list-records', 'List dataset records', datasets.list,
      object({ dataset, afterKey: key, dueBefore: text(30), limit: { type: 'integer', minimum: 1, maximum: 10 } }, ['dataset']),
      object({ records: { type: 'array', items: record, maxItems: 10 }, afterKey: key }, ['records'])),
    {
      descriptor: {
        ref: { id: 'datasets.put-record', revision: 1 },
        inputSchema: object({ dataset, key, value: object({}, [], true), expectedRevision: revision, nextCheckAt: text(30) },
          ['dataset', 'key', 'value', 'expectedRevision']),
        outputSchema: putOutput, resources: { location: 'daemon' },
        effect: 'durable-effect', approval: { required: false, policy: 'command-policy' },
        cancellation: 'reconcile-after-dispatch', confirmation: 'result', reconciliation: 'adapter',
        presentation: { label: 'Write dataset record', group: 'Data' },
      },
      implementation: {
        async prepare(input, identity) {
          datasets.prepare(identity.projectId, input);
          return { operationId: `workflow:${identity.idempotencyKey}` };
        },
        async dispatch({ run }, input, { operationId }) {
          const output = await datasets.put(run.projectId, input, {
            operationId, writer: { principal: run.principal, workflowRunId: run.id },
          });
          return output.outcome === 'conflict'
            ? { state: 'failed', message: 'Dataset record revision changed before the write.' }
            : { state: 'completed', output };
        },
        async reconcile({ run }, _input, { operationId }) {
          const output = datasets.receipt(run.projectId, operationId);
          return output && output.outcome !== 'conflict' ? { state: 'applied', output } : { state: 'not_applied' };
        },
      },
    },
  ];
}
