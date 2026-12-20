// Lecture tolérante d'une réponse JSON de modèle (blocs ```json, texte autour, virgules en trop).
export function parseLooseJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    // On cherche le premier objet ou tableau complet.
  }
  const start = cleaned.search(/[[{]/);
  if (start === -1) throw new Error('Aucun JSON dans la réponse');
  const open = cleaned[start];
  const close = open === '{' ? '}' : ']';
  const end = cleaned.lastIndexOf(close);
  if (end <= start) throw new Error('JSON incomplet');
  const slice = cleaned.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
  }
}
