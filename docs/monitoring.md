# Monitoring

What notices that berta.co is broken, also when the process that broke cannot say so. Discord alerts (`src/discord.ts`)
come from inside the app; everything here watches from outside.

| Watches | How | Tells you |
|---|---|---|
| A process that stopped answering | `/healthz` on both components: DigitalOcean restarts it (`app.yml`, `liveness_health_check`) | Restart-count alert |
| A release that does not start | `health_check`: traffic stays on the old one | Deployment-failed email |
| Memory, CPU, restarts, domains | `app.yml` `alerts` | DigitalOcean email |
| Site, database, sending falling behind | An uptime check on `https://berta.co/healthz/deep` | The checker |
| Messages no longer being planned or queued | Heartbeat to `HEARTBEAT_URL` after each good run of the send job | The heartbeat service |
| A worker that is alive but no longer sends | The same uptime check: `overdue_messages` | The checker |
| A job that fails | The job reports it to Discord (`src/job.ts`) | Discord |

The heartbeat does not prove that the worker sends, so keep the uptime check on. A job killed before it can report (out
of memory) is silent, except the send job.

`/healthz` says only that the process answers. It never asks the database, so a database outage does not restart
anything. `/healthz/deep` answers `200 {"ok":true}`, or `503` with `problem`: `database` (failing, or slower than 4 s) or
`overdue_messages`: no `sent` or `failed` result has been written since a run was due that either is still pending and more
than 15 minutes late, or was recorded `missed` in the last 24 hours (the planner records that after 1 hour, so the check
stays red after a worker's death until something is sent again). A worker that is only behind, or one device that cannot
connect, does not count while others are sending. In a quiet period one device that cannot connect can therefore turn the
check red, for up to 24 hours or until another message is sent or fails. The answer is reused for 10 seconds.

## Turning it on

Do these after the code is deployed.

### 1. Applying app.yml

A push to `main` builds the code but does **not** apply `app.yml`. **Never apply `app.yml` as it is:** the repository
is public, so it has no secret values and no admin address, and applying it would erase them. Edit the live spec
instead, copying your change from `app.yml`:

```sh
doctl apps list
doctl apps spec get <app-id> > /tmp/live.yml
# edit /tmp/live.yml
doctl apps spec validate /tmp/live.yml
doctl apps update <app-id> --spec /tmp/live.yml
rm /tmp/live.yml
```

The alerts go to the account's email; check the addresses under the app's Settings → Alert Policies.

### 2. Uptime check (first one free, then $1 a month)

DigitalOcean → Monitoring → Uptime → Create check: URL `https://berta.co/healthz/deep`, with an alert for **down** after
2 or 3 minutes (email, and Slack if wanted), and one for the SSL certificate expiring.

### 3. Heartbeat (healthchecks.io, free)

1. Create a check: period **15 minutes**, grace **20 minutes**. Add email and a phone notification.
2. In DigitalOcean, add to the **send** job a secret runtime variable `HEARTBEAT_URL` with the check's ping URL
   (`https://hc-ping.com/…`). Keep it out of the local `.env`, or a local run would keep the check green.
3. `doctl apps spec get` shows the variable encrypted: copy it into `app.yml` under the send job's `envs`, so that applying
   the file later does not remove it.

Check it: the check turns green within 15 minutes.

## When an alert arrives

| Alert | First look |
|---|---|
| Heartbeat missing | `doctl apps logs <app-id> send`: the job's error, or no runs at all. The worker down also fails it when something is due |
| `overdue_messages` | Worker logs (no "holding the send lock" line: restart it) and the send job's; `/admin` (late queue). A number whose result cannot be written sends nothing more until it can: look for "cannot record" in Discord. Runs more than 1 hour late are recorded as missed, and keep the check red for 24 hours unless a message is sent or fails; if the worker is fine, look at whose runs were missed (a device that cannot connect) |
| `database` | The cluster's status in DigitalOcean, its disk and connections |
| Restart count | `doctl apps logs <app-id> <component> --type=run_restarted` |
| Discord "cannot get the send lock" | A second worker, or one run by hand against the live database; stop it |
| Memory over 80 % | Sessions are the likely cause (`MAX_SESSIONS`); restarting frees them |
