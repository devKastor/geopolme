// Version web : la licence achetée sur kastor.ca ouvre le relais (lecture des sources).
// Elle est gardée dans ce navigateur et n'est envoyée qu'au relais de GeopolMe.
import { WEB } from '../api';
import { byId, clear, extLink, h, toast } from '../dom';
import { t } from '../i18n';

const KEY = 'geopolme.licence';
const BUY = 'https://kastor.ca/catalogue/geopolme';

export function hasLicence(): boolean {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { email?: string; key?: string } | null;
    return !!(l?.email && l?.key);
  } catch {
    return false;
  }
}

// À l'ouverture : la clé arrive parfois dans l'adresse (lien envoyé après l'achat).
export function needsLicence(): boolean {
  return WEB && !hasLicence();
}

export function openLicence(onDemo: () => void): void {
  const d = byId<HTMLDialogElement>('licence');
  clear(d);
  const fromUrl = new URLSearchParams(location.search).get('license') ?? '';
  const email = h('input', { type: 'email', autocomplete: 'email', required: true, maxlength: '254' });
  const key = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'GEO-PRO-XXXXXXXX', maxlength: '16', value: fromUrl });
  const submit = h('button', { type: 'submit', class: 'btn primary', text: t('lic.activate') });
  const form = h(
    'form',
    {
      onsubmit: async (ev: Event) => {
        ev.preventDefault();
        submit.disabled = true;
        try {
          const body = { email: email.value.trim(), key: key.value.trim().toUpperCase() };
          const r = await fetch('/api/licence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
          const res = (await r.json().catch(() => ({}))) as { valid?: boolean; error?: string };
          if (!r.ok || !res.valid) throw new Error(res.error ?? t('lic.invalid'));
          localStorage.setItem(KEY, JSON.stringify(body));
          if (fromUrl) history.replaceState(null, '', location.pathname);
          d.close();
          toast(t('lic.ok'));
        } catch (err) {
          toast((err as Error).message, true);
        } finally {
          submit.disabled = false;
        }
      },
    },
    h('h2', { text: t('lic.title') }),
    h('label', { class: 'field' }, t('lic.email'), email),
    h('label', { class: 'field' }, t('lic.key'), key),
    h('div', { class: 'row' }, submit, h('button', { type: 'button', class: 'btn', text: t('demo'), onclick: () => (d.close(), onDemo()) })),
    h('p', { class: 'buy' }, extLink(BUY, t('lic.buy'))),
  );
  d.append(form);
  if (!d.open) d.showModal();
}
