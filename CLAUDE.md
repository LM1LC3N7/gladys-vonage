# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration**: a Node.js service (Node 22+, ESM,
no build step) that runs in its own sandboxed Docker container and talks to
Gladys through
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js),
its only runtime dependency. It started from the official JavaScript template.

## Commands

```bash
npm install
npm test                                  # node --test, the built-in runner
node --test test/app.test.js              # one file
node --test --test-name-pattern "cap"     # tests whose name matches
npm run lint                              # ESLint
npm run format:check                      # Prettier, as the CI runs it
npm run format                            # Prettier, fix in place
npx github:GladysAssistant/integration-store .   # store admission checks
```

The CI (`.github/workflows/ci.yml`) runs `format:check`, `lint` and `test` on
Node 22 and 24, and builds the Docker image: run the three commands before
pushing.

## Architecture

```
index.js            SDK wiring only: handlers registered before connect()
src/app.js          queue, guards (cap, spare budget, pause, refused credentials, allowed numbers), sends, buttons, /data, status
src/http.js         the only network code: Basic auth, timeout, User-Agent, bounded body, Vonage statuses, "may have left"
src/text.js         GSM 7-bit / Unicode, SMS parts, cleaning, simplified accents, cut (pure)
src/phone.js        international numbers to E.164, masking (pure)
src/config.js       strict reading of the configuration
src/store.js        /data state file (missing vs unreadable, atomic write)
src/i18n.js         status, button and scene texts (en, fr)
src/constants.js    manifest keys, bounds, delays
scripts/mutants.mjs mutation check (scripts/mutants.json)
```

## Module rules

- An SMS leaves only from the scene action or the test button: never at start,
  on a reconnection, on a configuration change, nor by a timer; only to the
  numbers listed in the configuration (read again before each request).
- A send that may have left is never tried again (paid SMS). Only a status the
  Vonage documentation lists as a refusal (STATUS_REFUSED), a 401, a 429 or a
  redirect counts as "not sent"; everything else may have left. The daily cap
  (rolling 24 hours) is reserved before the request and given back only when
  nothing surely left; a spare budget of 2 SMS while /data cannot keep it.
- The key, the secret and whole phone numbers never reach a log, a status,
  /data or a message (`mask()`); refused credentials are kept as two 8-bit
  salted fingerprints.
- Manifest keys (config, buttons, scene action, outputs) are forever.
- Docs, README, TODO.md, i18n follow the code.

## Rules

- **External ids are forever.** Build them with
  `gladys.externalIds(type, platformId)`, `platformId` being the unique id the
  platform gives the device (serial, cloud id, MAC), never a label. Gladys keys
  devices, their history, scenes and dashboards on them: changing one creates a
  new device and orphans the old one. The same goes for every key users store:
  manifest `config_schema`, `actions`, widget and scene keys, feature keys.
- **The container rootfs is read-only.** Write only under `/data`, the one
  writable volume. Never log tokens, passwords or API keys.
- **Versions belong to the Release workflow** (Actions → Release). Never edit
  `version` in `package.json` or in the manifest, nor the `docker_image` tag,
  by hand — except for a hand-pushed release tag, which bumps all three together
  before tagging (0.1.0 was set that way when leaving the template). `test/manifest.test.js` checks they agree.
- **Changelog.** Every user-visible change adds a line under `## [Unreleased]`
  in `CHANGELOG.md` (`### Added`, `Changed`, `Fixed`, `Removed`, `Security`).
  Never write a version heading: the Release workflow moves the section, and it
  becomes the notes of the GitHub Release.
- **Manifest.** Texts are multi-language objects `{ "en": ..., "fr": ... }`:
  `label`, `description` and `placeholder` alike, never a plain string. The
  catalog `description` holds 10 to 100 characters per language. A field the
  older cores do not know needs a higher `gladys_version` minimum
  (`categories`: 4.86.0; `widgets`, `scene_triggers`, `scene_actions`,
  `type: "provider"`: 5.1.0). `test/manifest.test.js` ties the manifest to the
  code (defaults, action, scene and widget handlers): change both sides
  together.
- **User-facing text** is bilingual (English and French): action messages,
  manifest texts, and `docs/en.md` / `docs/fr.md`, kept in sync.
- **Style.** Prettier formats, ESLint catches mistakes. Comments explain why,
  in English. Tests never touch the network.
