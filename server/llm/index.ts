import { L, currentLang } from '../i18n';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { loadConfig, scrub, type ProviderConfig } from '../config';
import type { ModelRef, ProviderId } from '../../shared/types';
import { parseLooseJson } from './json';
import { PROVIDERS, type ProviderDef } from './providers';

export type ErrorCode = 'cle' | 'debit' | 'refus' | 'reseau' | 'reponse' | 'config' | 'annule';

export interface TokenUsage {
  input: number;
  output: number;
}

export class LlmError extends Error {
  constructor(message: string, public code: ErrorCode, public usage: TokenUsage = { input: 0, output: 0 }) {
    super(scrub(message));
  }
}

export interface JsonRequest {
  system: string;
  user: string;
  schema: z.ZodObject;
  effort?: 'low' | 'medium' | 'high';
  signal?: AbortSignal;
}

export interface JsonResult {
  data: unknown;
  usage: TokenUsage;
}

interface RawResult {
  text: string;
  usage: TokenUsage;
}

// ---------- Limite d'appels simultanés par fournisseur ----------

class Semaphore {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}
const semaphores = new Map<ProviderId, Semaphore>();
function semFor(def: ProviderDef): Semaphore {
  let s = semaphores.get(def.id);
  if (!s) semaphores.set(def.id, (s = new Semaphore(def.concurrency)));
  return s;
}

// ---------- Anthropic : SDK officiel ----------

// Modèles qui acceptent le repli côté serveur en cas de refus, et le réglage d'effort.
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;
const EFFORT_MODELS = /^claude-(opus-(4-[5-9]|5)|sonnet-(4-6|5)|haiku-5|fable|mythos)/;

function anthropicClient(cfg: ProviderConfig): Anthropic {
  // Sans clé saisie : session locale (ANTHROPIC_API_KEY ou « ant auth login »).
  // Version web : c'est la clé de l'utilisateur, dans son propre navigateur, jamais celle d'un site.
  if (typeof window !== 'undefined') return new Anthropic({ apiKey: cfg.key ?? '', dangerouslyAllowBrowser: true });
  return cfg.key ? new Anthropic({ apiKey: cfg.key }) : new Anthropic();
}

function anthropicError(err: unknown): LlmError {
  if (err instanceof Anthropic.AuthenticationError) return new LlmError(L('Clé Anthropic refusée.', 'Anthropic key refused.'), 'cle');
  if (err instanceof Anthropic.PermissionDeniedError) return new LlmError(L('Cette clé n’a pas accès à ce modèle.', 'This key cannot use this model.'), 'cle');
  if (err instanceof Anthropic.RateLimitError) return new LlmError(L('Limite de débit Anthropic atteinte, réessayez plus tard.', 'Anthropic rate limit reached, try later.'), 'debit');
  if (err instanceof Anthropic.APIUserAbortError) return new LlmError(L('Appel annulé.', 'Call cancelled.'), 'annule');
  if (err instanceof Anthropic.APIConnectionError) return new LlmError(L('Anthropic injoignable.', 'Anthropic unreachable.'), 'reseau');
  if (err instanceof Anthropic.APIError) return new LlmError(`Erreur Anthropic ${err.status ?? ''} : ${err.message}`, 'reponse');
  return new LlmError(err instanceof Error ? err.message : String(err), 'reponse');
}

async function anthropicJson(cfg: ProviderConfig, model: string, req: JsonRequest): Promise<RawResult> {
  const client = anthropicClient(cfg);
  const outputConfig = {
    format: zodOutputFormat(req.schema),
    ...(EFFORT_MODELS.test(model) ? { effort: req.effort ?? 'low' } : {}),
  };
  const base = {
    model,
    max_tokens: 16000,
    system: req.system,
    messages: [{ role: 'user' as const, content: req.user }],
  };
  try {
    if (FALLBACK_MODELS.test(model)) {
      const res = await client.beta.messages.create(
        { ...base, output_config: outputConfig as never, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' },
        { signal: req.signal },
      );
      if (res.stop_reason === 'refusal') throw new LlmError(L('Le modèle a refusé cette tâche.', 'The model refused this task.'), 'refus');
      const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      return { text, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
    }
    const res = await client.messages.create({ ...base, output_config: outputConfig }, { signal: req.signal });
    if (res.stop_reason === 'refusal') throw new LlmError(L('Le modèle a refusé cette tâche.', 'The model refused this task.'), 'refus');
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return { text, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
  } catch (err) {
    if (err instanceof LlmError) throw err;
    throw anthropicError(err);
  }
}

async function anthropicModels(cfg: ProviderConfig): Promise<string[]> {
  try {
    const ids: string[] = [];
    for await (const m of anthropicClient(cfg).models.list()) ids.push(m.id);
    return ids;
  } catch (err) {
    throw anthropicError(err);
  }
}

// ---------- Services compatibles OpenAI et Ollama : HTTP ----------

function schemaHint(schema: z.ZodObject): string {
  return `\n\nRéponds uniquement avec un objet JSON conforme à ce schéma JSON :\n${JSON.stringify(z.toJSONSchema(schema))}`;
}

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, t]) : t;
}

