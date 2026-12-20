// Cloudflare Pages Function : POST /api/licence (voir server/relais.ts).
import { handleLicence } from '../../server/relais';

export const onRequest = ({ request }: { request: Request }): Promise<Response> => handleLicence(request);
