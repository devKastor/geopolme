# Security policy

GeopolMe stores AI provider keys on the user's computer. A flaw can expose them, so please report it privately.

## Reporting a vulnerability

Use **[Report a vulnerability](https://github.com/devKastor/geopolme/security/advisories/new)** (GitHub private reporting). Do not open a public issue.

Please include the version, the steps to reproduce and the impact. You will get a first answer within 7 days.

## In scope

- Leaks of API keys or of the settings folder (`~/.config/geopolme`).
- Requests accepted from another website (Host or Origin checks, CSRF).
- Code execution from a module, a source page or a model answer.
- Anything that sends data to a third party without the user's action.

## Supported versions

Only the latest release gets fixes.

---

**En français :** signalez une faille en privé avec le bouton « Report a vulnerability » ci-dessus, jamais dans un ticket public.
