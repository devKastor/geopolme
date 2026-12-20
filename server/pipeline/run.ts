import { L, currentLang } from '../i18n';
import crypto from 'node:crypto';
import countries from 'i18n-iso-countries';
import { RELATIONS, SENSITIVE_RELATIONS, type Category } from '../../shared/catalog';
import { applyEvent, emptyRun } from '../../shared/reduce';
import type { Actor, ActorInfo, AgentInfo, Claim, ModelRef, ModelUsage, Plan, PlanAngle, RunEvent, RunState, RunStatus, Source, TimedEvent } from '../../shared/types';
import { loadConfig, refLabel, scrub, type Config } from '../config';
import { callJson, LlmError, type TokenUsage } from '../llm';
import { safeGet } from '../sources/fetcher';
import { gdeltArticles, gdeltDay, gdeltPaused } from '../sources/gdelt';
import { htmlToDoc } from '../sources/html';
import { hostOf, isOwnDomain, sourceKind, unwrapArchive } from '../sources/levels';
import { searchMarkets } from '../sources/polymarket';
import { lookupActor } from '../sources/wikidata';
import { wikiArticle, wikiSearch } from '../sources/wikipedia';
import { addUsage, record } from '../ledger';
import { saveRun } from '../store';
import { ActorRegistry } from './entities';
import { priceOf, type ResolvedTeam } from './estimate';
import { selectPassages } from './passages';
import { CONTRADICT_SYSTEM, contradictUser, EXTRACT_SYSTEM, extractUser, VERIFY_SYSTEM, verifyUser } from './prompts';
import { coerceLink, ContradictionOut, ExtractionOut, listOf, VerdictOut, type RawActor, type RawLink } from './schemas';
import { alnum, contextAround, findQuote, mentions, normForMatch } from './verify';

const DOCS_PER_AGENT = 6;
const NEGATIONS = ['denied', 'deny', 'ended', 'halted', 'suspended', 'banned', 'cancelled', 'terminated', 'no longer', 'refused', 'stopped', 'démenti', 'suspendu', 'interdit', 'annulé', 'refus', 'terminé'];
const SKIP_HOSTS = ['sec.gov', 'doi.org', 'books.google', 'worldcat.org', 'jstor.org', 'youtube.com', 'twitter.com', 'x.com', 'facebook.com', 'linkedin.com', 'instagram.com', 'archive.org', 'google.com'];

interface Doc {
  source: Source;
  text: string;
  alnum: string;
  norm: string;
}

interface PendingPage {
  url: string;
  via: 'lien' | 'gdelt';
  title?: string;
  date?: string | null;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

function normalizeDate(raw: string | null): string | null {
  if (!raw) return null;
  const m = /\b(1[89]\d{2}|20\d{2})(?:-(\d{2}))?/.exec(raw);
  return m ? (m[2] ? `${m[1]}-${m[2]}` : m[1]) : null;
}

const jobs = new Map<string, RunJob>();

export function getJob(id: string): RunJob | undefined {
  return jobs.get(id);
}

export function activeJob(): RunJob | undefined {
  return [...jobs.values()].find((j) => j.state.status === 'en_cours');
}

export class RunJob {
  readonly state: RunState;
  readonly events: TimedEvent[] = [];
  readonly abort = new AbortController();
  private listeners = new Set<(e: TimedEvent) => void>();
  private t0 = Date.now();
  private cfg: Config = loadConfig();
  private registry = new ActorRegistry();
  private docs = new Map<string, Doc>();
  private claims = new Map<string, Claim>();
  private agents = new Map<string, AgentInfo>();
  private seenUrls = new Set<string>();
  private seenWiki = new Set<string>();
  private claimKeys = new Set<string>();
  private seq = 0;
  private usage: TokenUsage = { input: 0, output: 0 };
  private cost: number | null = 0;
  private byModel: Record<string, ModelUsage> = {};
  private keywords: string[];
  private verifyQueue: Claim[] = [];
  private verifying: Promise<void> | null = null;

