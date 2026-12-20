import type { ProviderId } from '../../shared/types';

export interface ProviderDef {
  id: ProviderId;
  label: string;
  kind: 'anthropic' | 'openai' | 'ollama';
  baseUrl: string;
  needsKey: boolean;
  editableUrl?: boolean;
  keyHelp?: string;
  concurrency: number;
}

export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  anthropic: { id: 'anthropic', label: 'Anthropic (Claude)', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', needsKey: true, keyHelp: 'console.anthropic.com → API Keys', concurrency: 4 },
  openai: { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', needsKey: true, keyHelp: 'platform.openai.com → API keys', concurrency: 4 },
  google: { id: 'google', label: 'Google (Gemini)', kind: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', needsKey: true, keyHelp: 'aistudio.google.com → Get API key', concurrency: 4 },
  mistral: { id: 'mistral', label: 'Mistral', kind: 'openai', baseUrl: 'https://api.mistral.ai/v1', needsKey: true, keyHelp: 'console.mistral.ai → API Keys', concurrency: 3 },
  openrouter: { id: 'openrouter', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true, keyHelp: 'openrouter.ai → Keys', concurrency: 4 },
  groq: { id: 'groq', label: 'Groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', needsKey: true, keyHelp: 'console.groq.com → API Keys', concurrency: 3 },
  ollama: { id: 'ollama', label: 'Ollama (sur cet ordinateur)', kind: 'ollama', baseUrl: (typeof process !== 'undefined' && process.env.GEOPOLME_OLLAMA_URL) || 'http://127.0.0.1:11434', needsKey: false, editableUrl: true, concurrency: 2 },
  compatible: { id: 'compatible', label: 'Autre service compatible OpenAI', kind: 'openai', baseUrl: '', needsKey: false, editableUrl: true, concurrency: 2 },
};

// Prix publics en $ US par million de jetons (entrée / sortie), relevés le 2026-11-03.
// À vérifier : l'utilisateur peut les remplacer dans les réglages.
export const KNOWN_PRICES: Record<string, { in: number; out: number }> = {
  'anthropic:claude-fable-5-2': { in: 8, out: 40 },
  'anthropic:claude-opus-5-5': { in: 4, out: 20 },
  'anthropic:claude-sonnet-5-5': { in: 2, out: 10 },
  'anthropic:claude-haiku-5-5': { in: 0.1, out: 0.5 },
};

export function isLocal(provider: ProviderId, baseUrl?: string): boolean {
  if (provider === 'ollama') return true;
  return !!baseUrl && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(baseUrl + '/');
}
