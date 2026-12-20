// API publique des modules GeopolMe, version 1.
// Un module ajoute un axe de compréhension à la carte : une frise, des cours de bourse, des données d'un organisme…
// Il lit l'état de la recherche, il ne le modifie que par les fonctions du contexte. Voir docs/MODULES.md.

import type { Actor, RunState } from '../../shared/types';
import type { Target } from '../map/map';
import type { EdgeModel, Filters } from '../model';

export const ADDON_API_VERSION = 1;

export interface AddonManifest {
  id: string; // minuscules et tirets : « chronologie »
  name: string;
  description: string;
  author: string;
  version: string;
  apiVersion: number;
  tags: string[];
  // Ce que le module consulte hors de l'ordinateur, affiché avant l'activation. Vide : rien.
  network: { host: string; why: string }[];
}

export type Why = 'run' | 'selection' | 'panel' | 'filters' | 'server' | 'addons';

export interface AddonContext {
  // Lecture seule : la recherche ouverte, les liens visibles (après filtres), les filtres, la sélection.
  readonly run: RunState | null;
  readonly edges: ReadonlyMap<string, EdgeModel>;
  readonly filters: Readonly<Filters>;
  readonly selection: Target | null;
  // Actions permises.
  select(t: Target | null): void;
  setYears(range: [number, number] | null): void;
  frame(actorIds: string[]): void;
  // Pendant un récit (« Raconter »), les liens qui apparaissent sont animés comme en direct.
  playing(on: boolean): void;
  // Ouvre l'onglet de ce module dans le panneau du bas.
  openDock(): void;
  // Met en avant des liens et leurs acteurs sur la carte (le reste s'estompe) ; null : tout redevient normal.
  focus(claimIds: string[] | null): void;
  // Appel au serveur local, réservé aux routes du module : /api/modules/<id>/<chemin>.
  get<T>(path: string, params?: Record<string, string>): Promise<T>;
  // Même chose en POST, pour une action (souvent payante : la dire à l'utilisateur avant).
  post<T>(path: string, body?: unknown): Promise<T>;
  // Autres modules qui veulent réagir (ex. : la bourse affiche une société à la demande).
  emit(event: string, detail?: unknown): void;
  on(event: string, fn: (detail: unknown) => void): void;
}

export interface AddonHooks {
  // Un onglet dans le panneau du bas, sous la carte. render est rappelé à chaque changement utile.
  dock?: { title: string; render(el: HTMLElement, why: Set<Why>): void };
  // Un encart posé sur la carte, en haut, compact : pour ne pas lui voler de place.
  overlay?: { render(el: HTMLElement, why: Set<Why>): void };
  // Une section dans la fiche d'un acteur.
  actorSection?(actor: Actor): HTMLElement | null;
  deactivate?(): void;
}

export interface AddonModule {
  manifest: AddonManifest;
  activate(ctx: AddonContext): AddonHooks;
}
