# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.3] - 2026-12-09

### Changed

- Cover: the official logo of Vonage (with its trademark notice)

## [0.1.2] - 2026-12-09

### Changed

- Trademark notice for Vonage (docs only, no logo on the cover)

## [0.1.1] - 2026-12-03

### Added

- The scene action "Send an SMS (Vonage)": a text to some or all of the
  allowed numbers, through the Vonage SMS API (ex-Nexmo); outputs `sent`,
  `not_sent`, `message_ids` and `truncated`.
- The buttons "Check the account" (balance, no SMS sent) and "Send a test SMS".
- Allowed numbers (international format, 10 at most): no SMS goes anywhere
  else; the list is read again before each request.
- A cap per rolling 24 hours of billed SMS (1 to 200, 20 by default), kept in
  `/data` across a restart, with a spare budget of 2 SMS per 24 hours while
  `/data` cannot keep the count; a maximum number of parts per message (1 to
  10, the text cut beyond); GSM 7-bit or Unicode chosen per text, accents kept
  or simplified.
- The per-part `status` of the SMS API read strictly: only the statuses the
  Vonage documentation lists as refusals give the slot back; status 5, an
  unknown status, a partial answer, a 5xx or an undocumented 4xx "may have
  left" and are never sent again.
- One request at a time; a pause after a 429 or a status 1 (Retry-After, 60 s
  to 6 h) or a 5xx (60 s, doubled, 6 h at most); refused credentials (401,
  status 4) never used again by a scene until they change or a button succeeds.
- Numbers masked in the logs; the API key and secret never logged nor kept in
  `/data`.
- `THIRD_PARTY_NOTICES.md`, shipped in the image with `LICENSE`.

[Unreleased]: https://github.com/LM1LC3N7/gladys-vonage/compare/v0.1.3...HEAD
[0.1.3]: https://github.com/LM1LC3N7/gladys-vonage/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/LM1LC3N7/gladys-vonage/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-vonage/releases/tag/v0.1.1
