# Limits

Every limit of the app. The values are constants in [`src/limits.ts`](../src/limits.ts) (change them there and update this file);
the per-user ones are enforced against the database by [`src/quota.ts`](../src/quota.ts).

How a broken limit shows up:

- **400**: invalid input. The web UI shows its own translated message; MCP returns a tool error with the reason. In batch adds the bad row is reported in `invalid` and the others are created.
- **429**: a quota (`LimitError`) or a rate limit. MCP returns a tool error.

## Account quotas

| Limit | Value | Constant | When reached |
|---|---|---|---|
| Contacts | 50 | `BASE.contacts` | 429; a batch that doesn't fit adds nothing and says how many fit |
| WhatsApp groups (imported) | 10 | `BASE.groups` | 429; adding one already imported (which updates it) is always allowed |
| Templates | 5 | `BASE.templates` | 429 (the welcome template of a new account is created regardless, and counts) |
| Devices | 2 | `BASE.devices` | 429; paired or not. `ADDON.devices` (+1) per add-on; users already over keep their devices |
| Schedules (not completed; contacts' and groups' together) | 50 | `BASE.schedules` | 429; a batch that doesn't fit adds nothing. Changing the start or rule of a completed schedule reactivates it and is checked too (renaming it does not reactivate) |
| Messages in any 24 hours (all devices together) | 50 | `BASE.daily_messages`, `DAILY_WINDOW_MS` | `send_message` gets 429. A due message is recorded as failed and not sent later; its schedule stays active, no credit is used. Devices sending at once may pass it slightly. The device test message is not counted |
| Add-on (one-time $9.90, repeatable) | +50 contacts, +5 groups, +5 templates, +50 schedules, +1 device or +20 messages per 24 hours | `ADDON` | |
| Free credits (once per Google account) | 42 | `FREE_CREDITS` | |
| Referral reward | 10 credits per referred friend who pairs a first device; unlimited friends; the referrer must have sent a message when the friend signs up | `REFERRAL_CREDITS` | Gift credits (`CreditSource.referral`). The link is remembered for 30 days (`REFERRAL_COOKIE_DAYS`); the tab and `get_referral` list the newest 100 (`REFERRALS_LISTED`) |
| Credits | 1 per sent message, never expire, failed and missed messages are free | | `send_message` gets 429. A due message is recorded as failed and all schedules are paused, also right after a send uses the last credit; the user resumes them after adding credits. A small overdraft is possible |
| Low-credit warning | 10 or fewer | `LOW_CREDITS` | Red status bar and menu dot |
| Runway estimate window | 30 days | `RUNWAY_WINDOW_DAYS` | |
| Runway alert emails | 30, 7 and 2 days before running out | `RUNWAY_ALERT_DAYS` | |
| Fetching a device's groups from WhatsApp (`get_groups`, the dashboard's import) | 1 credit per fetch that works | `GROUPS_FETCH_CREDITS` | 429 without a credit; a fetch that uses the last one pauses all schedules |
| Public feedback per user | 10 at a time | `FEEDBACK_PER_USER` | 429; deleting one frees a slot |

There is no monthly message limit.

The admin panel (`/admin`) can set any user's contacts, groups, templates, schedules, devices and 24 hour message limit, above or below these values (`limit_adjustments`; later purchases add to it).

## Admin panel

| Limit | Value | Constant | When reached |
|---|---|---|---|
| A user's limit | 0 to 100,000 | `ADMIN_LIMIT_MAX` | The form is not saved |
| Credits in one gift | 1 to 100,000 | `ADMIN_GRANT_MAX` | The form is not saved |
| Gift note | 200 characters | `ADMIN_NOTE_MAX` | The form is not saved |
| Max active users | 0 to 1,000,000 | `ADMIN_ACTIVE_USERS_MAX` | The form is not saved |
| Late pending run | due more than 15 minutes ago, without a result | `ADMIN_QUEUE_LATE_MS` | Makes `/healthz/deep` check for a stuck queue |
| Visit rows kept (admin funnel) | 90 days | `VISITS_KEPT_DAYS` | Older rows are deleted |

