# Angles morts

Ce que le prototype règle, ce qu'il atténue seulement, et ce qui reste ouvert. Revu le 2026-12-18.

## Vérité des liens

| Risque | Ce qui est fait | Limite qui reste |
|---|---|---|
| **Citation inventée** par l'IA | La citation doit se retrouver mot pour mot (lettres et chiffres) dans le document lu. Sinon, rejet. | Une vraie phrase peut être sortie de son contexte. |
| **Lien inventé** à partir de deux noms proches | Les deux acteurs doivent être nommés dans le document. Le vérificateur distingue « affirmé » et « mention commune ». | Le vérificateur est une IA. Avec le même modèle que le chercheur, il est moins indépendant : l'interface l'indique. |
| **Acteur mal placé** (mauvais pays, mauvais genre) | Chaque acteur nouveau passe par Wikidata : son pays (P17) et son genre (d'après la description) remplacent ceux du modèle, et la fiche le dit (« Pays corrigé »). Sans fiche sûre, le pays reste celui du modèle et la fiche le dit aussi. | Un sigle court (« HMI ») est ambigu : il n'est accepté qu'en premier résultat ou avec un mot du sujet ; le nom long est cherché d'abord. Wikidata peut se tromper ou dater : HMI y est à San Jose, alors que la société était cotée à Taïwan. Le pays P17 ne dit pas toujours où est le siège réel. |
| **Doublons** (« ASML », « ASML Holding N.V. », « TSMC » et son nom complet) | Noms normalisés, sans les suffixes juridiques. Table d'alias. Même entité Wikidata, même acteur. | « Samsung » devient le groupe Samsung, pas Samsung Electronics : le nom seul ne permet pas mieux. |
| **Le même texte repris partout** (dépêches) | Nombre de « citations distinctes » par lien. | Plusieurs sites qui reprennent la même dépêche ne sont pas des preuves indépendantes. |
| **Niveau gonflé** | Le niveau vient du domaine de la source, jamais du modèle. Le site de l'acteur lui-même est marqué « déclaration de l'acteur ». | La liste des domaines officiels est faite à la main. |
| **Contradictions** | Le contradicteur cherche dans les documents déjà lus. | Il ne fait aucune recherche ciblée sur la contradiction. |
| **Faits datés** | Curseur de période (date du fait ou de la source). | Un lien vrai en 2019 peut être faux aujourd'hui. Le prototype n'a pas de notion de lien terminé. |

## Sources

- **Biais de langue** : Wikipédia anglophone domine. Le chef est invité à choisir les langues des pays concernés (nl, zh, ja…).
- **GDELT** : il limite à une requête toutes les 5 secondes par adresse IP et a refusé nos essais (429). File globale de 5,5 s et pause de 2 minutes. La carte doit vivre sans lui.
- **Wikimedia** (Wikipédia, Wikidata) : refuse les rafales (429), d'autant plus que notre en-tête `User-Agent` n'a pas encore d'adresse de contact (à ajouter : l'adresse du dépôt public). Deux instances de GeopolMe en même temps se gênent : 41 s pour les cotations de 4 sociétés pendant une recherche. File commune d'une requête par seconde, 3 essais espacés, fiches gardées 30 jours dans `cache/acteurs.json`.
- **Murs payants et pages en JavaScript** : ils sont illisibles et sont sautés. Les PDF ne sont pas lus.
- **Copie archivée** : les liens web.archive.org sont déballés pour juger le domaine d'origine. L'interface signale la copie archivée.
- **Droit d'auteur** : seuls de courts extraits sont gardés (la citation). Les textes complets ne sont pas enregistrés.

## Sécurité

- **Injection de consignes** dans une page lue : les prompts traitent les documents comme des données. La sortie est un JSON validé par zod, et aucune action n'est déclenchée par un modèle. Le pire cas reste un faux lien, que les contrôles de citation filtrent en grande partie.
- **SSRF** (une page qui fait lire `http://169.254.169.254`) : adresses privées bloquées après la résolution DNS, http(s) seulement, ports 80 et 443, 5 redirections au plus, 3 Mo, délai maximal.
- **Clés API** : stockées en 0600 hors du dépôt, masquées dans l'interface et retirées des messages d'erreur.
- **Autre site qui pilote le serveur local** (CSRF, DNS rebinding) : contrôles de Host, Origin et Sec-Fetch-Site, et JSON obligatoire.
- **Affichage** : tout texte venu d'une source ou d'un modèle passe par textContent. Les liens sortants n'acceptent que http(s), avec `noopener noreferrer`.

## Juridique et éthique

- **Diffamation** : les questions qui visent une personne privée sont refusées (le chef les détecte, le serveur répond 422). Une personne liée par une relation sensible (poursuite, conflit, sanction) n'apparaît qu'avec une source officielle.
- Ce refus repose sur le jugement d'un modèle : un contournement reste possible. Avant toute publication d'un site hébergé, il faut un avis juridique et une procédure de retrait.
- **Frontières contestées** : le fond Natural Earth montre les frontières de fait, et la carte le dit. Le pays d'un acteur est celui de son siège.
- **Polymarket** : contexte seulement, jamais un lien. Le service n'est pas offert partout, et l'interface le rappelle.
- **Bourse** (module) : les cours viennent de Yahoo Finance, un service **non officiel**, sans contrat, toléré pour un usage personnel. Stooq bloque les robots et FRED nous a refusés (403). **À trancher avant de publier** : garder Yahoo pour l'usage local et le dire, ou passer à un fournisseur à clé de l'utilisateur (Twelve Data, Alpha Vantage, Finnhub : licences à lire). Le symbole d'une société vient de Wikidata (P414/P249) : une société absente de Wikidata ou mal renseignée n'a pas de cours.
- **États disparus** : la carte n'a que les frontières d'aujourd'hui. Dans la recherche sur la Seconde Guerre mondiale, l'URSS devient « Russie » et l'Allemagne nazie « Allemagne ». Une fonds de carte historique (frontières de 1939, 1945…) serait un module à part entière.

## Coût

- Estimation avant le lancement, d'après des ordres de grandeur mesurés sur le prototype. Elle reste à recalibrer avec de vraies recherches sur de gros modèles.
- Un plafond de jetons par recherche arrête la recherche en cours.
- Les modèles locaux sont gratuits mais lents. Sur une carte de 4 Go, le 7B a planté sur le processeur graphique et tourne sur le processeur central, à environ 3 jetons par seconde. Le 3B suit mal les consignes (titres en anglais, peu de liens).

## Pas encore fait

- Le flux de contestation public (les signalements restent dans un fichier local, `signalements.jsonl`).
- Les outils MCP (sources supplémentaires).
- Le bac à sable des modules tiers (voir `docs/MODULES.md`) : aujourd'hui, seuls les modules livrés avec GeopolMe sont chargés.
- Le partage d'une carte (export statique, sans clés).
