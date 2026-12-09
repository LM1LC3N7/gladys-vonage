# TODO

## Before announcing

- [ ] Test with a real Vonage account: "Check the account" (balance), a test
      SMS, a scene with two allowed numbers, a name sender and a number
      sender, a long text (several parts: what `message-count` and `messages`
      really hold), a 401 with a wrong secret, a demo account (status 29).
- [ ] Test on a real Gladys 5.1+: install, status, the scene action and its
      outputs read by the next action, the two buttons.
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store
      (after the first release: the store validator needs the GHCR image).
- [ ] Store field left out of the manifest: `keywords` (SMS, Vonage, Nexmo,
      text, notification, alert).

## Decisions

- Cover: official logo taken from the header of the Vonage developer site (https://developer.vonage.com/_nuxt/vonage-logo.BqMLbflE.svg, read 2026-12-09; main site blocked by Cloudflare, not bypassed; no readable brand rule forbidding it). Owner not readable: mention keeps "their respective owner".

- Version 0.1.0 set by hand (package.json, lock, manifest, `docker_image`)
  when leaving the template.
- Built on gladys-clicksend 0.1.1 (approved): queue, /data, cap, spare
  budget, pause, refusal marks, "may have left", fixed recipients. Calls are
  left out (the SMS API has none; Vonage voice needs an application and JWT).
- The SMS API (`POST https://rest.nexmo.com/sms/json`, form body) rather than
  the Messages API: only the key and the secret, no application, no JWT.
  Credentials in the `Authorization: Basic` header (documented for the SMS
  API), never in the body nor the URL; the Account API takes the same header.
- One request per recipient: a timeout leaves one SMS uncertain, not all, and
  the cap is counted SMS by SMS.
- Reading of a 2xx (Vonage answers 200 with a `status` per part): every part
  `0` = accepted; every part a status of STATUS_REFUSED (src/http.js, the
  statuses the troubleshooting guide documents as "not accepted": 1-4, 6-12,
  14, 15, 22, 23, 29, 32, 33) = not sent, slot given back; status 5
  ("Internal Error"), a status not in the guide, parts of which some are 0,
  an empty or unreadable answer = "may have left": counted, never sent again.
- HTTP: 401 = refused credentials (not sent), 429 = pause (not sent), a
  redirect = not sent; a 5xx and any other 4xx = "may have left" (no 4xx is
  documented for the SMS API, so none is a certain refusal). A 4xx body is
  never read.
- Status 1 (Throttled) pauses like a 429 (60 s, growing on repeat).
- The cap counts the parts the module computes, raised to the parts Vonage
  lists (`messages` length or `message-count`, 20 at most).
- The sender is required by Vonage: empty means "Gladys" (alphanumeric, 1 to
  11 letters, digits or spaces); a number is sent without its +.
- Numbers sent as digits only (E.164 without +), as the Vonage examples.
- `type=unicode` when the text leaves the GSM alphabet, else `type=text`;
  `client-ref=gladys` on every SMS.
- Refused credentials: two 8-bit salted fingerprints of key + secret (labels
  a and b); during a run, any change of key or secret lifts the refusal.
- A 401 of `/account/get-balance` is not a refusal for sending (secondary
  route); any other failure of it is told as is.
- The balance (`value`, a number in EUR) is shown with 2 decimals, left out
  when it does not read.
- /data unreadable, too slow, or a save that fails: a spare budget counted in
  memory, 2 SMS parts per rolling 24 hours (as gladys-clicksend r1).
- No `countries` (worldwide), so `gladys_version: ">=5.1.0"`.
- CI: `timeout-minutes: 30` on both jobs of `.github/workflows/ci.yml` (as
  gladys-clicksend).
- Official logo (rule of Louis 2026-12-05): none. https://www.vonage.com answers with a bot-protection page ("Just a moment..."), so its terms and brand rules are unreadable, and the readable developer portal (https://developer.vonage.com) has no legal page, no brand rules and no owner line. Rules that probably exist but cannot be read: no logo, notice says "their respective owner".

## To confirm

- [ ] Whether a multipart SMS answers one entry per part in `messages` (the
      module reads both that and `message-count`).
- [ ] Whether a 401, 403 or 429 ever comes from `/sms/json` (the guide shows
      only HTTP 200 with a status), and whether a 429 carries `Retry-After`.
- [ ] Whether status 5 ever comes with a message that left (kept "may have
      left" for safety).
- [ ] The maximum length Vonage accepts before status 12 (the module sends 10
      parts at most).
- [ ] How Vonage splits a text with a GSM extended character on a part
      boundary (one part more may be billed than `partsOf` computes; the cap
      is raised from the answer).

## Ideas

- Delivery receipts (needs an inbound webhook, Gladys Plus).
- A `communication` channel once the core lets a channel refuse the system
  messages.

## Next patch

- Review r1 minors (`_lots/lot27/reviews/vonage-r1.md`): `message-count` 3 with a single listed and refused part gives "not sent" (`src/http.js:223-243`), should be "may have left"; a 429/5xx from `/account/get-balance` sets the send pause (`src/app.js:748`, same as clicksend); the pause reason is taken from the first part only; add statuses 1 and 6 (billing not documented) to "To confirm".
- `test/realclock.test.js`: `budget: 55_000` at ×9600 leaves ~5.7 ms of real time, so under load the first send is refused "time" and the test crashes on `requests[0]` (seen in bird-sms r1 and clickatell r1). Give a real budget (e.g. `6 * 60 * 60_000`) and assert the sends happened before reading them. Test only, no effect on users.
