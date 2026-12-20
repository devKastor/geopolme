import fs from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

// Version web (VITE_GEOPOLME_WEB=1) : le moteur tourne dans le navigateur, avec l'hôte web à la place de l'hôte Node.
const WEB = process.env.VITE_GEOPOLME_WEB === '1';

// En développement seulement : sert le relais (server/relais.ts) et la démo, comme Cloudflare Pages en ligne.
const webDev: Plugin = {
  name: 'geopolme-web-dev',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const p = (req.url ?? '').split('?')[0];
      if (p === '/demo.json' || p === '/demo.en.json') {
        res.setHeader('content-type', 'application/json');
        return res.end(fs.readFileSync(`demo${p}`));
      }
      if (p !== '/api/relais' && p !== '/api/licence') return next();
      // Même code que sur Cloudflare (server/relais.ts), adapté aux objets Node de Vite.
      const mod = (await server.ssrLoadModule('/server/relais.ts')) as typeof import('./server/relais');
      let body: string | undefined;
      if (req.method === 'POST') {
        body = '';
        for await (const c of req) body += c;
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, { method: req.method, headers, body });
      const bypass = process.env.GEOPOLME_RELAIS_SANS_LICENCE === '1';
      const out = p === '/api/relais' ? await mod.handleRelais(request, { bypass }) : await mod.handleLicence(request, { bypass });
      res.statusCode = out.status;
      out.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(Buffer.from(await out.arrayBuffer()));
    });
  },
};

export default defineConfig({
  plugins: WEB ? [webDev] : [],
  resolve: { alias: WEB ? [{ find: /^(.*)\/host\/node$/, replacement: '$1/host/web' }] : [] },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/**/*.test.ts'] },
} as never);
