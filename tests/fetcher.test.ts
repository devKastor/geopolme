import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { getOnce } from '../server/sources/fetcher';

// Une page qui envoie ses en-têtes (compressée) puis se tait : la requête doit échouer, pas attendre pour toujours.
const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
  res.write(Buffer.from([0x1f, 0x8b]));
});
afterAll(() => { server.closeAllConnections(); server.close(); });

describe('getOnce', () => {
  it('abandonne une page qui se tait en plein transfert', async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    const t = Date.now();
    await expect(getOnce(new URL(`http://127.0.0.1:${port}/`), 1_000_000, 300)).rejects.toThrow();
    expect(Date.now() - t).toBeLessThan(2_000);
  });
});
