# Secrets

The secret files are kept in `private/secrets/`, encrypted with [age](https://age-encryption.org)
and committed to the private repository `berta-co/private`, cloned into `private/`. `scripts/secrets.ts` is the only tool needed.

| `private/secrets/` file | Local file | What it holds |
| --- | --- | --- |
| `env.age` | `.env` | Database, cookies, worker, Cloudflare/R2, Spaces, Google OAuth, Resend, Dodo, Discord, daily.dev, Facebook |
| `firebase.json.age` | `firebase.json` | Firebase (Google Cloud) service account key |
| `search-console.json.age` | `~/.config/berta/search-console.json` | Search Console service account key |
| `youtube-client.json.age` | `~/.config/youtube-manager/client.json` | YouTube OAuth client |
| `youtube-token.json.age` | `~/.config/youtube-manager/token.json` | YouTube sign-in (refresh token) |
| `reviewer-password.txt.age` | `~/berta-reviewer-password.txt` | Reviewer account password |

`private/secrets/recipient.txt` is the public key. The private key is not in the repository:
it is on your computer, in `~/.config/berta/age.txt`, and in Bitwarden (the secure note `berta-age-key`).

## Commands

Run `bun scripts/secrets.ts <command>`:

- `init`: once. Creates the keys and saves the files. Then store the private key in Bitwarden.
- `save`: after changing a secret, then commit and push in `private/`. Needs no input.
- `check`: says which local files differ from the saved copies.
- `restore`: creates the files that are missing. It never overwrites one; to take
  the saved copy, move the local file away first.

A new secret file goes in `SECRETS` in `scripts/secrets.ts` and in the table above.

`bun scripts/youtube-auth.ts` signs in to the YouTube channel again and rewrites
`token.json` (run `save` after it).

## New computer

1. Install Bun, clone the repository, clone `berta-co/private` into `private/`, `bun install`.
2. In your own terminal: `bun scripts/secrets.ts restore`, then paste the private key from the Bitwarden note.

## Keep in mind

- **The private key is the only way back.** Without the copy in Bitwarden or
  `age.txt`, the saved secrets are lost.
- Old versions stay in git history. If the key leaks, replace the secrets themselves
  at each service; a new key does not protect old commits.
- Production secrets live in the DigitalOcean app settings and cannot be read back
  there. When one changes, put it in `.env` too. `FCM_SERVICE_ACCOUNT` is not in
  `.env`; its source is a Firebase service account key.
