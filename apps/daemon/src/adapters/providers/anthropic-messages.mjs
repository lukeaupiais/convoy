import Anthropic from '@anthropic-ai/sdk';

const DEFAULT_MAX_TOKENS = 32_000;
const EFFORTS = new Set(['low', 'medium', 'high']);

function publicFailure(caught, sent) {
  const status = typeof caught?.status === 'number' ? caught.status : 0;
  const reached = sent || status > 0;
  const error = new Error(caught instanceof Error ? caught.message : String(caught));
  error.providerOutcome = !reached ? 'not-sent' : status > 0 ? 'rejected' : 'uncertain';
  error.retryable = !reached || status === 408 || status === 429 || status >= 500;
  if (caught?.requestID) error.providerRequestId = caught.requestID;
  error.publicMessage =
    status === 401 || status === 403
      ? 'Anthropic rejected the API key. Check this provider connection.'
      : status === 429
        ? 'Anthropic rate limit or quota was reached.'
        : error.providerOutcome === 'uncertain'
          ? 'The connection to Anthropic ended after dispatch. Inspect the provider outcome before retrying.'
          : 'Anthropic is unavailable. Check the connection.';
  return error;
}

// Tool ids from other providers can hold characters Anthropic refuses; map them the same way both sides.
const toolId = (id) => String(id ?? '').split('|')[0].replace(/[^a-zA-Z0-9_-]/g, '_') || 'tool';

function userContent(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  return (content ?? []).flatMap((block) => {
    if (block.type === 'text' && block.text) return [{ type: 'text', text: block.text }];
    if (block.type === 'image')
      return [{ type: 'image', source: { type: 'base64', media_type: block.mimeType, data: block.data } }];
    return [];
  });
}

/** The provider's own thinking block, replayed unchanged, only to the model that wrote it. */
function storedThinking(block, model) {
  try {
    const saved = JSON.parse(block.thinkingSignature);
    return saved?.provider === 'anthropic' && saved.model === model ? saved.block : undefined;
  } catch {
    return undefined;
  }
}

export function encodeMessages(input = [], model) {
  const output = [];
  const push = (role, content) => {
    if (!content.length) return;
    const last = output.at(-1);
    if (last?.role === role) last.content.push(...content);
    else output.push({ role, content });
  };
  for (const message of input) {
    if (message.role === 'user') push('user', userContent(message.content));
    else if (message.role === 'toolResult') {
      const content = userContent(message.content);
      push('user', [
        {
          type: 'tool_result',
          tool_use_id: toolId(message.toolCallId),
          content: content.length ? content : [{ type: 'text', text: '(no output)' }],
          ...(message.isError ? { is_error: true } : {}),
        },
      ]);
    } else if (message.role === 'assistant')
      push(
        'assistant',
        (message.content ?? []).flatMap((block) => {
          if (block.type === 'thinking' && block.thinkingSignature) {
            const saved = storedThinking(block, model);
            return saved ? [saved] : [];
          }
          if (block.type === 'text' && block.text) return [{ type: 'text', text: block.text }];
          if (block.type === 'toolCall')
            return [{ type: 'tool_use', id: toolId(block.id), name: block.name, input: block.arguments ?? {} }];
          return [];
        }),
      );
  }
  return output;
}

function encodeTools(tools = []) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters ?? { type: 'object', properties: {} },
  }));
}

const STOP = { tool_use: 'toolUse', max_tokens: 'length', model_context_window_exceeded: 'length' };

