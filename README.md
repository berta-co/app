# Berta

Schedule WhatsApp messages, such as yearly birthday greetings. The hosted service is at [berta.co](https://berta.co).

Berta uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial WhatsApp client. It is not affiliated
with WhatsApp or Meta.

## Development

Needs [Bun](https://bun.com) and the PostgreSQL server binaries.

```bash
bun install
bun test
bun run typecheck
bun run dev
```

The database is set by `PG_HOST`, `PG_USER` and `PG_PASSWORD` in `.env`; its schema is `db.sql`. Service ids are in
`config.ts`: replace them with your own.

## Live dashboard updates (Firebase Cloud Messaging)

The dashboard refreshes itself through silent FCM web pushes. One-time setup in the Firebase console:

1. Create a project and enable Cloud Messaging (V1). The web app config and the sender id go in `config.firebase`.
2. Project settings → Cloud Messaging → Web Push certificates: generate a key pair and put the public key in `config.firebase.vapidKey`.
3. Project settings → Service accounts → Generate new private key. Put the whole JSON on one line in `.env` as `FCM_SERVICE_ACCOUNT` (secret; never commit it). Without it the server simply sends nothing.

Each browser opts in with the "Live updates" button in the dashboard sidebar.

## License

[AGPL-3.0](LICENSE)
