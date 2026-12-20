// Cloudflare Pages Function : GET /api/relais?url=… (voir server/relais.ts).
import { handleRelais } from '../../server/relais';

export const onRequest = ({ request }: { request: Request }): Promise<Response> => handleRelais(request);
