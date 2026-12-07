# WA worker

A 24/7 Bun process wrapping Baileys (`bun worker/wa.ts`). It pairs devices, keeps the queue of runs, sends them and records the results; what a run is and when it is sent is specified in [`scheduling.md`](scheduling.md). It runs no periodic job and sends no email: those are scheduled jobs (`job/`, `app.yml`). The web app and the send job are the only clients of its private API. The numbers named here are constants in `src/limits.ts` ([`limits.md`](limits.md)).

## Responsibilities / non-goals

| Does | Does not |
|---|---|
| Pair a new device (QR over WebSocket, or a link code over the private API) | Plan on a timer (the send job does; the worker plans only a device's schedules right after pairing it) |
| Hold at most `MAX_SESSIONS` live Baileys sockets, LRU-evict | Run jobs or send email |
| Queue runs in memory, check each (`src/should-send.ts`), build its message, send it, record the result | Send a message again once it was handed to WhatsApp |
| Persist creds + signal keys in Postgres | Create or delete devices (the web app does) |
| Verify every private request's signature, and the session cookie of a pairing | Log users in |

## Topology

```
 web app, send job ──HTTP (signed, private port 3001)──► WA worker ──► WhatsApp
 browser ───────────WS /wa/pair (session cookie, port 3000)──► │
                                                               ▼
                                                          PostgreSQL
```

The platform routes `/wa/pair`, and nothing else, from the public internet to the worker (`app.yml`). Port 3001 is reachable only from the app's other components (`WORKER_URL`).

Single worker instance. Sessions are stateful sockets and a WhatsApp account must not have two live sockets for the same device, so the worker is **not horizontally scaled**; one instance, restart-tolerant, is the model.

During a deploy two instances run, and only the one holding the send lock (`worker/leader.ts`, a Postgres advisory lock on its own connection) sends. A new instance answers its health checks at once and waits for the lock. On `SIGTERM` (or `SIGINT`) the old one starts no new send, finishes and records those in progress (up to `SHUTDOWN_DRAIN_MS`), saves the keys, closes the connections and releases the lock (`worker/sending.ts`), then exits; a second signal exits at once. The new one then loads the pending runs. A worker that loses the lock stops sending.

## Private API (port 3001)

Two signed routes; anything else is 404.

### `POST /v1/enqueue`

```json
{ "messages": [{ "run_id": 12, "device_id": 3, "at": "2026-12-01T09:00:00.000Z" }] }
```

Queues runs in memory (`worker/run-queue.ts`) and answers `{ "accepted": n, "duplicates": n, "rejected": n }`; 401 on a bad signature or a body over `WORKER_MAX_BODY`, 400 if the body is not a list of at most `WORKER_MAX_MESSAGES`, 503 `shutting_down` while stopping. Runs are checked one by one (`worker/enqueue.ts`): a bad one is rejected and reported, the others are accepted. A worker still waiting for the send lock accepts them and holds them. Called by the app after a write (`src/dispatch.ts`) and by the send job.

- One entry per `run_id`: pushing it again replaces the waiting one; while that run is being processed the push is ignored.
- One run at a time per device, oldest first, `SEND_GAP_MS` apart; at most `MAX_SESSIONS` devices at once.
- Besides these pushes, the queue is filled after pairing a device, and with every pending run each time the worker gets the send lock. The database is the truth: what the queue loses, the planner pushes again.

When a run's time comes (`worker/process-run.ts`): `shouldSend`, `resolve` the message as it is now, fetch its image, connect, send, `recordResult` (`src/runs.ts`, into `sent`). An error before sending that may pass (database, image store, connecting) records nothing, so the run stays pending until it is 1 hour late; one that never will (unpaired device, missing image), a rejection or no acknowledgement (`send_timeout`) is recorded as failed. A result that cannot be written is written again until it is, and the message is not sent again meanwhile.

### `POST /v1/test`

`worker/test-send.ts` sends `{ device_id, to, message, media? }` at once: the web app's device test and template test. `media` is a bucket object key, sent as the image captioned by `message`. Nothing is queued or recorded; one per device per `TEST_COOLDOWN_MS` (a failed one does not count). Answers `{ "ok": true }`, or `{ "error": code }`: 400 `bad request`, 401 `unauthorized`, 429 `too_soon`, 503 `session_unavailable` while stopping or without the send lock, 409 `device_unpaired`, 502 for any other failure. A worker older than `media` ignores it, so deploy `web` and `worker` together.

## Public server (port 3000)

### `GET /healthz`

Answers `ok`: the process runs (the platform's health and liveness checks, `docs/monitoring.md`). Not routed publicly, where `/healthz` is the web app's.

### `GET /wa/pair?device_id=12` (WebSocket upgrade)

Refused before the upgrade, in this order: 403 for another site's `Origin`, 401 without a valid signed `session` cookie (`COOKIE_SECRET`), 400 for a bad `device_id`, 403 `waitlist` for a waitlisted user, 404 if the device is not this user's, 409 if it is already paired, 429 if no pairing may start (`worker/pairing-slots.ts`: one at a time and `PAIR_ATTEMPTS_PER_HOUR` per user, `MAX_PAIRINGS` in all, with a Discord alert when all are taken).

Messages from the worker (JSON); it then closes the socket. What the client sends is ignored.

```json
{ "type": "qr",     "qr": "2@..." }
{ "type": "paired", "device_id": 12, "phone_number": "972501234567" }
{ "type": "error",  "code": "timeout" | "logged_out" | "duplicate" | "internal" }
```

Flow:
1. `resetDevice(device_id)`: fresh creds, the device's `signal` rows wiped, `paired = false`. A Baileys socket is opened on that auth state.
2. Each new QR is forwarded as it comes; the browser draws it.
3. After the scan WhatsApp closes the socket, usually with `restartRequired`: the worker reconnects at once with the saved creds. Once the phone linked, any close but `loggedOut` is followed by a reconnect (`PAIR_RECONNECTS`).
4. On `open`: the keys are flushed, `phone_number`, `paired` and `paired_at` saved, the dashboard pinged, the device's schedules planned and its pending runs queued, `paired` sent. The pairing socket is then closed; a send connects again.
5. A phone number already on another device of this user (unique violation) answers `duplicate`, and the device stays unpaired.
6. A client that leaves, or `PAIR_TIMEOUT_MS` (counted again from the reconnect of step 3), ends the attempt. The device row stays, unpaired.

### `POST /v1/pair` and `/v1/pair/status`

Pairing by link code, for the MCP tools (`worker/code-pairing.ts`). Like `/v1/test` they answer 503 `session_unavailable` while stopping or without the send lock.

`/v1/pair` takes `{ "user_id": 3, "device_id": 12, "phone": "972501234567" }` and answers `{ "code": "ABCD1234", "expires_in": 120 }`. Errors `{ "error": code }`: 400 `bad request`, 403 `waitlist`, 404 `not_found`, 409 `already_paired`, 429 `number_limit` (`PAIR_CODES_PER_NUMBER_PER_HOUR`) | `busy` (a QR pairing is open) | `rate` | `full`, 502 `pairing_failed`. A new request replaces the user's pending code attempt; a refused one leaves it.

The flow is the QR one (`worker/pair-socket.ts`), except that on the first QR the worker calls Baileys `requestPairingCode(phone)` and answers with the code. The socket then stays open until the user enters it, or `PAIR_TIMEOUT_MS`.

`/v1/pair/status` takes `{ "device_id": 12 }` and answers `{ "status": "waiting" }`, `{ "status": "failed", "code": "timeout" | "logged_out" | "duplicate" | "internal" }` or `{ "status": "none" }` (no attempt, or it paired: the database says so). Kept in memory, so a restart answers `none`; a QR pairing of the device clears it.

## Auth: signed requests

Shared secret `WORKER_SECRET` (env; required in production, a fixed fallback in dev and tests). HMAC-SHA256 (`src/worker-auth.ts`). Headers:

```
x-wa-timestamp: <unix seconds>
x-wa-nonce:     <random 16 bytes, hex>
x-wa-signature: hex( HMAC(secret, "v1\n" + METHOD + "\n" + path_and_query + "\n" + timestamp + "\n" + nonce + "\n" + sha256hex(body)) )
```

The worker checks the headers' form, that the timestamp is within `SIGNATURE_WINDOW_S` of its clock, the signature (constant-time), and that the nonce was not seen in the last `SIGNATURE_NONCE_TTL_MS` (in memory). A restart forgets the nonces; a replayed `/v1/enqueue` is harmless.

Key rotation: the worker accepts `WORKER_SECRET` and the optional `WORKER_SECRET_PREV`; clients sign with `WORKER_SECRET`.

The requests are plain HTTP on the internal network. There is no rate limit besides the body cap and the test cooldown. A signature proves that a request came from our web app or send job; it does not prove who owns a `device_id`: that check is the caller's, since only the caller knows users.

## Session pool

`worker/sessions.ts`, at most `MAX_SESSIONS` Baileys sockets, one per device, opened when a send needs one (roughly 30 to 60 MB each, an estimate).

- Every socket (pairing too) announces the current WhatsApp Web version, asked from `web.whatsapp.com/sw.js` at start and every `WA_VERSION_REFRESH_MS` (`worker/wa-version.ts`): WhatsApp refuses an old one with 405, which stops all sending and pairing.
- Sends that arrive together share one connection attempt. A socket that does not open within `CONNECT_TIMEOUT_MS` is closed and forgotten; loading the keys has the same timeout.
- A full pool closes the least recently used socket that is neither connecting nor sending (a local close, not a logout: the device stays paired). If there is none, the attempt fails with `busy` and the run stays pending.
- There is no idle timeout, backoff or eager reconnect: a connection that drops is removed from the pool, and the next send opens a new one.
- A send succeeds only when WhatsApp's acknowledgement arrives. An error answer is `rejected`; no answer within `SEND_TIMEOUT_MS`, or a connection that closes first, is `send_timeout`. Both are recorded as failed and never sent again. An image is sent as a JPEG with the text as caption.
- Sent messages are kept in `wa_messages` for `SENT_KEEP_MS` for resend requests (`worker/sent-messages.ts`).
- A logged-out device (WhatsApp closes with `loggedOut`) is marked unpaired and the email to its owner recorded, once (`src/device-alerts.ts`).

### Auth state storage (Postgres)

`worker/authstate.ts`: `devices.creds` is read when a session is created and written on every `creds.update`; Signal keys are rows of `signal`, read through Baileys' `makeCacheableSignalKeyStore`, and written in one transaction per change (`null` deletes). A device's writes run one after the other, so they cannot reorder; a shutdown waits for them.

## Database

The worker's pool has a server-side `statement_timeout` (`WORKER_STATEMENT_TIMEOUT_MS`, set in `worker/wa.ts` through `setStatementTimeout` in `db.ts`), so a slow query or a long lock wait fails like any database error instead of holding a device's queue. The web app, the jobs and migrations have none. The send lock's connection has none either: it only tries the lock without waiting, and gives each query `LEADER_QUERY_TIMEOUT_MS` itself. The server cannot help with a connection that went dead (the network drops it silently): a query on one may stay unanswered until the operating system gives the connection up, or until a restart.

## Restarts

What matters is in Postgres (runs, results, creds, keys). A restart loses the queue, the sockets, the pairing attempt counts, the test cooldowns and the seen nonces.

- **Start**: both servers listen at once; no session is opened in advance. Once the worker holds the send lock it queues the pending runs.
- **Hard crash during a send**: a message sent but not yet recorded is still pending, so it is sent again (an accepted risk, `scheduling.md`).
- **Deploy overlap**: the send lock (see Topology). Runs whose pushes are refused meanwhile stay pending.
- Uncaught exceptions and unhandled rejections are logged and reported to Discord; the process goes on. The platform restarts one that exits or stops answering.

## Config / env

`config.ts` (not secret): `wa.wsPort`, `wa.apiPort`, the database. Secrets in the environment: `PG_PASSWORD`, `COOKIE_SECRET`, `WORKER_SECRET`, `WORKER_SECRET_PREV` (optional), and what images, pushes and alerts need (`R2_ACCESS_KEY_ID`, `R2_SECRET`, `FCM_SERVICE_ACCOUNT`, `DISCORD_WEBHOOK_URL`).