## Waitlist

A new account is active while fewer users are active than the limit; otherwise it waits (`src/waitlist.ts`).

| Limit | Value | Constant | When reached |
|---|---|---|---|
| Active users | in the database: `waitlist.max_active_users` (seeded 10) | `bun scripts/max-users.ts [N]` | New accounts wait; the dashboard, API and MCP answer `waitlist` |
| Invitations | daily at 10:00 Asia/Jerusalem (`app.yml`); at most one per free spot per run and one per user | | Earliest signup first; a user who found every spot taken is invited again |
| An unfinished invitation claim expires | 1 h | `INVITE_CLAIM_MS` | A later run sends it |
| Pause between invitation emails | 600 ms | `INVITE_EMAIL_PAUSE_MS` | |

## Onboarding reminder emails

Sent by `job/reminders.ts`, once per user and step, only to users who have not unsubscribed.

| Limit | Value | Constant | Notes |
|---|---|---|---|
| Delay after the previous step | 1 day (pair, contacts, schedule, questionnaire, test), 7 days (app), 2 days after the first sent message (referral) | `REMINDER_DELAY_DAYS` | |
| How long a due reminder stays due | 7 days; 30 days for the referral one | `REMINDER_WINDOW_DAYS`, `REFERRAL_EMAIL_WINDOW_DAYS` | Older accounts and long outages get nothing |
| Tries per reminder | 3, at least 30 min apart | `REMINDER_TRIES`, `REMINDER_RETRY_MS` | |
| Check for due reminders | every hour | `app.yml` | |
| Highest daily email limit the admin can type | 100,000 | `EMAIL_DAILY_MAX` | The limits themselves are set on `/admin` (`email_limits`, none by default, 0 for the phone email) |
| Emails per Resend batch call, and pause between calls | 100, 600 ms | `EMAIL_BATCH_MAX`, `EMAIL_BATCH_PAUSE_MS` | Reminders and survey invitations are sent in batches (`sendEmails`); a refused batch is retried one email at a time |
| How long an address that bounced gets no reminder, survey or waitlist invitation | 30 days | `BOUNCE_HOLD_DAYS` | Read from Resend's list of sent emails at each run (`src/bounces.ts`); account and event emails still go |
| Reading that list: pause between pages of 100, most pages | 600 ms, 100 | `BOUNCE_PAGE_PAUSE_MS`, `BOUNCE_MAX_PAGES` | |

## Text

Lengths are JavaScript string lengths (UTF-16 units): Latin (accented ones included) and Hebrew letters count 1, most emoji 2 or more. API input is trimmed before it is counted.

| Text | Max | Constant | Notes |
|---|---|---|---|
| Message (`send_message`) | 1024 | `MESSAGE_MAX` | Literal text. 400 |
| Template body | 1024 **with the longest names filled in** | `MESSAGE_MAX` | See below. 400 |
| Contact first name / last name | 64 each | `CONTACT_NAME_MAX` | 400; the Google import cuts longer names |
| Template name | 64 | `TEMPLATE_NAME_MAX` | 400 |
| Schedule title | 64 | `SCHEDULE_TITLE_MAX` | 400 |
| Device name | 32 | `DEVICE_NAME_MAX` | 400; also a `CHECK` in `db.sql` |
| Feedback | 2000 | `FEEDBACK_MAX` | 400; also a `CHECK` in `db.sql` |
| Survey invitation emails | due 3 days (per survey) after activation, sent within 14 days of that, one per user every 14 days | `SURVEY_INVITE_WINDOW_DAYS`, `SURVEY_INVITE_GAP_DAYS` | later ones are never sent |
| Survey free-text answer (and "other" text) | 1000 | `SURVEY_ANSWER_MAX` | the answers are rejected and the form is shown again |
| RRULE | 500 | `RRULE_MAX` | 400 |
| Time zone name | 64 | `TIMEZONE_MAX` | Must be an IANA name |
| Phone number | 8 to 15 digits | `PHONE_DIGITS` | With country code; spaces, dashes, dots, parentheses and a leading `+` are ignored |
| Push token | 4096 | `PUSH_TOKEN_MAX` | |
| Test message (device or template, internal) | 2000 | `TEST_MESSAGE_MAX` | Checked by the worker |

