import { CATALOG, isEnabled, setEnabled } from '../addons/host';
import { h } from '../dom';
import { invalidate, onRender } from '../app';
import { t } from '../i18n';

// Boutique des modules : ce qui est installé, ce que chaque module consulte, et l'interrupteur.
export function modulesView(): HTMLElement {
  return h(
    'div',
    {},
    h('h2', {}, t('modules')),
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
            'aria-label': m.manifest.name,
            class: 'switch',
            onclick: () => setEnabled(m.manifest.id, !on),
          }),
        ),
        h('p', { class: 'small' }, m.manifest.description),
        m.manifest.network.length
          ? h('ul', { class: 'tiny net' }, ...m.manifest.network.map((n) => h('li', {}, `${n.host} : ${n.why}`)))
          : null,
      );
    }),
  );
}

export function initModulesPanel(): void {
  onRender((why) => {
    if (why.has('addons')) invalidate('panel');
  });
}