  constructor(
    question: string,
    categories: Category[],
    private plan: Plan,
    private team: ResolvedTeam,
  ) {
    const id = `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(4).toString('hex')}`;
    this.state = emptyRun({ id, question, categories, createdAt: new Date().toISOString(), status: 'en_cours', plan, lang: currentLang() });
    this.keywords = [...plan.keywords, ...(plan.focus ? [plan.focus.name] : [])];
    jobs.set(id, this);
  }

  get id(): string {
    return this.state.id;
  }

  on(fn: (e: TimedEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: RunEvent): void {
    const te: TimedEvent = { t: Date.now() - this.t0, e };
    applyEvent(this.state, e, te.t);
    this.events.push(te);
    for (const l of this.listeners) l(te);
  }

  private readonly notes = new Set<string>();

  private log(message: string, warn = false): void {
    this.emit({ type: 'log', message: scrub(message), warn });
  }

  private setAgent(id: string, patch: Partial<AgentInfo>): void {
    const a = this.agents.get(id);
    if (!a) return;
    Object.assign(a, patch);
    this.emit({ type: 'agent', agent: { ...a } });
  }

  private emitClaim(c: Claim): void {
    this.emit({ type: 'claim', claim: structuredClone(c) });
  }

  private emitActor(a: Actor): void {
    this.emit({ type: 'actor', actor: structuredClone(a) });
  }

  private spend(u: TokenUsage, ref: ModelRef): void {
    if (u.input === 0 && u.output === 0) return;
    this.usage.input += u.input;
    this.usage.output += u.output;
    const price = priceOf(this.cfg, ref);
    const cost = price ? (u.input * price.in + u.output * price.out) / 1e6 : null;
    if (cost === null) this.cost = null;
    else if (this.cost !== null) this.cost += cost;
    const label = refLabel(ref);
    this.byModel[label] = addUsage(this.byModel[label], u.input, u.output, cost);
    record(label, u.input, u.output, cost);
    this.emit({ type: 'usage', usage: { ...this.usage, costUsd: this.cost === null ? null : Math.round(this.cost * 1000) / 1000, byModel: structuredClone(this.byModel) } });
    if (this.usage.input + this.usage.output > this.cfg.budgetTokens && !this.abort.signal.aborted) {
      this.log(L(`Plafond de ${this.cfg.budgetTokens} jetons atteint : la recherche s’arrête.`, `Token cap of ${this.cfg.budgetTokens} reached: the search stops.`), true);
      this.abort.abort();
    }
  }

  stop(): void {
    if (this.abort.signal.aborted) return;
    this.log(L('Recherche arrêtée à votre demande.', 'Search stopped at your request.'));
    this.abort.abort();
  }

  private maxChars(ref: ModelRef): number {
    return ref.provider === 'ollama' ? 4500 : 7000;
  }

  private names(actorId: string): string[] {
    const a = this.registry.get(actorId);
    if (!a) return [];
    const extra = a.type === 'etat' ? [countries.getName(a.country, 'en') ?? '', countries.getName(a.country, 'fr') ?? ''] : [];
    return [a.name, ...a.aliases, ...extra].filter(Boolean);
  }

  private nameOf(actorId: string): string {
    return this.registry.get(actorId)?.name ?? actorId;
  }

  private blocked(host: string): boolean {
    return this.cfg.blockedDomains.some((d) => host === d || host.endsWith(`.${d}`));
  }

  // ---------- Déroulement ----------

  async start(): Promise<void> {
    const { plan, team } = this;
    let status: RunStatus = 'fini';
    let message: string | undefined;
    try {
      this.emit({ type: 'run', run: { id: this.id, question: this.state.question, categories: this.state.categories, createdAt: this.state.createdAt, status: 'en_cours', plan, lang: this.state.lang } });
      const roster: AgentInfo[] = [
        { id: 'chef', role: 'chef', title: L('Chef d’équipe', 'Lead'), model: plan.model, state: 'fini', activity: L(`A préparé ${team.chercheurs.length} angle(s)`, `Prepared ${team.chercheurs.length} angle(s)`), docs: 0, proposed: 0, confirmed: 0, rejected: 0 },
        ...team.chercheurs.map((ref, i): AgentInfo => ({ id: `c${i + 1}`, role: 'chercheur', title: plan.angles[i]?.title ?? `${L('Chercheur', 'Researcher')} ${i + 1}`, model: refLabel(ref), state: 'attente', activity: 'En attente', docs: 0, proposed: 0, confirmed: 0, rejected: 0 })),
        { id: 'v', role: 'verificateur', title: L('Vérificateur', 'Verifier'), model: refLabel(team.verificateur), state: 'attente', activity: L('Attend les premiers liens', 'Waiting for links'), docs: 0, proposed: 0, confirmed: 0, rejected: 0 },
      ];
      if (team.contradicteur) {
        roster.push({ id: 'x', role: 'contradicteur', title: L('Contradicteur', 'Contrarian'), model: refLabel(team.contradicteur), state: 'attente', activity: L('Attend la fin des recherches', 'Waiting for research to end'), docs: 0, proposed: 0, confirmed: 0, rejected: 0 });
      }
      for (const a of roster) {
        this.agents.set(a.id, a);
        this.emit({ type: 'agent', agent: { ...a } });
      }
      if (plan.focus) {
        const r = await this.resolveActor({ ...plan.focus, mention: plan.focus.name });
        if (!('error' in r)) {
          this.registry.markFocus(r.actor.id);
          this.emitActor(r.actor);
        }
      }
      const markets = plan.marketQueries.length
        ? searchMarkets(plan.marketQueries, this.keywords, this.abort.signal).then((m) => {
            if (m.length) this.emit({ type: 'markets', markets: m });
          })
        : Promise.resolve();

      await Promise.allSettled(team.chercheurs.map((ref, i) => this.research(`c${i + 1}`, ref, plan.angles[i] ?? plan.angles[0])));
      await this.drainVerify();
      this.setAgent('v', { state: 'fini', activity: L('Vérification terminée', 'Verification done') });
      if (team.contradicteur && !this.abort.signal.aborted) await this.contradict(team.contradicteur);
      await markets;
      if (this.abort.signal.aborted) status = 'arrete';
      const confirmed = this.state.claims.filter((c) => c.status === 'confirmee').length;
      message = L(`${confirmed} lien(s) confirmé(s) sur ${this.state.claims.length} proposé(s), ${this.state.sources.length} source(s) lue(s).`, `${confirmed} link(s) confirmed of ${this.state.claims.length} proposed, ${this.state.sources.length} source(s) read.`);
    } catch (err) {
      status = 'erreur';
      message = scrub(err instanceof Error ? err.message : String(err));
    } finally {
      for (const a of this.agents.values()) if (a.state === 'actif' || a.state === 'attente') this.setAgent(a.id, { state: 'fini' });
      this.emit({ type: 'done', status, message });
      try {
        saveRun({ state: this.state, events: this.events });
      } catch (err) {
        console.error('Recherche non enregistrée :', err);
      }
      this.listeners.clear();
    }
  }

  // ---------- Chercheurs ----------

  private async research(agentId: string, ref: ModelRef, angle: PlanAngle): Promise<void> {
    const agent = this.agents.get(agentId)!;
    this.setAgent(agentId, { state: 'actif', activity: L('Cherche des sources…', 'Looking for sources…') });
    let docs: Doc[] = [];
    try {
      docs = await this.gather(agentId, angle);
    } catch (err) {
      this.log(`${agent.title} : ${err instanceof Error ? err.message : String(err)}`, true);
    }
    if (!docs.length) {
      this.setAgent(agentId, { state: 'fini', activity: L('Aucune source lisible trouvée', 'No readable source found') });
      return;
    }
    for (const [i, doc] of docs.entries()) {
      if (this.abort.signal.aborted) break;
      this.setAgent(agentId, { activity: `${L('Lit', 'Reading')} ${doc.source.domain} (${i + 1}/${docs.length})` });
      const passages = selectPassages(doc.text, this.keywords, this.maxChars(ref));
      let data: unknown;
      try {
        const res = await callJson(ref, {
          system: EXTRACT_SYSTEM,
          user: extractUser(this.state.question, `${angle.title} — ${angle.goal}`, doc.source, passages),
          schema: ExtractionOut,
          effort: 'low',
          signal: this.abort.signal,
        });
        this.spend(res.usage, ref);
        data = res.data;
      } catch (err) {
        if (err instanceof LlmError) {
          this.spend(err.usage, ref);
          if (err.code === 'annule') break;
          if (err.code === 'cle' || err.code === 'config') {
            this.setAgent(agentId, { state: 'erreur', activity: err.message });
            return;
          }
        }
        this.log(`${agent.title} : ${err instanceof Error ? err.message : String(err)}`, true);
        continue;
      }
      for (const raw of listOf(data, 'links').slice(0, 10)) {
        const link = coerceLink(raw);
        if (link) await this.consider(agentId, ref, doc, link);
      }
    }
    this.setAgent(agentId, { state: 'fini', activity: L(`Terminé : ${docs.length} source(s) lue(s)`, `Done: ${docs.length} source(s) read`) });
  }

  private async gather(agentId: string, angle: PlanAngle): Promise<Doc[]> {
    const docs: Doc[] = [];
    const pending: PendingPage[] = [];
    const readWiki = async (lang: string, candidates: string[]): Promise<boolean> => {
      const title = candidates.find((t) => !this.seenWiki.has(`${lang}:${t}`));
      if (!title) return false;
      this.seenWiki.add(`${lang}:${title}`);
      const art = await wikiArticle(lang, title);
      if (!art || art.text.length < 300) return false;
      docs.push(this.addSource({ url: art.url, domain: `${lang}.wikipedia.org`, title: art.title, kind: 'reference', via: 'wikipedia', lang, date: null }, art.text));
      for (const url of this.pickReferences(art.links).slice(0, 2)) pending.push({ url, via: 'lien' });
      return true;
    };
    let wikiRead = 0;
    for (const w of angle.wikipedia.slice(0, 2)) {
      if (this.abort.signal.aborted) break;
      try {
        if (await readWiki(w.lang, await wikiSearch(w.lang, w.title, 1))) wikiRead++;
      } catch (err) {
        this.log(`Wikipédia (${w.lang}) : ${err instanceof Error ? err.message : String(err)}`, true);
      }
    }
    // Articles déjà lus par un autre agent : on cherche d'autres articles avec les requêtes de l'angle.
    for (const q of angle.queries.slice(0, 2)) {
      if (wikiRead >= 1 || this.abort.signal.aborted) break;
      try {
        if (await readWiki('en', await wikiSearch('en', q, 4))) wikiRead++;
      } catch {
        // Recherche de secours : sans gravité si elle échoue.
      }
    }
    for (const q of angle.queries.slice(0, 2)) {
      if (this.abort.signal.aborted) break;
      this.setAgent(agentId, { activity: L(`Cherche l’actualité : « ${q} »`, `Searching news: “${q}”`) });
      const r = await gdeltArticles(q, 12, this.abort.signal);
      // Une même alerte (pause, refus) ne s'affiche qu'une fois par recherche.
      if (r.note && !this.notes.has(r.note)) {
        this.notes.add(r.note);
        this.log(r.note, true);
      }
      if (gdeltPaused()) break;
      let taken = 0;
      const hosts = new Set<string>();
      for (const a of r.articles) {
        if (taken >= 2) break;
        const host = hostOf(a.url);
        if (!host || hosts.has(host) || this.blocked(host) || this.seenUrls.has(a.url)) continue;
        hosts.add(host);
        pending.push({ url: a.url, via: 'gdelt', title: a.title, date: gdeltDay(a.seendate) });
        taken++;
      }
    }
    if (pending.length) this.setAgent(agentId, { activity: L(`Ouvre ${pending.length} page(s)…`, `Opening ${pending.length} page(s)…`) });
    const pages = await mapLimit(pending, 3, (p) => this.fetchPage(p));
    docs.push(...pages.filter((d): d is Doc => !!d));
    const rank = { officiel: 0, reference: 1, presse: 2 } as const;
    docs.sort((x, y) => rank[x.source.kind] - rank[y.source.kind]);
    const chosen = docs.slice(0, DOCS_PER_AGENT);
    this.setAgent(agentId, { docs: chosen.length });
    return chosen;
  }

  private pickReferences(links: string[]): string[] {
    const kws = this.keywords.map((k) => normForMatch(k).replace(/\s+/g, '')).filter((k) => k.length >= 3);
    return links
      .map((url) => {
        const { original } = unwrapArchive(url);
        const host = hostOf(original);
        if (!host || this.blocked(host) || SKIP_HOSTS.some((s) => host === s || host.endsWith(`.${s}`)) || /\.pdf($|\?)/i.test(original)) return null;
        const path = normForMatch(decodeURIComponent(original)).replace(/[^\p{L}\p{N}]/gu, '');
        const hits = kws.filter((k) => path.includes(k)).length;
        const score = (sourceKind(host) === 'officiel' ? 3 : 0) + Math.min(hits, 3);
        return score >= 2 ? { url, score } : null;
      })
      .filter((x): x is { url: string; score: number } => !!x)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.url);
  }

