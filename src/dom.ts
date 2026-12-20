// Petit outil de construction du DOM. Les textes passent toujours par textContent :
// rien de ce qui vient d'une source ou d'un modèle n'est interprété comme du HTML.

type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Record<string, unknown> | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v as Record<string, string>)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, val);
        else (el.style as unknown as Record<string, string>)[prop] = val;
      }
    }
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: (SVGElement | string)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) el.append(c);
  return el;
}

export function clear(el: Element): void {
  el.replaceChildren();
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} introuvable`);
  return el as T;
}

// Lien externe sûr : seulement http(s), ouvert à part, sans référent.
export function extLink(url: string, text: string): HTMLElement {
  if (!/^https?:\/\//i.test(url)) return h('span', { text });
  return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text });
}

export function toast(message: string, error = false): void {
  const el = h('div', { class: `toast${error ? ' error' : ''}`, role: error ? 'alert' : 'status', text: message });
  byId('toasts').append(el);
  setTimeout(() => el.remove(), error ? 7000 : 4000);
}

export function announce(message: string): void {
  byId('sr').textContent = message;
}
