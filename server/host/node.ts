// Hôte Node : ce que le moteur demande à la machine (documents, réseau, hasard, langue).
// La version web (host/web.ts) offre la même chose dans le navigateur ; vite.config.ts la substitue.
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunFile } from '../../shared/types';

export { safeGet } from '../sources/fetcher';

// Les clés et les recherches vivent hors du dépôt, lisibles par l'utilisateur seul.
export const HOME = process.env.GEOPOLME_HOME ?? path.join(os.homedir(), '.config', 'geopolme');
const DEMO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'demo', 'demo.json');

// Un nom de document est un chemin relatif sous HOME, sans retour en arrière.
function fileOf(name: string): string {
  if (!/^[a-z0-9][a-z0-9._/-]*$/.test(name) || name.includes('..')) throw new Error(`Nom de document invalide : ${name}`);
  return path.join(HOME, name);
}

function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

// Documents JSON. Relus sur le disque à chaque fois : deux serveurs ouverts ne s'effacent pas l'un l'autre.
export const docs = {
  read(name: string): unknown {
    try {
      return JSON.parse(fs.readFileSync(fileOf(name), 'utf8'));
    } catch {
      return null;
    }
  },
  write(name: string, data: unknown): void {
    writeAtomic(fileOf(name), JSON.stringify(data));
  },
  // Noms des documents d'un dossier, sans « .json ».
  list(dir: string): string[] {
    try {
      return fs.readdirSync(fileOf(dir)).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5));
    } catch {
      return [];
    }
  },
  remove(name: string): boolean {
    try {
      fs.unlinkSync(fileOf(name));
      return true;
    } catch {
      return false;
    }
  },
  append(name: string, line: string): void {
    fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
    fs.appendFileSync(fileOf(name), `${line}\n`, { mode: 0o600 });
  },
};

// La démo existe en français (demo.json) et en anglais (demo.en.json).
export function demoFile(lang: 'fr' | 'en'): RunFile | null {
  for (const f of lang === 'en' ? [DEMO.replace(/\.json$/, '.en.json'), DEMO] : [DEMO]) {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8')) as RunFile;
    } catch {
      /* fichier suivant */
    }
  }
  return null;
}

export function hasDemo(): boolean {
  return fs.existsSync(DEMO);
}

export function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

// Réseau pour les sources publiques (Wikipédia, GDELT, marchés…). En ligne, la version web passe par le relais.
export const netFetch: typeof fetch = (input, init) => fetch(input, init);

// Langue de la requête, propagée à tout ce qu'elle lance, recherche comprise.
const langCtx = new AsyncLocalStorage<'fr' | 'en'>();
export const langStore = {
  get: (): 'fr' | 'en' | undefined => langCtx.getStore(),
  run: <T>(lang: 'fr' | 'en', fn: () => T): T => langCtx.run(lang, fn),
};