  private async fetchPage(p: PendingPage): Promise<Doc | null> {
    if (this.seenUrls.has(p.url) || this.abort.signal.aborted) return null;
    this.seenUrls.add(p.url);
    const { original, archived } = unwrapArchive(p.url);
    const host = hostOf(original);
    if (!host || this.blocked(host)) return null;
    try {
      const page = await safeGet(p.url, { timeoutMs: 15_000 });
      if (page.status >= 400) return null;
      if (!/html|text\/plain|xml/i.test(page.contentType)) return null;
      const doc = /html|xml/i.test(page.contentType) ? htmlToDoc(page.body) : { title: p.title ?? host, text: page.body, lang: null, date: null };
      if (doc.text.length < 400) return null;
      return this.addSource({ url: page.url, domain: host, title: doc.title || p.title || host, kind: sourceKind(host), via: p.via, archived, lang: doc.lang, date: doc.date ?? p.date ?? null }, doc.text);
    } catch {
      return null;
    }
  }

  private addSource(src: Omit<Source, 'id'>, text: string): Doc {
    const source: Source = { id: `s${++this.seq}`, ...src };
    const doc: Doc = { source, text, alnum: alnum(text), norm: normForMatch(text) };
    this.docs.set(source.id, doc);
    this.emit({ type: 'source', source });
    return doc;
  }