async function httpJson(url: string, init: RequestInit, label: string): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new LlmError(err.name === 'TimeoutError' ? `${label} : ${L('délai dépassé.', 'timed out.')}` : L('Appel annulé.', 'Call cancelled.'), err.name === 'TimeoutError' ? 'reseau' : 'annule');
    }
    throw new LlmError(`${label} injoignable.`, 'reseau');
  }
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Corps non JSON : gardé en texte pour le message d'erreur.
  }
  if (res.status === 401 || res.status === 403) throw new LlmError(`${label} : ${L('clé refusée.', 'key refused.')}`, 'cle');
  if (res.status === 429) throw new LlmError(`${label} : ${L('limite de débit atteinte.', 'rate limit reached.')}`, 'debit');
  return { status: res.status, body };
}

function errText(body: unknown): string {
  if (typeof body === 'string') return body.slice(0, 200);
  const b = body as { error?: { message?: string } | string };
  return (typeof b?.error === 'string' ? b.error : b?.error?.message) ?? JSON.stringify(body).slice(0, 200);
}

async function openaiJson(def: ProviderDef, cfg: ProviderConfig, model: string, req: JsonRequest): Promise<RawResult> {
  const base = (cfg.baseUrl || def.baseUrl).replace(/\/+$/, '');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cfg.key) headers.authorization = `Bearer ${cfg.key}`;
  if (def.id === 'openrouter') headers['x-title'] = 'GeopolMe';
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: req.system + schemaHint(req.schema) },
      { role: 'user', content: req.user },
    ],
    response_format: { type: 'json_object' },
  };
  const send = () => httpJson(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: withTimeout(req.signal, 240_000) }, def.label);
  let res = await send();
  if (res.status === 400) {
    // Certains modèles refusent response_format : on réessaie sans.
    delete body.response_format;
    res = await send();
  }
  if (res.status >= 400) throw new LlmError(`${def.label} : ${errText(res.body)}`, 'reponse');
  const j = res.body as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  return { text: j.choices?.[0]?.message?.content ?? '', usage: { input: j.usage?.prompt_tokens ?? 0, output: j.usage?.completion_tokens ?? 0 } };
}

async function openaiModels(def: ProviderDef, cfg: ProviderConfig): Promise<string[]> {
  const base = (cfg.baseUrl || def.baseUrl).replace(/\/+$/, '');
  if (!base) throw new LlmError(L('Adresse du service manquante.', 'Service URL missing.'), 'config');
  const headers: Record<string, string> = {};
  if (cfg.key) headers.authorization = `Bearer ${cfg.key}`;
  const res = await httpJson(`${base}/models`, { headers, signal: AbortSignal.timeout(20_000) }, def.label);
  if (res.status >= 400) throw new LlmError(`${def.label} : ${errText(res.body)}`, 'reponse');
  const data = (res.body as { data?: { id?: string }[] }).data ?? [];
  return data.map((m) => String(m.id ?? '').replace(/^models\//, '')).filter(Boolean).sort();
}

// Modèles que la carte graphique ne peut pas charger : ils tournent sur le processeur.
const cpuOnly = new Set<string>();

async function ollamaJson(def: ProviderDef, cfg: ProviderConfig, model: string, req: JsonRequest): Promise<RawResult> {
  const base = (cfg.baseUrl || def.baseUrl).replace(/\/+$/, '');
  const options: Record<string, number> = { num_ctx: 8192, temperature: 0.1 };
  if (cpuOnly.has(model)) options.num_gpu = 0;
  const body = {
    model,
    stream: false,
    format: z.toJSONSchema(req.schema),
    keep_alive: '20m',
    // La fenêtre par défaut d'Ollama est courte : sans num_ctx, le document serait tronqué sans avertissement.
    options,
    messages: [
      { role: 'system', content: req.system + schemaHint(req.schema) },
      { role: 'user', content: req.user },
    ],
  };
  const post = () => httpJson(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: withTimeout(req.signal, 900_000) }, 'Ollama');
  let res = await post();
  if (res.status >= 500 && /runner process has terminated/i.test(errText(res.body)) && !cpuOnly.has(model)) {
    // Carte graphique trop petite pour ce modèle : on réessaie sur le processeur.
    cpuOnly.add(model);
    options.num_gpu = 0;
    res = await post();
  }
  if (res.status >= 400) throw new LlmError(`Ollama : ${errText(res.body)}`, 'reponse');
  const j = res.body as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number };
  return { text: j.message?.content ?? '', usage: { input: j.prompt_eval_count ?? 0, output: j.eval_count ?? 0 } };
}

