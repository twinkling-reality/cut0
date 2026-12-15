# Enrol and manage passkeys

A passkey signs every owner action once one is enrolled. Until then, owner actions carry the
owner's session alone. See [The owner, agents and privacy](../explanation/security.md) for what
each proof covers.

All of these routes are on the board's origin (`http://localhost:<port>`) and need the owner's
session. Each passkey action below that says "sign" goes through `POST /api/owner/begin` and
`POST /api/owner/finish`, with the passkey's assertion; see [HTTP API](../reference/http-api.md).

## Enrol the first passkey

1. `POST /api/owner/passkey/begin` returns the options for `navigator.credentials.create`.
2. `POST /api/owner/passkey/finish` takes the result.

This works only from the board page with the owner's session, and only while no passkey is
enrolled. The reply holds the credential's fingerprint (SHA-256 over its id and public key, 32 hex
digits) and ten recovery codes. Both are shown this once: the board's list of passkeys
(`GET /api/board/passkeys`) never shows them, and the log keeps the codes as salted SHA-256
hashes. Keep both somewhere safe, such as a password manager.

From then on every owner action needs the passkey's signature. Without it, or with one that does
not verify, nothing is written (401).

## Add a second passkey

For example in another browser, whose passkeys the first cannot reach:

1. Sign the owner action `{"op": "passkey", "action": "authorise"}` with an enrolled passkey. The
   reply holds a ticket, valid once, for ten minutes.
2. In the other browser, send the ticket to `/api/owner/passkey/begin` as `ticket`, then finish
   there.

## Recover when every passkey is lost

Send a recovery code to `/api/owner/passkey/begin` as `code`, then finish. The new passkey replaces
every earlier one, and the reply holds ten new codes; the earlier codes stop working. Each code
works once. After ten wrong tickets or codes, no more are taken until the daemon restarts. The
board shows the recovery as a passkey event.

## Make new recovery codes

Sign `{"op": "passkey", "action": "codes"}`. The earlier codes stop working.

## Remove a passkey

Sign `{"op": "passkey", "action": "remove", "credential": "<id>"}` with any enrolled passkey. The
last one is never removed; replace it with a recovery code instead.

## Verify the log later

```sh
node bin/cut0.mjs passkeys verify --data ../cut0-data --pin "<fingerprint>"
```

This reads the database alone; the daemon need not run. It checks every owner event after the
first passkey: signed by a passkey enrolled at that point, over exactly the events stored, with
counters that rise; and each passkey after the first allowed by a signed ticket or a recovery
code. With a `--pin` for each fingerprint you kept, it also says whether every passkey in the log
is one of yours, which a log rewritten with someone else's keys cannot match. It never prints a
fingerprint.
