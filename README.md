# Vonage SMS for Gladys Assistant

**Unofficial.** Never tested with a real Vonage account yet: the API format
comes from the public documentation of the Vonage SMS API (ex-Nexmo) and of its Account API (read on
2026-12-03); the tests run against a fake server built from it.

Vonage and its logo are trademarks of their respective owner. This integration is unofficial and is not affiliated with, endorsed or sponsored by Vonage.

A Gladys Assistant external integration that sends SMS from your scenes through your own
[Vonage](https://www.vonage.com/) account, paid from your Vonage credit. Send only: nothing is received.

- One scene action, "Send an SMS (Vonage)": a text, some of the allowed numbers (or all), and the
  outputs `sent`, `not_sent`, `message_ids`, `truncated`.
- Two buttons: "Check the account" (no SMS, gives the balance) and "Send a test SMS".
- SMS only to the numbers listed in the configuration (international format, 10 at most), read again
  before each request.
- No SMS at any other time. A cap per rolling 24 hours of billed SMS (1 to 200), kept across a restart
  while `/data` reads and writes (otherwise 2 SMS per 24 hours at most); the per-part `status` of the
  SMS API read strictly (only a documented refusal gives the slot back); never a second try of an SMS
  that may have left; one request at a time; a pause after a 429, a status 1 or a 5xx; credentials
  refused for sending never used again by a scene until they change or a button succeeds.
- Numbers masked in the logs; GSM 7-bit or Unicode chosen per text, with an optional "simplify
  accents" mode and a maximum number of parts per message.

API: `https://rest.nexmo.com/sms/json` and `/account/get-balance` (HTTP Basic auth: API key and
secret), documented on [developer.vonage.com](https://developer.vonage.com/en/api/sms).

Guides: [English](docs/en.md) · [Français](docs/fr.md).

## Development

```bash
npm install
npm test                 # node --test, virtual clock and a scripted API
npm run lint && npm run format:check
node scripts/mutants.mjs # mutation check of the guards (use memcap)
```

Requires Gladys 5.1.0 or later. Licence: Apache-2.0 (`LICENSE`); notices in
`THIRD_PARTY_NOTICES.md`.
