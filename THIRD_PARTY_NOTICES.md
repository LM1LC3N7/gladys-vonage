# Third-party notices

This integration is licensed under the Apache License 2.0 (see `LICENSE`). Its
code is its own: no third-party code is copied or ported.

## Vonage SMS API and Account API

At run time the integration calls the Vonage SMS API (ex-Nexmo),
`https://rest.nexmo.com/sms/json`, to send an SMS, and the Vonage Account API,
`https://rest.nexmo.com/account/get-balance`, to read the balance, with the API
key and secret of the user's own Vonage account. The request and answer formats
and the list of message statuses come from the public Vonage documentation
(`https://developer.vonage.com/en/api/sms`,
`https://developer.vonage.com/en/messaging/sms/guides/troubleshooting-sms` and
`https://developer.vonage.com/en/api/account`), read on 2026-12-03; nothing of it
is shipped in this repository nor in the Docker image. Using the API is subject
to the Vonage terms of the user's account. "Vonage" and "Nexmo" are names of
their owner, used here only to say which service is called.

## Runtime dependency

- `@gladysassistant/integration-sdk` (Apache-2.0), the Gladys SDK.

## Trademarks

Vonage and its logo are trademarks of their respective owner. This integration is unofficial and is not affiliated with, endorsed or sponsored by Vonage.