async function ollamaModels(def: ProviderDef, cfg: ProviderConfig): Promise<string[]> {
  const base = (cfg.baseUrl || def.baseUrl).replace(/\/+$/, '');
  const res = await httpJson(`${base}/api/tags`, { signal: AbortSignal.timeout(5_000) }, 'Ollama');
  if (res.status >= 400) throw new LlmError(`Ollama : ${errText(res.body)}`, 'reponse');
  return ((res.body as { models?: { name: string }[] }).models ?? []).map((m) => m.name).sort();
}

// ---------- Entrée commune ----------

export function providerReady(id: ProviderId): boolean {
  const def = PROVIDERS[id];
  const cfg = loadConfig().providers[id] ?? {};
  if (id === 'anthropic') return !!cfg.key || !!cfg.localAuth;
  if (def.needsKey) return !!cfg.key;
  if (id === 'compatible') return !!cfg.baseUrl;
  return true;
}

function rawCall(ref: ModelRef, req: JsonRequest): Promise<RawResult> {
  const def = PROVIDERS[ref.provider];
  const cfg = loadConfig().providers[ref.provider] ?? {};
  if (def.kind === 'anthropic') return anthropicJson(cfg, ref.model, req);
  if (def.kind === 'ollama') return ollamaJson(def, cfg, ref.model, req);
  return openaiJson(def, cfg, ref.model, req);
}

// Les consignes sont écrites en français et disent « en français » là où le modèle écrit pour l'utilisateur.
// En anglais, on remplace ces mentions : les sorties suivent la langue de l'interface, les sources gardent la leur.
export function localize(text: string, lang: 'fr' | 'en' = currentLang()): string {
  return lang === 'en' ? text.replace(/en français/g, 'en anglais (English)') : text;
}

export async function callJson(ref: ModelRef, req0: JsonRequest): Promise<JsonResult> {
  const req = { ...req0, system: localize(req0.system), user: localize(req0.user) };
  if (!providerReady(ref.provider)) throw new LlmError(`${PROVIDERS[ref.provider].label} : ${L('non configuré.', 'not configured.')}`, 'config');
  return semFor(PROVIDERS[ref.provider]).run(async () => {
    const usage: TokenUsage = { input: 0, output: 0 };
    const add = (u: TokenUsage) => {
      usage.input += u.input;
      usage.output += u.output;
    };
    let raw: RawResult;
    try {
      raw = await rawCall(ref, req);
    } catch (err) {
      throw err instanceof LlmError ? err : new LlmError(String(err), 'reponse');
    }
    add(raw.usage);
    try {
      return { data: parseLooseJson(raw.text), usage };
    } catch {
      // Une seconde chance, en rappelant la consigne.
      try {
        raw = await rawCall(ref, { ...req, user: `${req.user}\n\nTa réponse précédente n’était pas un JSON valide. Réponds uniquement avec le JSON demandé.` });
      } catch (err) {
        throw new LlmError(err instanceof Error ? err.message : String(err), err instanceof LlmError ? err.code : 'reponse', usage);
      }
      add(raw.usage);
      try {
        return { data: parseLooseJson(raw.text), usage };
      } catch {
        throw new LlmError(L('Le modèle n’a pas rendu de JSON lisible.', 'The model returned unreadable JSON.'), 'reponse', usage);
      }
    }
  });
}

export async function listModels(id: ProviderId): Promise<string[]> {
  const def = PROVIDERS[id];
  const cfg = loadConfig().providers[id] ?? {};
  if (def.kind === 'anthropic') return anthropicModels(cfg);
  if (def.kind === 'ollama') return ollamaModels(def, cfg);
  return openaiModels(def, cfg);
}
