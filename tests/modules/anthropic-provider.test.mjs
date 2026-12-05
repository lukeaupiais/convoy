import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAnthropicProvider,
  encodeMessages,
} from '../../apps/daemon/src/adapters/providers/anthropic-messages.mjs';

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

const sse = (events) =>
  new Response(
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );

const thinking = { type: 'thinking', thinking: '', signature: 'sig-1' };

function streamedToolTurn() {
  return sse([
    {
      type: 'message_start',
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [],
        stop_reason: null,
        usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 0 },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-1' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Reading' } },
    { type: 'content_block_stop', index: 1 },
    {
      type: 'content_block_start',
      index: 2,
      content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} },
    },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":"README.md"}' } },
    { type: 'content_block_stop', index: 2 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } },
    { type: 'message_stop' },
  ]);
}

test('Anthropic adapter lists Claude models with their effort and context limits', async () => {
  const requests = [];
  const adapter = createAnthropicProvider({
    id: 'anthropic',
    name: 'Claude',
    endpoint: 'https://api.anthropic.com',
    fetch: async (url, init) => {
      requests.push({ url: String(url), headers: new Headers(init.headers) });
      return json({
        data: [
          {
            id: 'claude-opus-5-5',
            display_name: 'Claude Opus 5.5',
            max_input_tokens: 1_000_000,
            max_tokens: 128_000,
            capabilities: {
              image_input: { supported: true },
              effort: { supported: true },
              thinking: { supported: true, types: { adaptive: { supported: true } } },
            },
          },
          { id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5', capabilities: { effort: { supported: false } } },
        ],
        has_more: false,
        first_id: 'claude-opus-5-5',
        last_id: 'claude-haiku-4-5',
      });
    },
  });
  const models = await adapter.discoverModels({ token: 'sk-ant-test' });
  assert.match(requests[0].url, /^https:\/\/api\.anthropic\.com\/v1\/models/);
  assert.equal(requests[0].headers.get('authorization'), 'Bearer sk-ant-test');
  assert.deepEqual(
    models.map((model) => [model.id, model.name, model.verifiedCapabilities.reasoning, model.verifiedCapabilities.adaptiveThinking]),
    [
      ['claude-opus-5-5', 'Claude Opus 5.5', true, true],
      ['claude-haiku-4-5', 'Claude Haiku 4.5', false, false],
    ],
  );
  assert.equal(models[0].verifiedCapabilities.contextWindow, 1_000_000);
});

test('Anthropic adapter streams a tool turn, sends effort, and keeps thinking for the same model', async () => {
  let body;
  const adapter = createAnthropicProvider({
    id: 'anthropic',
    name: 'Claude',
    endpoint: 'https://api.anthropic.com',
    fetch: async (url, init) => {
      body = JSON.parse(init.body);
      return streamedToolTurn();
    },
  });
  const events = [];
  for await (const event of adapter.generate({
    model: 'claude-opus-5-5',
    capabilities: { reasoning: true, adaptiveThinking: true, maximumOutputTokens: 128_000 },
    modelSettings: { reasoningEffort: 'high' },
    prompt: {
      stableInstructions: 'Rules.',
      turnInstructions: 'Context.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Read the readme' }] }],
    },
    tools: [{ name: 'read_file', description: 'Read', parameters: { type: 'object', properties: {} } }],
    token: 'sk-ant-test',
  }))
    events.push(event);

  assert.deepEqual(body.output_config, { effort: 'high' });
  assert.deepEqual(body.thinking, { type: 'adaptive' });
  assert.equal(body.max_tokens, 64_000);
  assert.deepEqual(body.system.map((block) => block.text), ['Rules.', 'Context.']);
  assert.deepEqual(body.tools[0].input_schema, { type: 'object', properties: {} });
  assert.deepEqual(events[0], { type: 'delta', text: 'Reading' });
  const result = events.at(-1);
  assert.equal(result.message.stopReason, 'toolUse');
  assert.deepEqual(result.usage, { inputTokens: 100, outputTokens: 7, cachedInputTokens: 90 });
  const [kept, text, call] = result.message.content;
  assert.equal(text.text, 'Reading');
  assert.deepEqual(call, { type: 'toolCall', id: 'toolu_1', name: 'read_file', arguments: { path: 'README.md' } });

  const history = [
    { role: 'user', content: 'Read the readme' },
    result.message,
    { role: 'toolResult', toolCallId: 'toolu_1', content: [{ type: 'text', text: '# Hi' }] },
  ];
  const replayed = encodeMessages(history, 'claude-opus-5-5');
  assert.deepEqual(replayed[1].content[0], thinking);
  assert.equal(replayed[2].content[0].tool_use_id, 'toolu_1');
  // Another model never sees this model's thinking.
  assert.equal(encodeMessages(history, 'claude-sonnet-5-5')[1].content[0].type, 'text');
  assert.equal(kept.type, 'thinking');
});

test('Anthropic adapter maps ids from other providers and refuses effort a model lacks', async () => {
  const encoded = encodeMessages([
    { role: 'user', content: 'Hi' },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '', thinkingSignature: JSON.stringify({ type: 'reasoning' }) },
        { type: 'toolCall', id: 'call_1|fc_1', name: 'shell', arguments: {} },
      ],
    },
    { role: 'toolResult', toolCallId: 'call_1|fc_1', content: [], isError: true },
    { role: 'user', content: 'And now?' },
  ]);
  assert.deepEqual(encoded[1].content, [{ type: 'tool_use', id: 'call_1', name: 'shell', input: {} }]);
  assert.deepEqual(encoded[2], {
    role: 'user',
    content: [
      { type: 'tool_result', tool_use_id: 'call_1', content: [{ type: 'text', text: '(no output)' }], is_error: true },
      { type: 'text', text: 'And now?' },
    ],
  });

  const adapter = createAnthropicProvider({
    id: 'anthropic',
    name: 'Claude',
    fetch: async () => assert.fail('no request expected'),
  });
  await assert.rejects(
    async () => {
      for await (const _ of adapter.generate({
        model: 'claude-haiku-4-5',
        capabilities: { reasoning: false },
        modelSettings: { reasoningEffort: 'low' },
        messages: [{ role: 'user', content: 'Hi' }],
        token: 'k',
      }));
    },
    (error) => error.providerOutcome === 'not-sent',
  );
});

test('Anthropic adapter reports a rejected key as a rejected, non-retryable outcome', async () => {
  const adapter = createAnthropicProvider({
    id: 'anthropic',
    name: 'Claude',
    fetch: async () => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401),
  });
  await assert.rejects(
    async () => {
      for await (const _ of adapter.generate({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'Hi' }], token: 'bad' }));
    },
    (error) => error.providerOutcome === 'rejected' && error.retryable === false && /API key/.test(error.publicMessage),
  );
});
