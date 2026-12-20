# GeopolMe — concept

> Rédigé le 2026-12-18, au début du projet. Licence : AGPL-3.0 (voir LICENSE). Ce document garde l’intention de départ ; l’état réel est dans le README.

## L'idée en une phrase

Une carte du monde où l'on tape un sujet (« semi-conducteurs », « affaire X », « gaz en Europe ») et où des agents IA, avec **les clés de l'utilisateur**, tracent les liens entre pays, entreprises et institutions. **Chaque lien est sourcé.**

## Ce qui existe déjà (recensement du 2026-12-18)

- **Cartes d'événements** : World Monitor (AGPL, ~2 M d'utilisateurs, serveur MCP), GDELT (données libres), Global Perspectives. Elles montrent *ce qui se passe où*, pas *qui est lié à qui*.
- **Graphes sur un seul sujet**, faits d'avance : l'affaire Epstein (Epstein Visualizer, Epstein Exposed, Bloomberg) ; les semi-conducteurs (Globaia, Macropolo).
- **Graphes à la demande pour les pros** : AlphaSense, Sayari, Palantir. Fermés et chers.
- **Le créneau libre** : n'importe quel sujet, pour le grand public, un graphe sourcé construit à la demande, sur une carte, avec des agents choisis par l'utilisateur.

## Principes

1. **L'unité de base est une affirmation sourcée, pas un trait.**
   `A —relation→ B · date · source (URL + extrait exact) · niveau · modèles qui l'ont trouvée / confirmée`
   Niveaux : `officiel` (gouvernement, rapport réglementaire, tribunal) · `médias` · `mention commune` (co-occurrence, non prouvée).
2. **Aucun lien sans source.** Le code refuse d'afficher une affirmation sans URL ni extrait.
3. **Pas de personnes privées.** Les personnes publiques seulement, et pour une affaire criminelle, uniquement ce qui est publié officiellement.
4. **Local d'abord.** L'application tourne chez l'utilisateur, et ses clés ne quittent jamais sa machine.

## Apportez vos IA (clés de l'utilisateur)

- L'utilisateur entre ses clés : Anthropic, OpenAI, Google, Mistral, OpenRouter, Groq, ou un modèle local par Ollama.
- Il compose son **équipe** : un modèle « chef » et 1 à 5 agents, chacun avec un rôle.
- **À chaque recherche**, le chef propose le nombre d'agents et la répartition selon la question. L'utilisateur accepte ou ajuste. Le coût estimé est affiché avant le lancement.
- Rôles de base :
  - **Chef** : découpe la question (régions, acteurs, périodes), répartit, fusionne.
  - **Chercheurs** (1 à N) : un par région, par type de source ou par acteur ; ils produisent des affirmations sourcées.
  - **Vérificateur** : ouvre chaque source et confirme que l'extrait y est et dit bien ça. Sinon, l'affirmation est rejetée.
  - **Contradicteur** (optionnel) : cherche ce qui contredit les liens trouvés.
- **Force du multi-modèle** : un lien trouvé par un fournisseur et confirmé par un autre gagne en confiance. Le désaccord entre modèles est montré, pas caché.
- Avantage : le coût des recherches est porté par l'utilisateur, ce qui règle le problème du coût d'un service gratuit.

## Couche « marchés » (contexte, jamais preuve)

- **Marchés de prédiction** (Polymarket, en lecture seule par son API publique) : les paris liés au sujet et leur probabilité. Kalshi et Manifold aussi, pour comparer.
- **Bourses** : les titres des entreprises présentes sur la carte (cours, variation autour des dates clés des liens).
- **Règle** : les marchés sont dans un **panneau à part**, jamais affichés comme un lien. Une corrélation de prix ne prouve pas une relation.
- À vérifier avant de bâtir :
  - les conditions d'utilisation de chaque API ;
  - Polymarket n'est pas offert partout (afficher des cotes est une chose, inciter à parier en est une autre) ;
  - les données boursières gratuites ont souvent une licence restrictive, et l'API non officielle de Yahoo est fragile.

## Filtres

Sujet · catégorie (commerce, conflits, alliances, technologies, énergie, finances, justice) · niveau de confiance · période (curseur de temps) · type d'acteur (État, entreprise, institution, personne publique) · région.

## Écran

- Carte à plat au centre. Les traits sont des arcs, d'épaisseur selon le nombre d'affirmations et de couleur selon le niveau.
- À gauche : la recherche, les filtres, l'équipe d'agents (avancement en direct de chaque agent).
- Au clic sur un point : un encadré avec tous les liens de cet acteur pour le sujet.
- Au clic sur un trait : les affirmations, avec l'extrait exact et un lien vers la source (« pourquoi ce lien ? »).
- À droite (repliable) : le panneau des marchés.
- Bouton « signaler une erreur » sur chaque affirmation, avec une trace gardée.

## Briques libres pressenties (à valider)

- Carte : MapLibre GL + deck.gl (ArcLayer).
- Sources : GDELT (libre, citer la source), Wikidata, OpenSanctions, UN Comtrade, EDGAR (SEC), communiqués officiels.
- Appel aux modèles : une couche commune, par exemple LiteLLM (MIT) ou le format compatible OpenAI ; à choisir.
- Stockage : SQLite (affirmations, sources, cache par sujet).

## Plan par étapes

1. **Prototype (un sujet)** : semi-conducteurs, un seul modèle, une carte, des affirmations sourcées, un vérificateur. But : mesurer si les liens sont justes et ce que coûte une recherche.
2. **Plusieurs IA** : les clés de l'utilisateur, les rôles, la suggestion du nombre d'agents par le chef, le coût estimé.
3. **Filtres et curseur de temps.**
4. **Panneau des marchés** (Polymarket, puis bourses).
5. **Public sur GitHub** : licence, guide de contribution, signalement d'erreurs.

## Risques

- **Liens inventés par l'IA** : le vérificateur et la règle « aucun lien sans extrait » sont obligatoires dès l'étape 1.
- **Diffamation** sur les sujets « personnes » : les règles des principes 2 et 3 sont codées, pas seulement écrites.
- **Clés API** : stockées seulement sur la machine de l'utilisateur, jamais dans le dépôt ni envoyées à un serveur du projet.
- **Ampleur** : ne pas bâtir les étapes 2 à 5 avant que l'étape 1 prouve que les liens sont fiables.

## Questions ouvertes

- Nom du projet et compte GitHub (séparé des autres projets).
- Application web locale (navigateur) ou application de bureau ?
- Faut-il aussi un site public hébergé, ou seulement « installez-le chez vous » ?
