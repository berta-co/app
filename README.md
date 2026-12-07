# Berta

Schedule WhatsApp messages, such as yearly birthday greetings. The hosted service is at [berta.co](https://berta.co).

Berta uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial WhatsApp client. It is not affiliated
with WhatsApp or Meta.

## What's inside

| Folder | Holds |
| --- | --- |
| `src/` | Web app (Hono), dashboard, API, MCP server |
| `worker/` | WhatsApp pairing and sending (Baileys) |
| `job/` | Scheduled jobs |
| `db.sql` | PostgreSQL schema |
| `docs/` | How the parts work |

## Development

Needs [Bun](https://bun.com) and the PostgreSQL server binaries.

```bash
bun install
bun test         # starts its own throwaway PostgreSQL
bun run typecheck
```

## Running your own copy

There is no one-step installer: Berta is written for its hosted setup, so expect to change a few things.

1. Create a PostgreSQL database and load `db.sql`. The app connects over TLS, to the port and database name in
   `config.pg` (`config.ts`).
2. Replace the service ids in `config.ts` (Google sign-in, R2, Dodo, Firebase, PostHog, Meta) with your own.
3. Replace `berta.co`: the production origin is in `src/origin.ts`, the email sender in `src/email.ts`.
4. Set the secrets in `.env`:

   | Variable | For |
   | --- | --- |
   | `PG_HOST`, `PG_USER`, `PG_PASSWORD` | Database |
   | `COOKIE_SECRET` | Login sessions |
   | `GOOGLE_CLIENT_SECRET` | Google sign-in |
   | `WORKER_SECRET`, `WORKER_URL` | Web and jobs talking to the worker |
   | `R2_ACCESS_KEY_ID`, `R2_SECRET` | Message images |
   | `RESEND_API_KEY` | Emails |
   | `DODO_API_KEY_TEST`, `DODO_WEBHOOK_SECRET` | Payments |

5. Run the web app with `bun run dev` and the worker with `bun worker/wa.ts` (one instance only). Messages are sent
   only when `job/send.ts` runs; `app.yml` shows how production runs it and the other jobs.

## Live dashboard updates (Firebase Cloud Messaging)

The dashboard refreshes itself through silent FCM web pushes. One-time setup in the Firebase console:

1. Create a project and enable Cloud Messaging (V1). The web app config and the sender id go in `config.firebase`.
2. Project settings → Cloud Messaging → Web Push certificates: generate a key pair and put the public key in `config.firebase.vapidKey`.
3. Project settings → Service accounts → Generate new private key. Put the whole JSON on one line in `.env` as `FCM_SERVICE_ACCOUNT` (secret; never commit it). Without it the server simply sends nothing.

Each browser opts in with the "Live updates" button in the dashboard sidebar.

## Security

Please report a vulnerability privately to gilad@berta.co, not in a public issue.

## License

[AGPL-3.0](LICENSE). If you run a modified version as a service, you must offer its users your source code.