/** Claude models through Anthropic's Messages API, with effort for the models that take it. */
export function createAnthropicProvider({ id, name, endpoint, fetch }) {
  if (!id || !name) throw new Error('Provider id and name are required.');
  const client = (token) => {
    // Without a key the SDK would fall back to credentials on the daemon host; never use those.
    if (!token)
      throw Object.assign(new Error('Add an Anthropic API key to this connection.'), {
        providerOutcome: 'not-sent',
        retryable: false,
        publicMessage: 'Add an Anthropic API key to this connection.',
      });
    return new Anthropic({
      apiKey: token,
      // Always explicit, so ANTHROPIC_BASE_URL or a local sign-in on the daemon host never redirects it.
      baseURL: endpoint ? String(endpoint).replace(/\/+(v1)?\/*$/, '') : 'https://api.anthropic.com',
      ...(fetch ? { fetch } : {}),
    });
  };
  return {
    id,
    name,
    protocol: 'anthropic-messages',
    capabilities: ['streaming', 'tool-calls', 'model-discovery', 'reasoning-effort'],
    async inspectConnection({ token, signal } = {}) {
      const models = await this.discoverModels({ token, signal });
      return { available: true, modelCount: models.length, observedAt: new Date().toISOString() };
    },
    async discoverModels({ token, signal } = {}) {
      const found = [];
      try {
        for await (const model of client(token).models.list({}, { signal })) found.push(model);
      } catch (caught) {
        throw caught.providerOutcome ? caught : publicFailure(caught, false);
      }
      return found.map((model) => {
        const caps = model.capabilities ?? {};
        const images = caps.image_input?.supported !== false;
        return {
          id: model.id,
          name: model.display_name ?? model.id,
          input: images ? ['text', 'image'] : ['text'],
          verifiedCapabilities: {
            inputModalities: images ? ['text', 'image'] : ['text'],
            outputModalities: ['text'],
            streaming: true,
            toolCalls: 'parallel',
            structuredOutput: caps.structured_outputs?.supported === true,
            reasoning: caps.effort?.supported === true,
            adaptiveThinking: caps.thinking?.types?.adaptive?.supported === true,
            ...(model.max_input_tokens ? { contextWindow: model.max_input_tokens } : {}),
            ...(model.max_tokens ? { maximumOutputTokens: model.max_tokens } : {}),
            promptCaching: 'automatic',
          },
        };
      });
    },
    async *generate({ model, prompt, messages, systemPrompt, tools, token, signal, modelSettings, capabilities }) {
      const effort = modelSettings?.reasoningEffort;
      if (effort && (!EFFORTS.has(effort) || capabilities?.reasoning === false))
        throw Object.assign(new Error('This Claude model does not take an effort setting.'), {
          providerOutcome: 'not-sent',
          retryable: false,
        });
      const stable = prompt ? prompt.stableInstructions : systemPrompt;
      const system = [
        ...(stable ? [{ type: 'text', text: stable, cache_control: { type: 'ephemeral' } }] : []),
        ...(prompt?.turnInstructions ? [{ type: 'text', text: prompt.turnInstructions }] : []),
      ];
      const body = {
        model,
        max_tokens: Math.min(capabilities?.maximumOutputTokens ?? DEFAULT_MAX_TOKENS, 64_000),
        ...(system.length ? { system } : {}),
        messages: encodeMessages(prompt?.messages ?? messages, model),
        cache_control: { type: 'ephemeral' },
        ...(tools?.length ? { tools: encodeTools(tools), tool_choice: { type: 'auto' } } : {}),
        ...(capabilities?.adaptiveThinking ? { thinking: { type: 'adaptive' } } : {}),
        ...(effort ? { output_config: { effort } } : {}),
      };
      let stream;
      let sent = false;
      try {
        stream = client(token).messages.stream(body, { signal });
        for await (const event of stream) {
          sent = true;
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta' && event.delta.text)
            yield { type: 'delta', text: event.delta.text };
        }
      } catch (caught) {
        if (signal?.aborted) throw new Error('Request was aborted.');
        throw caught.providerOutcome ? caught : publicFailure(caught, sent);
      }
      let final;
      try {
        final = await stream.finalMessage();
      } catch (caught) {
        if (signal?.aborted) throw new Error('Request was aborted.');
        throw publicFailure(caught, true);
      }
      if (final.stop_reason === 'refusal')
        throw Object.assign(new Error('Claude declined to continue this request.'), {
          providerOutcome: 'rejected',
          retryable: false,
          publicMessage: 'Claude declined to continue this request.',
          providerRequestId: final.id,
        });
      const content = final.content.flatMap((block) => {
        if (block.type === 'text') return block.text ? [{ type: 'text', text: block.text }] : [];
        if (block.type === 'tool_use')
          return [{ type: 'toolCall', id: block.id, name: block.name, arguments: block.input ?? {} }];
        if (block.type === 'thinking' || block.type === 'redacted_thinking')
          return [
            {
              type: 'thinking',
              thinking: block.thinking ?? '',
              thinkingSignature: JSON.stringify({ provider: 'anthropic', model, block }),
            },
          ];
        return [];
      });
      const usage = final.usage ?? {};
      yield {
        type: 'result',
        providerRequestId: final.id,
        message: {
          role: 'assistant',
          content,
          stopReason: STOP[final.stop_reason] ?? 'stop',
          timestamp: Date.now(),
        },
        usage: {
          inputTokens:
            (usage.input_tokens ?? 0) +
            (usage.cache_read_input_tokens ?? 0) +
            (usage.cache_creation_input_tokens ?? 0),
          outputTokens: usage.output_tokens ?? 0,
          ...(usage.cache_read_input_tokens ? { cachedInputTokens: usage.cache_read_input_tokens } : {}),
        },
      };
    },
  };
}
