import {
  AI_AGENT_PROVIDERS,
  AI_PROVIDERS,
  DEFAULT_MODEL,
  getAIAgentModelsForProvider,
  getAIAgentProvider,
  getAIModelsForProvider,
  getAIResponseText,
  normalizeAIAgentModel,
  normalizeAIModel,
  type AIProvider,
} from '../../../src/services/aiModels';
import {
  getAIAgentOptions,
  parseAIProviderTurn,
  prepareAIProviderTurn,
} from '../../../src/services/aiProviderAdapters';

describe('current AI models', () => {
  it('carries OpenAI reasoning and tool results through stateless follow-up turns', () => {
    const first = prepareAIProviderTurn({
      provider: 'openai',
      model: 'gpt-6.3-astra',
      message: 'Inspect the graph',
      options: { include: ['message.output_text.logprobs'] },
    });
    expect(first.body.store).toBe(false);
    expect(first.body.include).toEqual([
      'message.output_text.logprobs',
      'reasoning.encrypted_content',
    ]);
    const reasoning = {
      type: 'reasoning',
      id: 'rs_1',
      summary: [],
      encrypted_content: 'encrypted-state',
    };
    const call = {
      type: 'function_call',
      call_id: 'call_1',
      name: 'inspect_graph',
      arguments: '{}',
    };
    const turn = parseAIProviderTurn(
      'openai',
      { output: [reasoning, call] },
      first.state,
    );
    const next = prepareAIProviderTurn({
      provider: 'openai',
      model: 'gpt-6.3-astra',
      state: turn.state,
      toolResults: [
        {
          callId: turn.toolCalls[0].id,
          name: turn.toolCalls[0].name,
          content: 'graph data',
        },
      ],
    });
    expect(next.body.input).toEqual([
      { role: 'user', content: 'Inspect the graph' },
      reasoning,
      call,
      { type: 'function_call_output', call_id: 'call_1', output: 'graph data' },
    ]);
  });
  it.each<[AIProvider, string]>([
    ['claude', 'claude-fable-5-2'],
    ['claude', 'claude-opus-5-6'],
    ['claude', 'claude-sonnet-5-6'],
    ['claude', 'claude-haiku-5-5'],
    ['openai', 'gpt-6.3-astra'],
    ['openai', 'gpt-6.2-sol'],
    ['openai', 'gpt-6.1-terra'],
    ['openai', 'gpt-6-luna'],
    ['gemini', 'gemini-helium'],
    ['gemini', 'gemini-4-neon'],
    ['gemini', 'gemini-4-carbon'],
    ['gemini', 'gemini-3.5-flash-lite'],
    ['deepseek', 'deepseek-flash'],
    ['kimi', 'kimi-k3.1-pro'],
    ['kimi', 'kimi-k3.1-pro-highspeed'],
    ['kimi', 'kimi-k3.2-flash'],
  ])('preserves and routes %s model %s', (provider, model) => {
    expect(normalizeAIModel(provider, model)).toBe(model);
    expect(normalizeAIAgentModel(model)).toBe(model);
    expect(getAIAgentProvider(model)).toBe(provider);
    expect(
      prepareAIProviderTurn({ provider, model, message: 'Hello' }).body.model,
    ).toBe(model);
  });

  it.each<[AIProvider, string, unknown]>([
    ['claude', 'claude-sonnet-5-6', { effort: 'medium' }],
    ['claude', 'claude-opus-5-6', { effort: 'medium' }],
    ['claude', 'claude-fable-5-2', { effort: 'medium' }],
    ['claude', 'claude-haiku-5-5', { effort: 'medium' }],
    ['deepseek', 'deepseek-flash', undefined],
  ])(
    'sets the assistant effort for %s model %s',
    (provider, model, expected) => {
      const { body } = prepareAIProviderTurn({
        provider,
        model,
        message: 'Hello',
        options: getAIAgentOptions(provider, model),
      });
      expect(body.output_config).toEqual(expected);
    },
  );

  it.each(['kimi-k3.2-flash', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'])(
    'sets high assistant effort for %s',
    (model) => {
      const { body } = prepareAIProviderTurn({
        provider: 'kimi',
        model,
        message: 'Hello',
        options: getAIAgentOptions('kimi', model),
      });
      expect(body.reasoning_effort).toBe('high');
      expect(body).not.toHaveProperty('output_config');
    },
  );

  it('reports a Claude refusal with its category', () => {
    const parse = (data: object) =>
      parseAIProviderTurn('claude', { content: [], ...data }, { messages: [] });
    expect(
      parse({ stop_reason: 'refusal', stop_details: { category: 'cyber' } })
        .refusal,
    ).toContain('declined this request for safety reasons (cyber)');
    expect(parse({ stop_reason: 'refusal' }).refusal).toContain('declined');
    expect(parse({ stop_reason: 'end_turn' })).not.toHaveProperty('refusal');
  });

  it('keeps defaults selectable and model IDs unambiguous', () => {
    const ids = AI_PROVIDERS.flatMap((provider) =>
      provider.models.map((model) => model.value),
    );
    expect(new Set(ids).size).toBe(ids.length);
    for (const provider of AI_AGENT_PROVIDERS) {
      expect(
        getAIAgentModelsForProvider(provider.value).some(
          (model) => model.value === provider.defaultModel,
        ),
      ).toBe(true);
    }
  });

  it('sends a manually entered custom model using Chat Completions', () => {
    expect(getAIModelsForProvider('custom')).toEqual([]);
    expect(normalizeAIModel('custom')).toBe('');
    expect(normalizeAIModel('custom', 'kimi-k2.6')).toBe('kimi-k2.6');
    const model = normalizeAIModel('custom', ' test/model:latest ');
    const prepared = prepareAIProviderTurn({
      provider: 'custom',
      model,
      message: 'Hello',
      maxTokens: 64,
      options: { stream: true, max_completion_tokens: 999 },
    });
    expect(prepared.body).toEqual({
      model: 'test/model:latest',
      messages: [{ role: 'user', content: 'Hello' }],
      max_tokens: 64,
    });
    const response = {
      choices: [
        {
          message: { role: 'assistant', content: 'Hello back' },
          finish_reason: 'stop',
        },
      ],
    };
    expect(parseAIProviderTurn('custom', response, prepared.state).text).toBe(
      'Hello back',
    );
    expect(getAIResponseText('custom', response)).toBe('Hello back');
  });

  it.each<[AIProvider, string, string]>([
    ['claude', 'claude-fable-5-1', 'claude-fable-5-2'],
    ['claude', 'claude-fable-5', 'claude-fable-5-2'],
    ['claude', 'claude-opus-5', 'claude-opus-5-6'],
    ['claude', 'claude-opus-4-8', 'claude-opus-5-6'],
    ['claude', 'claude-sonnet-5', 'claude-sonnet-5-6'],
    ['claude', 'claude-sonnet-4-6', 'claude-sonnet-5-6'],
    ['claude', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5'],
    ['openai', 'gpt-6-astra', 'gpt-6.3-astra'],
    ['openai', 'gpt-5.6', 'gpt-6.2-sol'],
    ['openai', 'gpt-5.6-sol', 'gpt-6.2-sol'],
    ['openai', 'gpt-5.6-terra', 'gpt-6.1-terra'],
    ['openai', 'gpt-5.6-luna', 'gpt-6-luna'],
    ['gemini', 'gemini-3.8-flash', 'gemini-helium'],
    ['gemini', 'gemini-3.1-pro-preview', 'gemini-4-neon'],
    ['gemini', 'gemini-3.7-flash', 'gemini-helium'],
    ['gemini', 'gemini-3.6-flash', 'gemini-helium'],
    ['gemini', 'gemini-3.5-flash', 'gemini-helium'],
    ['gemini', 'gemini-3-flash-preview', 'gemini-helium'],
    ['gemini', 'gemini-2.5-flash', 'gemini-helium'],
    ['gemini', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'],
    ['gemini', 'gemini-2.5-flash-lite', 'gemini-3.5-flash-lite'],
    ['gemini', 'gemini-2.5-pro', 'gemini-4-neon'],
    ['deepseek', 'deepseek-v4-flash', 'deepseek-flash'],
    ['kimi', 'kimi-k2.6', 'kimi-k3.2-flash'],
    ['kimi', 'kimi-k2.7-code', 'kimi-k3.2-flash'],
    ['kimi', 'kimi-k2.7-code-highspeed', 'kimi-k3.2-flash'],
    ['kimi', 'kimi-k3', 'kimi-k3.1-pro'],
  ])('migrates saved %s model %s to %s', (provider, model, replacement) => {
    expect(normalizeAIModel(provider, model)).toBe(replacement);
    expect(normalizeAIAgentModel(model)).toBe(replacement);
    expect(getAIAgentProvider(model)).toBe(provider);
    expect(
      getAIModelsForProvider(provider).some((item) => item.value === model),
    ).toBe(false);
  });

  it.each(['gemini-2.5-flash-image', 'gemini-3.1-flash-image'])(
    'migrates the old image model %s to an image model only in graph controls',
    (model) => {
      expect(normalizeAIModel('gemini', model)).toBe('gemini-nano-banana-3');
      expect(normalizeAIAgentModel(model)).toBe(DEFAULT_MODEL);
      expect(
        getAIModelsForProvider('gemini').some((item) => item.value === model),
      ).toBe(false);
    },
  );

  it.each([
    'gemini-3-pro-image',
    'gemini-nano-banana-3',
    'gemini-3.1-flash-lite-image',
  ])('offers %s only in graph AI controls', (model) => {
    expect(
      getAIModelsForProvider('gemini').some((item) => item.value === model),
    ).toBe(true);
    expect(
      getAIAgentModelsForProvider('gemini').some(
        (item) => item.value === model,
      ),
    ).toBe(false);
    expect(normalizeAIModel('gemini', model)).toBe(model);
    expect(normalizeAIAgentModel(model)).toBe(DEFAULT_MODEL);
    const { body } = prepareAIProviderTurn({
      provider: 'gemini',
      model,
      message: 'Draw a house',
    });
    expect(body.generationConfig).toMatchObject({
      responseModalities: ['TEXT', 'IMAGE'],
    });
  });

  it('sends Nano Banana 3 requests without an output limit', () => {
    const { body } = prepareAIProviderTurn({
      provider: 'gemini',
      model: 'gemini-nano-banana-3',
      maxTokens: 4096,
    });
    expect(body.generationConfig).not.toHaveProperty('maxOutputTokens');
  });

  it('sets the Gemini 4 thinking level and lets options override it', () => {
    const config = (model: string, options?: Record<string, unknown>) =>
      prepareAIProviderTurn({ provider: 'gemini', model, options }).body
        .generationConfig;
    expect(config('gemini-helium')).toMatchObject({
      thinkingConfig: { thinkingLevel: 'medium' },
    });
    expect(
      config('gemini-helium', { thinkingConfig: { thinkingLevel: 'low' } }),
    ).toMatchObject({ thinkingConfig: { thinkingLevel: 'low' } });
    expect(config('gemini-3.5-flash-lite')).not.toHaveProperty(
      'thinkingConfig',
    );
  });

  it.each(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'])(
    'sets medium assistant effort for %s',
    (model) => {
      const { body } = prepareAIProviderTurn({
        provider: 'openai',
        model,
        message: 'Hello',
        options: getAIAgentOptions('openai', model),
      });
      expect(body.reasoning).toEqual({ effort: 'medium' });
    },
  );

  it('sends the OpenAI system prompt once, as the first input item', () => {
    const request = {
      provider: 'openai' as const,
      model: 'gpt-6.2-sol',
      systemPrompt: 'Be helpful',
    };
    const first = prepareAIProviderTurn({ ...request, message: 'One' });
    const next = prepareAIProviderTurn({
      ...request,
      state: first.state,
      message: 'Two',
    });
    expect(next.body).not.toHaveProperty('instructions');
    expect(next.body.input).toEqual([
      { role: 'developer', content: 'Be helpful' },
      { role: 'user', content: 'One' },
      { role: 'user', content: 'Two' },
    ]);
  });

  it('limits Nano Banana 2 Lite output to its supported token budget', () => {
    const { body } = prepareAIProviderTurn({
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite-image',
      maxTokens: 16384,
    });
    expect(body.generationConfig).toMatchObject({ maxOutputTokens: 4096 });
  });
});