  // Un acteur nouveau passe d'abord par Wikidata : sa fiche, son vrai pays, ses autres noms.
  private async resolveActor(raw: RawActor): Promise<ReturnType<ActorRegistry['resolve']>> {
    if (raw.type === 'etat' || this.registry.find(raw)) return this.registry.resolve(raw);
    let info: ActorInfo | null | undefined;
    try {
      info = await lookupActor(raw, this.keywords, this.abort.signal);
    } catch (err) {
      const note = `${L('Fiches Wikidata indisponibles', 'Wikidata unavailable')} : ${err instanceof Error ? err.message : String(err)}`;
      if (!this.notes.has('wikidata')) {
        this.notes.add('wikidata');
        this.log(note, true);
      }
    }
    return this.registry.resolve(raw, info);
  }

  private async consider(agentId: string, ref: ModelRef, doc: Doc, link: RawLink): Promise<void> {
    const agent = this.agents.get(agentId)!;
    const ra = await this.resolveActor(link.a);
    const rb = await this.resolveActor(link.b);
    if ('error' in ra || 'error' in rb) {
      this.setAgent(agentId, { rejected: agent.rejected + 1 });
      return;
    }
    const A = ra.actor;
    const B = rb.actor;
    if (A.id === B.id) return;
    const key = `${A.id}|${link.relation}|${B.id}|${doc.source.id}`;
    if (this.claimKeys.has(key)) return;
    this.claimKeys.add(key);

    let rejectReason: string | undefined;
    if (!findQuote(doc.alnum, link.quote)) rejectReason = L('Extrait introuvable mot pour mot dans la source', 'Quote not found word for word in the source');
    else if (!mentions(doc.norm, [link.a.mention, link.a.name, ...this.names(A.id)]) || !mentions(doc.norm, [link.b.mention, link.b.name, ...this.names(B.id)])) {
      rejectReason = L('Un des acteurs n’est pas nommé dans la source', 'One actor is not named in the source');
    }
    if (ra.changed) this.emitActor(A);
    if (rb.changed) this.emitActor(B);
    const claim: Claim = {
      id: `l${++this.seq}`,
      a: A.id,
      b: B.id,
      relation: link.relation,
      label: link.label || RELATIONS[link.relation].label,
      quote: link.quote,
      ...(link.quoteTr ? { quoteTr: link.quoteTr } : {}),
      summary: link.summary,
      eventDate: normalizeDate(link.date),
      sourceId: doc.source.id,
      agentId,
      model: refLabel(ref),
      status: rejectReason ? 'rejetee' : 'proposee',
      level: doc.source.kind,
      rejectReason,
      contradictions: [],
    };
    this.claims.set(claim.id, claim);
    this.emitClaim(claim);
    if (rejectReason) this.setAgent(agentId, { rejected: agent.rejected + 1 });
    else {
      this.setAgent(agentId, { proposed: agent.proposed + 1 });
      this.verifyQueue.push(claim);
      this.kickVerify();
    }
  }

