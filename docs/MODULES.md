# Écrire un module GeopolMe

La carte est un tableau de bord. Chaque module y ajoute un axe de compréhension : une frise du temps, des cours de bourse, des données d'un organisme public, une couche de sanctions… On les active ou on les désactive dans l'onglet **Modules**.

Deux modules sont livrés avec GeopolMe et servent d'exemples :

| Module | Fichier | Ce qu'il montre |
|---|---|---|
| Chronologie | `src/addons/chronologie.ts` | Une frise des liens datés. On glisse pour choisir une période ; « Raconter » fait défiler les années et la carte se dessine au fil du temps. |
| Bourse | `src/addons/bourse.ts` et `server/addons/bourse.ts` | Les cours des sociétés de la recherche et des matières premières, en base 100, avec les liens datés en repères. Aussi dans la fiche de chaque société cotée. |

## Ce qu'un module peut faire (API version 1)

Le contrat est dans `src/addons/types.ts`. Un module exporte un `AddonModule` :

```ts
import type { AddonModule } from './types';

export const monModule: AddonModule = {
  manifest: {
    id: 'mon-module',            // minuscules et tirets
    name: 'Mon module',
    description: 'Une phrase qui dit ce que le module apporte à la recherche.',
    author: 'Votre nom',
    version: '1.0.0',
    apiVersion: 1,
    tags: ['économie'],
    network: [{ host: 'api.exemple.org', why: 'données de commerce par pays' }], // [] s'il ne sort pas de l'ordinateur
  },
  activate(ctx) {
    return {
      dock: { title: 'Mon module', render(el, why) { /* dessine dans el */ } },
      overlay: { render(el, why) { /* encart compact en haut de la carte */ } },
      actorSection(actor) { return null; /* ou une section pour la fiche de l'acteur */ },
      deactivate() { /* arrête les minuteries */ },
    };
  },
};
```

Puis on l'ajoute à `CATALOG` dans `src/addons/host.ts`.

### Le contexte `ctx`

| Membre | Rôle |
|---|---|
| `run`, `edges`, `filters`, `selection` | Lecture seule : la recherche ouverte, les liens visibles après filtres, les filtres, la sélection. |
| `select(cible)` | Sélectionne un acteur, un lien ou un pays (ouvre sa fiche). |
| `setYears([début, fin])` ou `setYears(null)` | Restreint la carte à une période. |
| `frame(ids)` | Cadre la carte sur des acteurs. |
| `playing(true/false)` | Pendant un récit, les liens qui apparaissent sont animés comme en direct. |
| `openDock()` | Ouvre l'onglet du module dans le panneau du bas. |
| `focus(idsDeLiens)` ou `focus(null)` | Met en avant des liens et leurs acteurs ; le reste de la carte s'estompe. |
| `get(chemin, paramètres)` | Appelle le serveur local, seulement sur `/api/modules/<id>/…`. |
| `post(chemin, corps)` | Même chose pour une action. Si elle coûte (appel d'IA), le dire à l'utilisateur avant le bouton. |
| `emit(nom, détail)`, `on(nom, fn)` | Événements entre modules. |

### Panneau du bas ou encart

La carte est la valeur de GeopolMe : un module ne doit pas lui voler de place. `dock` ouvre un onglet dans le panneau du bas (graphiques, listes). `overlay` pose un encart compact en haut de la carte (un seul visible à la fois) : c'est ce qu'utilise le module Récit.

### `render(el, why)`

`render` est rappelé à chaque changement. `why` dit ce qui a changé : `run` (nouveaux liens), `filters`, `selection`, `panel`, `server`, `addons`. Ne redessinez que si ce qui vous concerne a changé.

### Côté serveur

Un module qui consulte un service extérieur passe par le serveur local, jamais directement depuis la page. Il déclare ses routes sous `/api/modules/<id>/` dans `server/index.ts` et met son code dans `server/addons/<id>.ts`. Exemples : `server/addons/bourse.ts` (données extérieures), `server/addons/recit.ts` (appel au modèle « chef » de l'utilisateur, résultat gardé dans `~/.config/geopolme/recits/`, chapitres qui ne citent aucun lien existant retirés).

## Règles

1. **Le texte venu de l'extérieur passe par `textContent`.** Utilisez `h()` et `s()` de `src/dom.ts`, jamais `innerHTML`.
2. **Un module déclare tout ce qu'il consulte** dans `manifest.network`. L'utilisateur le lit avant d'activer le module.
3. **Pas de clé d'IA.** Un module n'a pas accès aux clés de l'utilisateur. S'il lui faut sa propre clé (fournisseur de données), elle se règle côté serveur, comme celles des IA.
4. **Une donnée n'est pas un lien.** Un cours de bourse, une courbe ou un chiffre éclairent la carte. Ils ne deviennent jamais un trait entre deux acteurs : seuls les liens sourcés et vérifiés le sont.
5. **Accessible** : boutons au clavier, `aria-label` sur les graphiques, pas d'information portée par la seule couleur.
6. **Licence des données** : vérifiez que le service permet l'usage que vous en faites, et citez la source dans le module.

## Avant d'ouvrir les modules à tous (à faire)

Aujourd'hui, un module tourne dans la page avec les mêmes droits qu'elle. C'est acceptable pour les modules livrés avec GeopolMe, pas pour une boutique ouverte à des inconnus. Avant d'installer des modules tiers, il faudra :

- les faire tourner dans un `<iframe sandbox>` qui ne parle à la page que par `postMessage`, avec le même contexte qu'aujourd'hui ;
- faire passer leurs appels réseau par le serveur local, limités aux hôtes déclarés ;
- publier un index des modules (dépôt public) avec revue du code, signature et numéro de version.

Le contrat de `types.ts` est pensé pour ce passage : il ne donne à un module que des données et quelques actions, jamais l'objet `app` ni le DOM de la page.