### Message footer

Until the user's first purchase (credits or an add-on; free and gifted credits do not count, refunded payments no longer count), every sent message ends with an empty line and `berta.co` (`src/footer.ts`). It is added when the message is sent, **on top of** the 1024 characters, so a sent message can be 10 characters longer. The Devices tab's test message has no footer.

### Templates and placeholders

A template is checked when it is saved, so that no contact can make it too long when it is sent. Each placeholder counts as the longest possible value (`maxRenderedLength` in `src/template.ts`):

| Placeholder | Counts as |
|---|---|
| `{{first_name}}` | 64 |
| `{{full_name}}` | 129 (first and last name, plus a space) |

So `Happy birthday {{first_name}}!` counts as 80, and a template with one `{{first_name}}` has room for 960 other characters. The Templates tab shows this count under the message.

Templates saved before this limit (up to 4000 characters) and messages already queued are still sent unchanged. Such a template has to be shortened the next time it is edited, even to rename it.

## Images

One image per template, and one per one-time message.

| Limit | Value | Constant | Notes |
|---|---|---|---|
| File size | 1 MB | `IMAGE_MAX_BYTES` | 400 (413 on the upload URL) |
| Width and height | 1024 px | `IMAGE_MAX_SIDE` | The dashboard shrinks larger pictures before uploading (`src/client/fit-image.ts`); the server, API and MCP reject, never resize |
| Format | JPEG, PNG, WebP or AVIF | `src/media.ts` | Stored as AVIF (a plain 8-bit AVIF without metadata as uploaded, anything else re-encoded), sent as JPEG |
| Base64 input | 1,400,000 characters | `IMAGE_BASE64_MAX` | |
| `image_id` | 500 characters | `IMAGE_ID_MAX` | |
| Upload URL lifetime | 10 min | `UPLOAD_TTL_S` | |
| Uploaded image waiting for `send_message` | 30 min | `IMAGE_ID_TTL_S` | Must stay below the sweeper's minimum age |

## WhatsApp groups

| Limit | Value | Constant | Notes |
|---|---|---|---|
| Between two fetches of a device's groups | 30 s | `GROUPS_COOLDOWN_MS` | 429; a failed fetch does not count; kept in worker memory |
| Waiting for the worker: the list / a picture | 45 s / 10 s | `GROUPS_TIMEOUT_MS`, `GROUP_ICON_TIMEOUT_MS` | The picture timeout also covers its download |
| A fetched group can be added for | 1 h | `GROUP_TOKEN_TTL_S` | Its signed `token`, at most `GROUP_TOKEN_MAX` (1000) characters |
| Group name | 64 | `CONTACT_NAME_MAX` | WhatsApp's name, cut |
| Group picture | download at most 1 MB, kept as a 96 px AVIF | `GROUP_ICON_MAX_BYTES`, `GROUP_ICON_SIDE` | In the database, not the media bucket |

## Requests and lists