  // ---------- Vérificateur ----------

  private kickVerify(): void {
    if (this.verifying || !this.verifyQueue.length) return;
    this.verifying = (async () => {
      while (this.verifyQueue.length && !this.abort.signal.aborted) {
        await this.verifyBatch(this.verifyQueue.splice(0, 6));
      }
    })().finally(() => {
      this.verifying = null;
      if (!this.abort.signal.aborted) this.kickVerify();
    });
  }

  private async drainVerify(): Promise<void> {
    while (this.verifying) await this.verifying;
  }

  private async verifyBatch(batch: Claim[]): Promise<void> {
    const ref = this.team.verificateur;
    const label = refLabel(ref);
    const v = this.agents.get('v')!;
    this.setAgent('v', { state: 'actif', activity: L(`Vérifie ${batch.length} lien(s)`, `Checking ${batch.length} link(s)`) });
    const items = batch.map((c, i) => ({
      id: String(i + 1),
      a: this.nameOf(c.a),
      relation: `${RELATIONS[c.relation].label}${c.label && c.label !== RELATIONS[c.relation].label ? ` (${c.label})` : ''}`,
      b: this.nameOf(c.b),
      quote: c.quote,
      context: contextAround(this.docs.get(c.sourceId)?.text ?? '', c.quote),
    }));
    let verdicts = new Map<string, { verdict: string; reason: string }>();
    try {
      const res = await callJson(ref, { system: VERIFY_SYSTEM, user: verifyUser(items), schema: VerdictOut, effort: 'low', signal: this.abort.signal });
      this.spend(res.usage, ref);
      verdicts = new Map(
        listOf(res.data, 'verdicts').map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return [String(o.id ?? '').replace(/\D/g, ''), { verdict: String(o.verdict ?? ''), reason: String(o.reason ?? '').slice(0, 300) }];
        }),
      );
    } catch (err) {
      if (err instanceof LlmError) this.spend(err.usage, ref);
      this.log(`${L('Vérificateur', 'Verifier')} : ${err instanceof Error ? err.message : String(err)}`, true);
      return;
    }
    let confirmed = 0;
    let rejected = 0;
    batch.forEach((c, i) => {
      const got = verdicts.get(String(i + 1));
      if (!got) return;
      const verdict = /explicit/i.test(got.verdict) ? 'explicite' : /mention/i.test(got.verdict) ? 'mention' : 'non';
      c.verification = { model: label, verdict, reason: got.reason, sameModel: label === c.model };
      const researcher = this.agents.get(c.agentId);
      if (verdict === 'non') {
        c.status = 'rejetee';
        c.rejectReason = `${L('Vérificateur', 'Verifier')} : ${got.reason || L('le texte ne soutient pas ce lien', 'the text does not support this link')}`;
        rejected++;
        if (researcher) this.setAgent(researcher.id, { rejected: researcher.rejected + 1 });
      } else if (verdict === 'mention') {
        c.status = 'mention';
        c.level = 'mention';
      } else {
        const src = this.docs.get(c.sourceId)?.source;
        c.status = 'confirmee';
        if (src?.kind === 'officiel') {
          c.level = 'officiel';
          c.officialBy = 'organisme';
        } else if (src && isOwnDomain(src.domain, [...this.names(c.a), ...this.names(c.b)])) {
          c.level = 'officiel';
          c.officialBy = 'acteur';
        } else c.level = src?.kind ?? 'presse';
        confirmed++;
        if (researcher) this.setAgent(researcher.id, { confirmed: researcher.confirmed + 1 });
      }
      // Règle de prudence : une personne liée à une affaire n'apparaît qu'avec une source officielle.
      const person = this.registry.get(c.a)?.type === 'personne' || this.registry.get(c.b)?.type === 'personne';
      const sensitive = SENSITIVE_RELATIONS.includes(c.relation) || this.state.categories.includes('justice');
      if (person && sensitive && c.status !== 'rejetee' && c.level !== 'officiel') {
        c.status = 'rejetee';
        c.rejectReason = L('Règle de prudence : un lien entre une personne et une affaire demande une source officielle', 'Caution rule: linking a person to a case needs an official source');
      }
      this.emitClaim(c);
    });
    this.setAgent('v', { confirmed: v.confirmed + confirmed, rejected: v.rejected + rejected, activity: L('Attend d’autres liens', 'Waiting for more links') });
  }

  // ---------- Contradicteur ----------

  private async contradict(ref: ModelRef): Promise<void> {
    const confirmed = [...this.claims.values()].filter((c) => c.status === 'confirmee');
    if (!confirmed.length) {
      this.setAgent('x', { state: 'fini', activity: L('Aucun lien confirmé à mettre à l’épreuve', 'No confirmed link to test') });
      return;
    }
    this.setAgent('x', { state: 'actif', activity: L('Cherche ce qui contredit les liens', 'Looking for contradictions') });
    const work: { doc: Doc; related: Claim[] }[] = [];
    for (const doc of this.docs.values()) {
      const related = confirmed.filter((c) => c.sourceId !== doc.source.id && mentions(doc.norm, this.names(c.a)) && mentions(doc.norm, this.names(c.b)));
      if (related.length) work.push({ doc, related: related.slice(0, 8) });
    }
    work.sort((x, y) => y.related.length - x.related.length);
    let found = 0;
    for (const w of work.slice(0, 5)) {
      if (this.abort.signal.aborted) break;
      this.setAgent('x', { activity: `${L('Relit', 'Rereading')} ${w.doc.source.domain}` });
      const kws = [...new Set(w.related.flatMap((c) => [...this.names(c.a), ...this.names(c.b)])), ...NEGATIONS];
      const passages = selectPassages(w.doc.text, kws, this.maxChars(ref));
      const links = w.related.map((c, i) => ({ id: String(i + 1), text: `${this.nameOf(c.a)} ${RELATIONS[c.relation].label} ${this.nameOf(c.b)} — « ${c.quote.slice(0, 220)} »` }));
      try {
        const res = await callJson(ref, { system: CONTRADICT_SYSTEM, user: contradictUser(links, w.doc.source, passages), schema: ContradictionOut, effort: 'low', signal: this.abort.signal });
        this.spend(res.usage, ref);
        for (const raw of listOf(res.data, 'items')) {
          const o = (raw ?? {}) as Record<string, unknown>;
          const c = w.related[Number(String(o.id ?? '').replace(/\D/g, '')) - 1];
          const quote = String(o.quote ?? '');
          if (!c || !findQuote(w.doc.alnum, quote)) continue;
          const claim = this.claims.get(c.id)!;
          if (claim.contradictions.some((x) => alnum(x.quote) === alnum(quote))) continue;
          claim.contradictions.push({ quote: quote.slice(0, 900), sourceId: w.doc.source.id, explanation: String(o.explanation ?? '').slice(0, 300), model: refLabel(ref) });
          this.emitClaim(claim);
          found++;
        }
      } catch (err) {
        if (err instanceof LlmError) this.spend(err.usage, ref);
        this.log(`${L('Contradicteur', 'Contrarian')} : ${err instanceof Error ? err.message : String(err)}`, true);
      }
    }
    this.setAgent('x', { state: 'fini', activity: found ? L(`${found} nuance(s) trouvée(s)`, `${found} caveat(s) found`) : L('Rien trouvé qui contredise les liens', 'Nothing contradicts the links'), confirmed: found });
  }
}
