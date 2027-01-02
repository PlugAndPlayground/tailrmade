export type AIProvider =
  'claude' | 'deepseek' | 'gemini' | 'openai' | 'kimi' | 'custom';

export interface AIModelDefinition {
  value: string;
  label: string;
  generatesImages?: boolean;
  maxOutputTokens?: number;
  // Some image models fail when a request sets an output limit.
  omitMaxOutputTokens?: boolean;
  // Reasoning effort for assistant turns; leave unset if the API rejects it.
  // Gemini uses it for every request, see buildGemini.
  agentEffort?: 'low' | 'medium' | 'high';
}

export interface AIProviderDefinition {
  value: AIProvider;
  label: string;
  defaultModel: string;
  supportsAgent: boolean;
  models: AIModelDefinition[];
  extractResponseText: (data: unknown) => string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function joinTextParts(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .map((part) =>
      isRecord(part) && typeof part.text === 'string' ? part.text : '',
    )
    .join('');
}

function extractContentResponseText(data: unknown): string {
  return isRecord(data) ? joinTextParts(data.content) : '';
}

function extractCustomResponseText(data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.choices)) {
    return extractContentResponseText(data);
  }
  const choice = data.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) return '';
  const content = choice.message.content;
  return typeof content === 'string' ? content : joinTextParts(content);
}

function extractGeminiResponseText(data: unknown): string {
  if (!isRecord(data)) return '';
  const normalized = joinTextParts(data.content);
  if (normalized) return normalized;
  if (!Array.isArray(data.candidates)) return '';
  const firstCandidate = data.candidates[0];
  if (!isRecord(firstCandidate) || !isRecord(firstCandidate.content)) return '';
  return joinTextParts(firstCandidate.content.parts);
}

export const DEFAULT_MODEL = 'claude-sonnet-5-6';
export const DEFAULT_MODEL_GEMINI = 'gemini-helium';
export const DEEPSEEK_V4_PRO_MODEL = 'deepseek-v4-pro';
export const DEFAULT_MODEL_DEEPSEEK = 'deepseek-flash';
export const DEFAULT_MODEL_OPENAI = 'gpt-6.2-sol';
export const DEFAULT_MODEL_KIMI = 'kimi-k3.2-flash';

// Resolve saved selections without keeping superseded models in the menus.
const MODEL_REPLACEMENTS: Readonly<Record<string, string>> = {
  'claude-fable-5-1': 'claude-fable-5-2',
  'claude-fable-5': 'claude-fable-5-2',
  'claude-opus-5': 'claude-opus-5-6',
  'claude-opus-4-8': 'claude-opus-5-6',
  'claude-sonnet-5': DEFAULT_MODEL,
  'claude-sonnet-4-6': DEFAULT_MODEL,
  'claude-haiku-4-5-20251001': 'claude-haiku-5-5',
  'deepseek-v4-flash': DEFAULT_MODEL_DEEPSEEK,
  'gemini-3.8-flash': DEFAULT_MODEL_GEMINI,
  'gemini-3.7-flash': DEFAULT_MODEL_GEMINI,
  'gemini-3.6-flash': DEFAULT_MODEL_GEMINI,
  'gemini-3.5-flash': DEFAULT_MODEL_GEMINI,
  'gemini-3-flash-preview': DEFAULT_MODEL_GEMINI,
  'gemini-2.5-flash': DEFAULT_MODEL_GEMINI,
  'gemini-3.1-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-3.1-pro-preview': 'gemini-4-neon',
  'gemini-2.5-pro': 'gemini-4-neon',
  'gemini-3.1-flash-image': 'gemini-nano-banana-3',
  'gemini-2.5-flash-image': 'gemini-nano-banana-3',
  'gpt-6-astra': 'gpt-6.3-astra',
  'gpt-5.6-sol': DEFAULT_MODEL_OPENAI,
  'gpt-5.6': DEFAULT_MODEL_OPENAI,
  'gpt-5.6-terra': 'gpt-6.1-terra',
  'gpt-5.6-luna': 'gpt-6-luna',
  'kimi-k3': 'kimi-k3.1-pro',
  'kimi-k2.7-code': DEFAULT_MODEL_KIMI,
  'kimi-k2.7-code-highspeed': DEFAULT_MODEL_KIMI,
  'kimi-k2.6': DEFAULT_MODEL_KIMI,
};

function resolveAIModel(model: string): string {
  return Object.prototype.hasOwnProperty.call(MODEL_REPLACEMENTS, model)
    ? MODEL_REPLACEMENTS[model]
    : model;
}