| Limit | Value | Constant |
|---|---|---|
| Web request body | 2,000,000 bytes (413 before any handler; set on `Bun.serve` in `src/web-server.ts`) | `REQUEST_MAX_BYTES` |
| Contacts or schedules per batch call | 100 | `BATCH_MAX` |
| Usage history page size / highest page | 20 / 100,000 | `USAGE_PAGE_SIZE` / `USAGE_PAGE_MAX` |
| Past messages on the Analytics tab | 10 | `ANALYTICS_LOG_SIZE` |
| Days counted by the Analytics tab and the admin panel | 30 | `ANALYTICS_DAYS` |
| Opted-out recipients listed (all are counted) | 50 | `OPT_OUTS_LISTED` |
| Purchase history entries | 20 | `CREDIT_PACKS_LISTED` |
| Preview cards (Queue and Scheduling tabs), per scroll | 10 | `QUEUE_PAGE_SIZE` |
| Google contacts import | 10 pages of 1000 | `GOOGLE_IMPORT_MAX_PAGES`, `GOOGLE_IMPORT_PAGE_SIZE` |

## Scheduling

| Limit | Value | Where |
|---|---|---|
| Most frequent repetition | hourly | `src/rrule.ts` |
| RRULE parts | FREQ, INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, WKST; anything else is rejected | `src/rrule.ts` |
| Next date search | 20 000 examined days (about 55 years of a daily rule; with `COUNT`, from the start), then the rule counts as never matching | `RRULE_MAX_DAYS` |
| First occurrence | A new or changed start/rule needs an occurrence ahead | `src/api.ts` |
| "Every N" (INTERVAL) | 999 | `MAX_INTERVAL` |
| Number of messages (COUNT) | 9999 | `MAX_COUNT` |

## Sending and the worker

