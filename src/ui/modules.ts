import { CATALOG, isEnabled, setEnabled } from '../addons/host';
import { h } from '../dom';
import { invalidate, onRender } from '../app';

// Boutique des modules : ce qui est installé, ce que chaque module consulte, et l'interrupteur.
export function modulesView(): HTMLElement {
  return h(
    'div',
    {},
    h('h2', {}, 'Modules'),
    h('p', { class: 'small muted' }, 'Chaque module ajoute un axe à la carte. Activez ceux qui servent votre recherche.'),
    ...CATALOG.map((m) => {
      const on = isEnabled(m.manifest.id);
      return h(
        'article',
        { class: `module${on ? ' on' : ''}` },
        h(
          'div',
          { class: 'row' },
          h('b', {}, m.manifest.name),
          h('span', { class: 'tiny' }, `${m.manifest.version} · ${m.manifest.author}`),
          h('span', { class: 'spacer' }),
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': String(on),
            'aria-label': `${on ? 'Désactiver' : 'Activer'} ${m.manifest.name}`,
            class: 'switch',
            onclick: () => setEnabled(m.manifest.id, !on),
          }),
        ),
        h('p', { class: 'small' }, m.manifest.description),
        m.manifest.network.length
          ? h('ul', { class: 'tiny net' }, ...m.manifest.network.map((n) => h('li', {}, `Consulte ${n.host} : ${n.why}`)))
          : h('p', { class: 'tiny' }, 'Ne consulte rien hors de cet ordinateur.'),
        h('div', { class: 'row', style: { marginTop: '4px' } }, ...m.manifest.tags.map((t) => h('span', { class: 'pill' }, t))),
      );
    }),
    h('p', { class: 'tiny', style: { marginTop: '14px' } }, 'Écrire un module : voir docs/MODULES.md dans le dépôt.'),
  );
}

export function initModulesPanel(): void {
  onRender((why) => {
    if (why.has('addons')) invalidate('panel');
  });
}