// Shared by agent and graph AI controls; verified against provider docs 2027-01-02.
export const AI_PROVIDERS: AIProviderDefinition[] = [
  {
    value: 'claude',
    label: 'Anthropic',
    defaultModel: DEFAULT_MODEL,
    supportsAgent: true,
    extractResponseText: extractContentResponseText,
    models: [
      {
        value: 'claude-fable-5-2',
        label: 'Claude Fable 5.2',
        agentEffort: 'medium',
      },
      {
        value: 'claude-opus-5-6',
        label: 'Claude Opus 5.6',
        agentEffort: 'medium',
      },
      {
        value: DEFAULT_MODEL,
        label: 'Claude Sonnet 5.6',
        agentEffort: 'medium',
      },
      {
        value: 'claude-haiku-5-5',
        label: 'Claude Haiku 5.5',
        agentEffort: 'medium',
      },
    ],
  },
  {
    value: 'deepseek',
    label: 'DeepSeek',
    defaultModel: DEFAULT_MODEL_DEEPSEEK,
    supportsAgent: true,
    extractResponseText: extractContentResponseText,
    models: [
      { value: DEFAULT_MODEL_DEEPSEEK, label: 'DeepSeek V4.1 Flash' },
      // Text only: the API replaces images with a placeholder.
      { value: DEEPSEEK_V4_PRO_MODEL, label: 'DeepSeek V4 Pro' },
    ],
  },
  {
    value: 'gemini',
    label: 'Google',
    defaultModel: DEFAULT_MODEL_GEMINI,
    supportsAgent: true,
    extractResponseText: extractGeminiResponseText,
    models: [
      {
        value: DEFAULT_MODEL_GEMINI,
        label: 'Gemini Helium',
        agentEffort: 'medium',
      },
      { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
      {
        value: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        agentEffort: 'medium',
      },
      {
        value: 'gemini-4-carbon',
        label: 'Gemini 4 Carbon',
        agentEffort: 'medium',
      },
      {
        value: 'gemini-3-pro-image',
        label: 'Nano Banana Pro',
        generatesImages: true,
      },
      {
        value: 'gemini-nano-banana-3',
        label: 'Nano Banana 3',
        generatesImages: true,
        omitMaxOutputTokens: true,
      },
      {
        value: 'gemini-3.1-flash-lite-image',
        label: 'Nano Banana 2 Lite',
        generatesImages: true,
        maxOutputTokens: 4096,
      },
    ],
  },
  {
    value: 'openai',
    label: 'OpenAI',
    defaultModel: DEFAULT_MODEL_OPENAI,
    supportsAgent: true,
    extractResponseText: extractContentResponseText,
    models: [
      {
        value: 'gpt-6.3-astra',
        label: 'GPT-6.3 Astra',
        agentEffort: 'medium',
      },
      {
        value: DEFAULT_MODEL_OPENAI,
        label: 'GPT-6.2 Sol',
        agentEffort: 'medium',
      },
      {
        value: 'gpt-6.1-terra',
        label: 'GPT-6.1 Terra',
        agentEffort: 'medium',
      },
      { value: 'gpt-6-luna', label: 'GPT-6 Luna', agentEffort: 'medium' },
    ],
  },
  {
    value: 'kimi',
    label: 'Kimi',
    defaultModel: DEFAULT_MODEL_KIMI,
    supportsAgent: true,
    extractResponseText: extractContentResponseText,
    models: [
      {
        value: DEFAULT_MODEL_KIMI,
        label: 'Kimi K3.2 Flash',
        agentEffort: 'high',
      },
      {
        value: 'kimi-k3.1-pro',
        label: 'Kimi K3.1 Pro',
        agentEffort: 'high',
      },
      {
        value: 'kimi-k3.1-pro-highspeed',
        label: 'Kimi K3.1 Pro High-Speed',
        agentEffort: 'high',
      },
    ],
  },
  {
    value: 'custom',
    label: 'Custom',
    defaultModel: '',
    supportsAgent: false,
    extractResponseText: extractCustomResponseText,
    models: [],
  },
];

export const AI_AGENT_PROVIDERS = AI_PROVIDERS.filter(
  (provider) => provider.supportsAgent,
);
export const AI_AGENT_MODELS = AI_AGENT_PROVIDERS.flatMap((provider) =>
  getAIAgentModelsForProvider(provider.value),
);

export type AIAgentProvider = AIProvider;

export function getAIProvider(provider: AIProvider): AIProviderDefinition {
  const definition = AI_PROVIDERS.find(
    (candidate) => candidate.value === provider,
  );
  if (!definition) throw new Error(`Unknown AI provider: ${provider}`);
  return definition;
}

export function getAIModelsForProvider(
  provider: AIProvider,
): AIModelDefinition[] {
  return getAIProvider(provider).models;
}

/**
 * Claude rejects a conversation whose earlier messages were edited, and OpenAI
 * drops the model's earlier reasoning from it, so neither may be pruned.
 */
export function requiresUneditedHistory(provider: AIProvider): boolean {
  return provider === 'claude' || provider === 'openai';
}

export function getDefaultAIModel(provider: AIProvider): string {
  return getAIProvider(provider).defaultModel;
}

export function getAIAgentModelsForProvider(
  provider: AIProvider,
): AIModelDefinition[] {
  const definition = getAIProvider(provider);
  return definition.supportsAgent
    ? definition.models.filter((model) => !model.generatesImages)
    : [];
}

export function getAIModelDefinition(
  provider: AIProvider,
  model: string,
): AIModelDefinition | undefined {
  return getAIModelsForProvider(provider).find(
    (candidate) => candidate.value === model,
  );
}

export function getAIResponseText(provider: AIProvider, data: unknown): string {
  return getAIProvider(provider).extractResponseText(data);
}

export function getAIProviderForModel(model: string): AIProvider {
  const resolvedModel = resolveAIModel(model);
  const provider = AI_PROVIDERS.find((candidate) =>
    candidate.models.some(
      (modelDefinition) => modelDefinition.value === resolvedModel,
    ),
  );
  if (!provider) throw new Error(`Unknown AI model: ${model}`);
  return provider.value;
}

export function normalizeAIModel(provider: AIProvider, model?: string): string {
  if (provider === 'custom')
    return typeof model === 'string' ? model.trim() : '';
  const definition = getAIProvider(provider);
  const resolvedModel = resolveAIModel(model || '');
  return definition.models.some(
    (candidate) => candidate.value === resolvedModel,
  )
    ? resolvedModel
    : definition.defaultModel;
}

export function normalizeAIAgentModel(model?: string): string {
  const resolvedModel = resolveAIModel(model || '');
  return AI_AGENT_MODELS.some((candidate) => candidate.value === resolvedModel)
    ? resolvedModel
    : DEFAULT_MODEL;
}

export function getAIAgentProvider(model: string): AIAgentProvider {
  return getAIProviderForModel(model);
}
