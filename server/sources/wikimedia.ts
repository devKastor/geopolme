import { netFetch } from '../host/node';
// File commune pour Wikipédia et Wikidata : Wikimedia refuse les rafales (erreur 429).
// Une requête à la fois, une par seconde ; sur un 429, on attend de plus en plus longtemps (3 essais).

export const UA = 'GeopolMe/0.1 (prototype local)';
const GAP_MS = 1000;

let chain: Promise<unknown> = Promise.resolve();
let nextAt = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function once(url: URL, signal?: AbortSignal): Promise<Response> {
  const wait = nextAt - Date.now();
  if (wait > 0) await sleep(wait);
  nextAt = Date.now() + GAP_MS;
  const timeout = AbortSignal.timeout(15_000);
  return netFetch(url, { headers: { 'user-agent': UA }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
}

export function wmJson(url: URL, signal?: AbortSignal): Promise<unknown> {
  const job = chain.then(async () => {
    let res = await once(url, signal);
    for (let i = 0; res.status === 429 && i < 3; i++) {
      const after = Math.min(Number(res.headers.get('retry-after')) || 5 * 2 ** i, 30);
      nextAt = Date.now() + after * 1000;
      res = await once(url, signal);
    }
    if (!res.ok) throw new Error(`${url.hostname} : ${res.status}`);
    return res.json();
  });
  chain = job.catch(() => undefined);
  return job;
}