| Limit | Value | Constant | Notes |
|---|---|---|---|
| Send job interval | 15 min | `SEND_JOB_INTERVAL_MS`, `app.yml` | DigitalOcean's shortest schedule |
| A run is late | 1 h | `RUN_LATE_MS` | A later run is not sent: it is recorded as missed |
| Lookahead (the planner and the app queue what is due within) | 45 min | `LOOKAHEAD_MS` | Three planner intervals |
| Missed marking looks back | 7 days | `MISSED_LOOKBACK_MS` | |
| Retries | until the run is late | `RUN_LATE_MS` | Only errors before sending: the run stays pending and the planner pushes it again. A message handed to WhatsApp is never sent again. A failed or missed run does not by itself pause its schedule or email anyone; but running out of credits pauses all the user's schedules and emails them, and a WhatsApp logout emails the owner |
| Pause between sends of one number | 2 to 6 s | `SEND_GAP_MS` | Sends of a device never overlap |
| Live WhatsApp sessions, and devices sending at once | 50 | `MAX_SESSIONS` | The least recently used idle one is closed; if none is idle, the run stays pending and is pushed again |
| Connect / send timeout | 30 s / 30 s | `CONNECT_TIMEOUT_MS`, `SEND_TIMEOUT_MS` | The send timeout includes WhatsApp's acknowledgement. Loading the device's keys has the connect timeout too |
| WhatsApp Web version | asked at the worker's start, then hourly; 5 s timeout | `WA_VERSION_REFRESH_MS`, `WA_VERSION_TIMEOUT_MS` | A failure keeps the last one fetched; before any, Baileys' bundled one |
| A database query of the worker | cancelled by the server after 30 s | `WORKER_STATEMENT_TIMEOUT_MS` | Waiting for a lock counts. Only the worker's pool: not the web app, the jobs, migrations or the send lock's connection. A connection that went dead is not covered |
| Fetching a message's image | 30 s | `MEDIA_FETCH_TIMEOUT_MS` | Also for test messages. A fetch that does not answer leaves the run pending, to be pushed again |
| Sent messages kept for resend requests | 7 days | `SENT_KEEP_MS` | `wa_messages`, `worker/sent-messages.ts` |
| Pairings in progress | 20 in total, 1 per user | `MAX_PAIRINGS` | QR pairings and link codes together. 429; Discord alert when all are taken. A new link code replaces the user's pending one |
| Pairings started per user | 10 per hour | `PAIR_ATTEMPTS_PER_HOUR` | QR and link code. 429; kept in worker memory |
| Pairing timeout (QR and link code) | 2 min | `PAIR_TIMEOUT_MS` | |
| Reconnects after the phone linked | 3 per pairing | `PAIR_RECONNECTS` | QR and link code; a restart WhatsApp asks for is always followed |
| Link codes per phone number | 3 per hour, all users together | `PAIR_CODES_PER_NUMBER_PER_HOUR` | 429; kept in worker memory |
| Link code request timeout | 40 s | `PAIR_CODE_REQUEST_TIMEOUT_MS` | |
| Messages per request to the worker | sent in chunks of 200; accepts 1000 | `ENQUEUE_CHUNK`, `WORKER_MAX_MESSAGES` | |
| Worker request size | 2,000,000 characters (at most 3 bytes each are read) | `WORKER_MAX_BODY` | |
| Worker pairing server request body | 1 KB | `PAIR_REQUEST_MAX_BYTES` | The public port only opens the pairing WebSocket |
| Enqueue / test send request timeout | 10 s / 60 s | `ENQUEUE_TIMEOUT_MS`, `TEST_SEND_TIMEOUT_MS` | |
| Test message cooldown (device and template tests share it) | 30 s per device | `TEST_COOLDOWN_MS` | 429 |
| Onboarding: skipping the test step | allowed for 10 min after a test message failed | `ONBOARDING_SKIP_AFTER_FAILURE_MS` | 409 `not_failed` |
| Onboarding: skipping the pair step | once, then a question about why (`pair_skip`: one of five reasons) and pairing comes back without Skip | `PAIR_SKIP_REASONS` | 409 `already_skipped` |
| Onboarding: checking a link code's pairing | every 3 s while the code is shown | `ONBOARDING_PAIR_POLL_MS` | Dashboard only |
| Dummy onboarding page: pretend pairing time | 6 s after a code or QR is shown | `DUMMY_PAIR_MS` | Preview only, nothing is saved |
| A send whose result cannot be written | written again after 1, 5, 15, then every 30 s, until it works | `RECORD_RETRY_MS` | The message is not sent again, and its number sends nothing more meanwhile |
| A stopping worker | waits up to 90 s for the sends in progress, then up to 5 s for each closing step | `SHUTDOWN_DRAIN_MS`, `SHUTDOWN_STEP_MS` | Below the 120 s grace period in `app.yml`. The steps: saving the keys (before and after closing the connections), releasing the send lock |
| Send lock (one sending worker) | asked every 1 s, checked every 10 s, 5 s per query; alert after 3 min of waiting | `LEADER_POLL_MS`, `LEADER_CHECK_MS`, `LEADER_QUERY_TIMEOUT_MS`, `LEADER_WAITING_ALERT_MS` | |
| Image sweep | hourly (`app.yml`), unused images older than 1 h | `MEDIA_MIN_AGE_MS` | |
| Credit alerts job | every 30 min | `app.yml` | |
| Event emails (logout, out of credits) | sent every 15 min; 3 tries; a claim expires after 10 min; 600 ms apart | `EMAIL_TRIES`, `EMAIL_CLAIM_MS`, `EMAIL_PAUSE_MS`, `app.yml` | |
| A finished job waits for its alerts and pushes | 10 s | `JOB_FLUSH_MS` | |
| Dashboard reload without push | every 5 min while the page is visible | `LIVE_POLL_MS` | Only when this browser gets no live updates |

## Monitoring (`docs/monitoring.md`)

| Limit | Value | Constant | Notes |
|---|---|---|---|
| Deep health check | 4 s for the database; an answer is reused for 10 s | `HEALTH_TIMEOUT_MS`, `HEALTH_CACHE_MS` | 503 when the database fails, or nothing was sent or failed since a run was due that is still pending and overdue (`ADMIN_QUEUE_LATE_MS`) or was lately recorded missed |
| A missed run counts against the deep health check | 24 h after it was recorded | `HEALTH_MISSED_MS` | Until a message is sent or fails that was written after the run was due |
| Heartbeat ping | 5 s, never retried | `HEARTBEAT_TIMEOUT_MS` | After each good run of the send job |

