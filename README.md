# GeopolMe

*[Français](README.fr.md)* · **[Live demo](https://devkastor.github.io/geopolme/)** (no key, no install)

The world's links, sourced. Ask a question ("semiconductors around ASML", "Qatar's gas"). A team of AI agents reads Wikipedia, the official pages Wikipedia cites and the news (GDELT). It then draws the links between states, companies and institutions on a world map.

Every line leads to an **exact quote** and its source. The color tells where the proof comes from:

| Line | Level | Source |
|---|---|---|
| solid orange | Official | government, public body, court, or the actor's own website |
| solid blue | Press | a media article |
| green dashes | Reference | encyclopedia |
| grey dots | Co-mention | both actors are named together, with no stated link |

The source's website sets the level, never the AI. Anything the AI cannot prove with a quote found word for word is not shown.

> Version 0.2.0, a prototype. Interface in English or French (FR/EN button, detected from your browser). The map is written in the interface language; quotes stay in their original language, with a translation. Read [docs/ANGLES-MORTS.md](docs/ANGLES-MORTS.md) (in French) before you trust a map.

## Get started

**With Docker, in one command:**

```bash
mkdir -p ~/.config/geopolme && docker compose up -d     # then http://127.0.0.1:5199
```

The port is open on your computer only. Your keys and searches stay in `~/.config/geopolme`, never in the image. For Ollama on the same computer, it must listen beyond 127.0.0.1 (`OLLAMA_HOST=0.0.0.0`): do this only behind a firewall.

**Without Docker** (Node 22 or newer):

```bash
npm install
npm run dev          # http://127.0.0.1:5199
```

**Just look:** `npm run build:demo` builds `dist-demo/`, a static page that replays a recorded search (the Strait of Hormuz), with no AI and no server. Host it as is (GitHub Pages, any file host).

Then open **Settings** and connect at least one AI:

- **Anthropic**: paste an API key, or tick "Local sign-in" after `ant auth login` in a terminal (no key to copy).
- **OpenAI, Google, Mistral, OpenRouter, Groq**: an API key.
- **Ollama** (free, on your machine): `ollama pull qwen2.5:7b`. Nothing else to do.
- **OpenAI-compatible**: any server that speaks this format (LM Studio, vLLM…).

Then pick the roles: a lead, up to 5 researchers, a verifier and an optional contrarian. Mixing providers gives a more independent check.

Local production: `npm start` (builds, then serves `dist/` with a strict security policy).

## Your keys

- They stay in `~/.config/geopolme/config.json`, mode 0600 (readable by you only). They are never written to the repository.
- They only go to their provider. The interface shows only their last 4 characters.
- The server listens on `127.0.0.1` only. It refuses requests from another site (Host, Origin and Sec-Fetch-Site checks), which blocks DNS rebinding.
- Each search is paid on your own accounts. The estimated cost shows before you start, and a token cap stops the search if it is exceeded.

## How it works

1. **The lead** reads the question. It picks the target actor, splits the subject into 5 angles and suggests a number of agents. You choose from 1 to 5.
2. **The researchers** work in parallel. Each reads its Wikipedia articles (in several languages), the official and press references those articles cite, and GDELT news. It proposes links, each with a quote.
3. **Checks without AI** follow: the quote must be found word for word in the document, and both actors must be named in it. Otherwise the link is dropped.
4. **The verifier** rereads each link. It confirms it, downgrades it to "co-mention" or rejects it.
5. **The contrarian** (optional) looks in the documents read for a passage that contradicts the link. The link is then marked "disputed".
6. **Polymarket** gives the prediction markets tied to the subject, as context, in a separate panel. They are never links.

On the map, lines start from the target actor and grow to their destination. A link being checked stays grey and dotted. It takes its color once confirmed and fades out if dropped.

## Commands

```bash
npm test            # vitest
npm run typecheck   # tsc --noEmit
npm run build       # vite build
```

## Modules

The map is a dashboard: modules add an angle of understanding (**Modules** menu).

- **Timeline**: every dated link on a timeline. Pick a period; "Play" runs through the years.
- **Story**: your lead model tells the search in chapters, in time order, from verified links only. Each chapter lights up its links on the map.
- **Markets**: company and commodity prices, alongside the links. Unofficial source (Yahoo Finance), personal use only.

Write a module: [docs/MODULES.md](docs/MODULES.md) (in French).

## Disclaimer

Links on the map are proposed by AI models and checked by another AI model. They can be wrong, incomplete or out of date. A link is not an accusation: it only says that a source states it.

The source always prevails. Read it before you rely on a link, quote it or share it. GeopolMe does not assess guilt, intent or legality.

GeopolMe only traces states, companies, institutions and public figures acting in their public role. It is not meant to target a private individual.

Found a wrong link? Report it with the ["Wrong link" issue form](https://github.com/devKastor/geopolme/issues/new?template=wrong-link.yml).

## License

[AGPL-3.0](LICENSE). You may use, change and redistribute GeopolMe. If you offer it as a service to others, you publish your changed code. A commercial license (without these obligations) is available: open an issue on the repository. To contribute: [CONTRIBUTING.md](CONTRIBUTING.md).
