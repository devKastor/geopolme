# GeopolMe

Les liens du monde, sourcés. Posez une question (« les semi-conducteurs autour d'ASML », « le gaz du Qatar »). Une équipe d'IA lit Wikipédia, les pages officielles que Wikipédia cite et l'actualité (GDELT). Elle trace ensuite sur une carte du monde les liens entre États, entreprises et institutions.

Chaque trait mène à une **citation exacte** et à sa source. La couleur dit d'où vient la preuve :

| Trait | Niveau | Source |
|---|---|---|
| orange plein | Officiel | gouvernement, organisme public, tribunal, ou le site de l'acteur lui-même |
| bleu plein | Presse | article d'un média |
| vert tireté | Référence | encyclopédie |
| gris pointillé | Mention commune | les deux acteurs sont nommés ensemble, sans lien affirmé |

C'est le site de la source qui fixe le niveau, jamais l'IA. Ce que l'IA ne peut pas prouver par une citation retrouvée mot pour mot ne s'affiche pas.

> Version 0.2.0, un prototype. Interface en français ou en anglais (bouton FR/EN) ; la carte est écrite dans la langue de l'interface, les citations restent dans leur langue d'origine avec leur traduction. Lisez [docs/ANGLES-MORTS.md](docs/ANGLES-MORTS.md) avant de vous fier à une carte. *English below.*

## Démarrer

**Avec Docker, en une commande :**

```bash
mkdir -p ~/.config/geopolme && docker compose up -d     # puis http://127.0.0.1:5199
```

Le port n'est ouvert que sur votre ordinateur. Vos clés et vos recherches restent dans `~/.config/geopolme`, jamais dans l'image. Pour Ollama sur le même ordinateur, il doit écouter au-delà de 127.0.0.1 (`OLLAMA_HOST=0.0.0.0`) : faites-le seulement derrière un pare-feu.

**Sans Docker** (Node 22 ou plus récent) :

```bash
npm install
npm run dev          # http://127.0.0.1:5199
```

**Juste regarder :** `npm run build:demo` produit `dist-demo/`, une page statique qui rejoue une recherche enregistrée (le détroit d'Ormuz), sans IA ni serveur. Elle s'héberge telle quelle (GitHub Pages, n'importe quel hébergeur de fichiers).

Ensuite, ouvrez **Réglages** et branchez au moins une IA :

- **Anthropic** : collez une clé API, ou cochez « Utiliser ma connexion locale » après `ant auth login` dans un terminal (sans clé à copier).
- **OpenAI, Google, Mistral, OpenRouter, Groq** : une clé API.
- **Ollama** (gratuit, sur votre machine) : `ollama pull qwen2.5:7b`. Rien d'autre à faire.
- **Compatible OpenAI** : n'importe quel serveur qui parle ce format (LM Studio, vLLM…).

Choisissez ensuite les rôles : un chef d'équipe, jusqu'à 5 chercheurs, un vérificateur et un contradicteur facultatif. Mélanger les fournisseurs donne une vérification plus indépendante.

Production locale : `npm start` (compile, puis sert `dist/` avec une politique de sécurité stricte).

## Vos clés

- Elles restent dans `~/.config/geopolme/config.json`, en mode 0600 (lisible par vous seul). Elles ne sont jamais écrites dans le dépôt.
- Elles ne partent qu'au fournisseur concerné. L'interface n'en montre que les 4 derniers caractères.
- Le serveur n'écoute que sur `127.0.0.1`. Il refuse les requêtes d'un autre site (contrôles de Host, Origin et Sec-Fetch-Site), ce qui bloque le « DNS rebinding ».
- Chaque recherche est payée sur vos comptes. Le coût estimé s'affiche avant le lancement, et un plafond de jetons arrête la recherche s'il est dépassé.

## Comment ça marche

1. **Le chef** lit la question. Il choisit l'acteur visé, découpe le sujet en 5 angles et suggère un nombre d'agents. Vous choisissez de 1 à 5.
2. **Les chercheurs** travaillent en parallèle. Chacun lit ses articles Wikipédia (en plusieurs langues), les références officielles et de presse que ces articles citent, et l'actualité GDELT. Il propose des liens avec une citation.
3. **Des contrôles sans IA** suivent : la citation doit se retrouver mot pour mot dans le document, et les deux acteurs doivent y être nommés. Sinon, le lien est écarté.
4. **Le vérificateur** relit chaque lien. Il le confirme, le rétrograde en « mention commune » ou le rejette.
5. **Le contradicteur** (facultatif) cherche, dans les documents lus, un passage qui contredit le lien. Le lien est alors marqué « contesté ».
6. **Polymarket** donne les marchés de prédiction liés au sujet, à titre de contexte, dans un panneau à part. Ce ne sont jamais des liens.

Sur la carte, les traits partent de l'acteur visé et s'étendent jusqu'à leur destination. Un lien en vérification reste gris pointillé. Il prend sa couleur une fois confirmé et se dissout s'il est écarté.

## Commandes

```bash
npm test            # vitest
npm run typecheck   # tsc --noEmit
npm run build       # vite build
```

## Modules

La carte est un tableau de bord : des modules y ajoutent un axe de compréhension (menu **Modules**).

- **Chronologie** : chaque lien daté sur une frise ; on choisit une période, « Raconter » fait défiler les années.
- **Récit** : votre modèle « chef » raconte la recherche en chapitres, dans l'ordre du temps, à partir des seuls liens vérifiés. Chaque chapitre allume ses liens sur la carte.
- **Bourse** : les cours des sociétés et des matières premières, en parallèle des liens. Source non officielle (Yahoo Finance), usage personnel seulement.

Écrire un module : [docs/MODULES.md](docs/MODULES.md).

## Licence

[AGPL-3.0](LICENSE). Vous pouvez utiliser, modifier et redistribuer GeopolMe. Si vous l'offrez en service à d'autres, vous publiez votre code modifié. Une licence commerciale (sans ces obligations) est possible : écrivez-nous par une *issue* du dépôt. Pour contribuer : [CONTRIBUTING.md](CONTRIBUTING.md).

---

## English

**GeopolMe: the world's links, sourced.** Ask a question ("semiconductors around ASML", "the Strait of Hormuz"). A team of AI agents reads Wikipedia, the official pages Wikipedia cites and the news (GDELT), then draws the links between states, companies and institutions on a world map. Every line leads to an **exact quote** and its source; the color tells where the proof comes from (official, press, encyclopedia, or mere co-mention). Anything the AI cannot back with a quote found word for word is not shown.

- **Bring your own keys**: Anthropic, OpenAI, Google, Mistral, OpenRouter, Groq, any OpenAI-compatible server, or Ollama (free, local). Keys stay on your machine (`~/.config/geopolme`, mode 0600) and only go to their provider.
- **1 to 5 agents in parallel**, with roles: lead, researchers, verifier, optional contrarian. Estimated cost shown before each run; per-model token and cost tracking.
- **Modules**: timeline, story (chapters that light up the map), stock prices (unofficial source, personal use).
- **Run it**: `mkdir -p ~/.config/geopolme && docker compose up -d`, then open http://127.0.0.1:5199. Or `npm install && npm run dev` (Node 22+). Static demo, no keys: `npm run build:demo`.

The interface is in English or French (FR/EN button, detected from your browser). Results are written in the interface language; quotes stay in their original language, with a translation. Known limits: [docs/ANGLES-MORTS.md](docs/ANGLES-MORTS.md) (in French). License: [AGPL-3.0](LICENSE); a commercial license is available on request.