## Blog (`bun scripts/blog.ts`)

| Limit | Value | Constant |
|---|---|---|
| Post description | 160 characters | `BLOG_DESCRIPTION_MAX` |
| A post's picture | 2 MB; the social picture is 1200×630 PNG or JPEG | `BLOG_IMAGE_MAX_BYTES` |
| Reload of the published posts | at most once a minute; after 3 s the last copy is served | `BLOG_RELOAD_MS`, `BLOG_LOAD_TIMEOUT_MS` |
| Browser and edge cache of a blog page, the feed and the sitemap | 5 min | `BLOG_PAGE_MAX_AGE_S` |
| Other posts linked under a post | 3, the newest | `BLOG_MORE_POSTS` |

## Login, OAuth and alerts

| Limit | Value | Constant |
|---|---|---|
| Web session | 400 days | `SESSION_MAX_AGE_S` |
| Google login / import round trip | 10 min | `LOGIN_COOKIE_TTL_S` |
| OAuth client registrations (anonymous) | 60 per address and 1000 in all per hour; old unused clients are cleaned at most once a minute | `OAUTH_REGISTER_PER_IP_HOUR`, `OAUTH_REGISTER_TOTAL_HOUR`, `OAUTH_CLEANUP_INTERVAL_MS` |
| OAuth code / access token / refresh token | 5 min / 1 h / 30 days (rotating) | `OAUTH_CODE_TTL_MS`, `OAUTH_ACCESS_TTL_S`, `OAUTH_REFRESH_TTL_MS` |
| Redirect URIs per client / length | 10 / 2000 | `OAUTH_REDIRECT_URIS_MAX`, `OAUTH_REDIRECT_URI_MAX` |
| Client display name | cut at 60 | `OAUTH_CLIENT_NAME_MAX` |
| Signed worker request: clock difference / nonce memory | 60 s / 2 min | `SIGNATURE_WINDOW_S`, `SIGNATURE_NONCE_TTL_MS` |
| Discord alert | cut at 1800 characters; repeats dropped for 10 min; 10 errors per hour | `DISCORD_MAX_CHARS`, `DISCORD_DEDUPE_MS`, `DISCORD_ERRORS_PER_HOUR` |
| Analytics event (PostHog) | 3 s to send, never retried; referrer and campaign tags cut to 200 characters | `POSTHOG_TIMEOUT_MS`, `POSTHOG_VALUE_MAX` |
| Facebook conversion event (Meta) | 3 s to send, never retried; an ad click id (`fbclid`) of at most 500 characters, else ignored | `META_TIMEOUT_MS`, `META_FBCLID_MAX` |
| Meta funnel events (`job/meta.ts`) | every 15 minutes; steps older than 7 days less an hour are not sent; 5 tries, an hour apart | `META_FUNNEL_MAX_AGE_MS`, `META_FUNNEL_TRIES`, `META_FUNNEL_RETRY_MS` |
| Meta test events (admin panel) | a code of at most 40 letters, digits, `_` or `-`; the browser that sent it marks its own events as tests for 1 hour | `META_TEST_CODE_MAX`, `META_TEST_TTL_S` |

## Public pages

| Limit | Value | Where |
|---|---|---|
| GitHub star count (footer) | asked at most once an hour, 3 s timeout | `GITHUB_STARS_TTL_MS`, `GITHUB_STARS_TIMEOUT_MS` |

## Infrastructure (not in `src/limits.ts`)

| Limit | Value | Where |
|---|---|---|
| Database connections of the managed cluster | 22, shared by every process | `config.ts` |
| Connection pool per process | 8 in production, 2 otherwise | `config.pg.pool` |
| Worker instances | exactly 1 (sessions live in memory); during a deploy only the one holding the send lock sends | `app.yml`, `worker/leader.ts` |
| Worker send lock | 1 database connection of its own, outside the pool | `worker/leader.ts` |
