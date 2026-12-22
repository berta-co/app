// Every limit of the app, in one place (described for humans in docs/limits.md: keep the two in sync).
// No imports on purpose: the web app, the dashboard bundle and the worker all use this file.
// Enforcement of the per-user limits against the database is in src/quota.ts.

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

/** Free limits every account starts with (schedules: the not completed ones; devices: paired or not; daily_messages: sent in DAILY_WINDOW_MS). */
export const BASE = { contacts: 50, groups: 10, templates: 5, schedules: 50, devices: 2, daily_messages: 50 } as const
/** One-time add-on: each payment of `priceUsd` raises one limit by this much, permanently. Can be bought repeatedly. */
export const ADDON = { contacts: 50, groups: 5, templates: 5, schedules: 50, devices: 1, daily_messages: 20, priceUsd: 9.9 } as const
/** The rolling window of the `daily_messages` limit (all of a user's devices together). */
export const DAILY_WINDOW_MS = 24 * 3600_000
/** Credits a new Google account gets, once. One credit = one sent message. */
export const FREE_CREDITS = 42
/** Credits the referrer gets when a friend they referred pairs a first device. Each user can refer any number of friends. */
export const REFERRAL_CREDITS = 10
/** How long a visitor who followed a referral link is remembered (the `ref` cookie), so signing up later still counts. */
export const REFERRAL_COOKIE_DAYS = 30
/** The most referred friends the referral tab and `get_referral` list (newest first); the counts cover all of them. */
export const REFERRALS_LISTED = 100
/** Credits at or below this show a warning in the dashboard. */
export const LOW_CREDITS = 10
/** The credit runway estimate looks at the messages sent in this many days. */
export const RUNWAY_WINDOW_DAYS = 30
/** Alert emails go out this many days before the credits are expected to run out. */
export const RUNWAY_ALERT_DAYS = [30, 7, 2] as const
/** Event emails (job/emails.ts): tries per email, how long a run's claim holds, and the pause between two. */
export const EMAIL_TRIES = 3
export const EMAIL_CLAIM_MS = 10 * 60_000
export const EMAIL_PAUSE_MS = 600
/** Feedbacks a user can have at a time (deleting one frees a slot). */
export const FEEDBACK_PER_USER = 10

// ---------------------------------------------------------------------------
// Waitlist (the limit on active users itself is in the database: table `waitlist`)
// ---------------------------------------------------------------------------

// Waitlist invitations (job/invite.ts): a claim of a run that never finished expires, and the pause between two emails.
export const INVITE_CLAIM_MS = 3600_000
export const INVITE_EMAIL_PAUSE_MS = 600

// ---------------------------------------------------------------------------
// Onboarding reminder emails (job/reminders.ts)
// ---------------------------------------------------------------------------

/** How long after the previous step the reminder for the next one is sent. */
export const REMINDER_DELAY_DAYS = { pair: 1, contacts: 1, schedule: 1, app: 7, referral: 2, questionnaire: 1, test: 1 }
/** A reminder that is due is only sent for this long: older accounts and long outages get nothing. */
export const REMINDER_WINDOW_DAYS = 7
/** The referral reminder is the exception: it is sent to whoever sent a first message within this many days past its delay, so active users hear of it too. */
export const REFERRAL_EMAIL_WINDOW_DAYS = 30
/** Sends of one reminder before giving up, and the least time between them. */
export const REMINDER_TRIES = 3
export const REMINDER_RETRY_MS = 30 * 60_000
/** Resend takes up to this many emails in one batch call (src/email.ts), and answers two calls per second at most. */
/** The highest daily email limit that can be typed on /admin/emails. */
export const EMAIL_DAILY_MAX = 100_000
export const EMAIL_BATCH_MAX = 100
/** Between two calls to Resend when sending many emails. */
export const EMAIL_BATCH_PAUSE_MS = 600
/** An address that bounced gets no reminder, survey or waitlist invitation for this long. */
export const BOUNCE_HOLD_DAYS = 30
/** Reading bounces from Resend: pause between pages of 100 emails, and the most pages a run reads. */
export const BOUNCE_PAGE_PAUSE_MS = 600
export const BOUNCE_MAX_PAGES = 100
/** A survey invitation (job/surveys.ts) is only sent this long after it became due, and a user gets at most one every `SURVEY_INVITE_GAP_DAYS`. */
export const SURVEY_INVITE_WINDOW_DAYS = 14
export const SURVEY_INVITE_GAP_DAYS = 14

// ---------------------------------------------------------------------------
// Text lengths (UTF-16 units, as JavaScript counts them)
// ---------------------------------------------------------------------------

/** A sent message: a one-time message, or a template with the longest possible names filled in. WhatsApp's usual caption size. */
export const MESSAGE_MAX = 1024
/** A contact's first name, and also the last name. */
export const CONTACT_NAME_MAX = 64
export const TEMPLATE_NAME_MAX = 64
export const SCHEDULE_TITLE_MAX = 64
/** Also a CHECK in db.sql. */
export const DEVICE_NAME_MAX = 32
/** Also a CHECK in db.sql. */
export const FEEDBACK_MAX = 2000
/** One free-text answer (or the text of an "other" choice) of a survey; also bounds a question, an option and a survey's text. */
export const SURVEY_ANSWER_MAX = 1000
export const RRULE_MAX = 500
export const TIMEZONE_MAX = 64
/** An FCM web push token. */
export const PUSH_TOKEN_MAX = 4096
/** The Devices tab's test message, as the worker accepts it. */
export const TEST_MESSAGE_MAX = 2000
/** Digits of a phone number, country code included. */
export const PHONE_DIGITS = { min: 8, max: 15 } as const

// ---------------------------------------------------------------------------
// Images (template images and one-time message images)
// ---------------------------------------------------------------------------

export const IMAGE_MAX_BYTES = 1_000_000
/** Width and height, in pixels. Larger images are rejected, never resized. */
export const IMAGE_MAX_SIDE = 1024
/** Characters of a base64 image (IMAGE_MAX_BYTES encoded, with some room). */
export const IMAGE_BASE64_MAX = 1_400_000
/** Characters of an `image_id`. */
export const IMAGE_ID_MAX = 500
/** How long an upload URL works, in seconds. */
export const UPLOAD_TTL_S = 600
/** How long an uploaded image waits for its send_message, in seconds. Must stay below MEDIA_MIN_AGE_MS. */
export const IMAGE_ID_TTL_S = 1800

// ---------------------------------------------------------------------------
// Requests and lists
// ---------------------------------------------------------------------------

/** The largest request body the web server reads, in bytes (it holds a base64 image, IMAGE_BASE64_MAX, with room to spare). */
export const REQUEST_MAX_BYTES = 2_000_000
/** Contacts or schedules added in one batch call. */
export const BATCH_MAX = 100
/** Past messages per page of the usage history. */
export const USAGE_PAGE_SIZE = 20
export const USAGE_PAGE_MAX = 100_000
/** Preview cards (Queue and Scheduling tabs) added per scroll. */
export const QUEUE_PAGE_SIZE = 10
/** Past messages listed on the Analytics tab. */
export const ANALYTICS_LOG_SIZE = 10
/** The period the Analytics tab counts, in days. */
export const ANALYTICS_DAYS = 30
/** Recipients who opted out, listed on the Analytics tab (all are counted). */
export const OPT_OUTS_LISTED = 50
/** Credit grants listed in the purchase history. */
export const CREDIT_PACKS_LISTED = 20
/** Google contacts import: pages read, and contacts per page. */
export const GOOGLE_IMPORT_MAX_PAGES = 10
export const GOOGLE_IMPORT_PAGE_SIZE = 1000

// ---------------------------------------------------------------------------
// WhatsApp groups
// ---------------------------------------------------------------------------

/** Credits one fetch of a device's groups from WhatsApp costs (get_groups, the dashboard's import). */
export const GROUPS_FETCH_CREDITS = 1
/** Between two fetches of one device's groups. */
export const GROUPS_COOLDOWN_MS = 30_000
/** How long the web app waits for the worker's list of groups or a group's icon. */
export const GROUPS_TIMEOUT_MS = 45_000
export const GROUP_ICON_TIMEOUT_MS = 10_000
/** How long a fetched group can still be added (its signed token), in seconds. */
export const GROUP_TOKEN_TTL_S = 3600
/** Characters of a group token. */
export const GROUP_TOKEN_MAX = 1000
/** A group's picture as downloaded from WhatsApp, and the side of the square kept of it, in pixels. */
export const GROUP_ICON_MAX_BYTES = 1_000_000
export const GROUP_ICON_SIDE = 96

// ---------------------------------------------------------------------------
// Recurrence rules (src/rrule.ts: at most hourly, the common RRULE parts)
// ---------------------------------------------------------------------------

/** INTERVAL, "every N". */
export const MAX_INTERVAL = 999
/** COUNT, the number of messages. */
export const MAX_COUNT = 9999
/** Days examined while looking for the next date before giving up (with COUNT, counted from the start). */
export const RRULE_MAX_DAYS = 20_000

// ---------------------------------------------------------------------------
// Sending (send job and WA worker)
// ---------------------------------------------------------------------------

/** A run later than this is not sent: it is missed (docs/scheduling.md). */
export const RUN_LATE_MS = 3600_000
/** The planner pushes the pending runs due up to this far ahead: three of its intervals. */
export const LOOKAHEAD_MS = 45 * 60_000
/** How far back the planner looks for pending runs to record as missed. */
export const MISSED_LOOKBACK_MS = 7 * 24 * 3600_000
/** A dashboard that gets no pushes reloads its data this often while visible. */
export const LIVE_POLL_MS = 5 * 60_000
/** A finished job waits this long for its Discord alerts and dashboard pushes before it exits. */
export const JOB_FLUSH_MS = 10_000
/** The schedule of the send job on DigitalOcean (app.yml): the shortest it allows. */
export const SEND_JOB_INTERVAL_MS = 15 * 60_000
/** Pause after each send of a device: `min` plus a random part up to `jitter`. */
export const SEND_GAP_MS = { min: 2000, jitter: 4000 } as const
/** Live WhatsApp connections the worker keeps (least recently used is closed). */
export const MAX_SESSIONS = 50
export const CONNECT_TIMEOUT_MS = 30_000
export const SEND_TIMEOUT_MS = 30_000
/** How often the worker asks for the current WhatsApp Web version, and how long it waits for the answer (worker/wa-version.ts). */
export const WA_VERSION_REFRESH_MS = 3600_000
export const WA_VERSION_TIMEOUT_MS = 5000
/** The server cancels a query of the worker that runs longer (db.ts): one that never answered would hold its device's queue. */
export const WORKER_STATEMENT_TIMEOUT_MS = 30_000
/** How long the worker waits for a message's image from the store before trying again later. */
export const MEDIA_FETCH_TIMEOUT_MS = 30_000
/** How long sent messages are kept to answer a recipient's request to send one again. */
export const SENT_KEEP_MS = 7 * 24 * 3600_000
/** QR pairings in progress at once, for all users together (and one per user). */
export const MAX_PAIRINGS = 20
/** Pairings one user can start per hour. */
export const PAIR_ATTEMPTS_PER_HOUR = 10
export const PAIR_TIMEOUT_MS = 2 * 60_000
/** Reconnects of one pairing after the phone linked, before giving up. */
export const PAIR_RECONNECTS = 3
/** Link codes given for one phone number per hour, by all users together. */
export const PAIR_CODES_PER_NUMBER_PER_HOUR = 3
/** How long the web app waits for the worker to answer with a link code. */
export const PAIR_CODE_REQUEST_TIMEOUT_MS = 40_000
/** Request body bytes the worker's public (pairing) server reads. */
export const PAIR_REQUEST_MAX_BYTES = 1024
/** Messages the web app / send job puts in one request to the worker. */
export const ENQUEUE_CHUNK = 200
/** Messages and characters the worker accepts in one request. */
export const WORKER_MAX_MESSAGES = 1000
export const WORKER_MAX_BODY = 2_000_000
export const ENQUEUE_TIMEOUT_MS = 10_000
export const TEST_SEND_TIMEOUT_MS = 60_000
/** Between two test messages of one device. */
export const TEST_COOLDOWN_MS = 30_000
/** The onboarding test step may be skipped this long after a test message failed. */
export const ONBOARDING_SKIP_AFTER_FAILURE_MS = 10 * 60_000
/** How often the onboarding asks whether a link code was entered (the pairing status), while one is shown. */
export const ONBOARDING_PAIR_POLL_MS = 3000
/** The public dummy onboarding (/dummy-onboarding) pretends the phone pairs this long after a code or QR is shown. */
export const DUMMY_PAIR_MS = 6000
/** Waits between tries to write a send's result (the last repeats until it is written): the message is never sent again meanwhile. */
export const RECORD_RETRY_MS = [1000, 5000, 15_000, 30_000] as const
/** A stopping worker waits this long for the sends in progress. Below the platform's grace period (app.yml, `termination`). */
export const SHUTDOWN_DRAIN_MS = 90_000
/** How long a stopping worker then waits for each closing step: saving the WhatsApp keys, releasing the send lock. */
export const SHUTDOWN_STEP_MS = 5000
/** Only the worker holding the database's send lock sends: how often a waiting one asks, and the holder checks it still has it. */
export const LEADER_POLL_MS = 1000
export const LEADER_CHECK_MS = 10_000
export const LEADER_QUERY_TIMEOUT_MS = 5000
/** A worker waiting this long for the lock alerts the owner. */
export const LEADER_WAITING_ALERT_MS = 3 * 60_000

// ---------------------------------------------------------------------------
// Monitoring (docs/monitoring.md)
// ---------------------------------------------------------------------------

/** /healthz/deep: how long the database may take, and how long an answer is reused (the URL is public). */
export const HEALTH_TIMEOUT_MS = 4000
export const HEALTH_CACHE_MS = 10_000
/** /healthz/deep also fails this long after a run was recorded missed, while nothing was sent or failed since it was due. */
export const HEALTH_MISSED_MS = 24 * 3600_000
/** The worker's ping after a good sender run (the dead man's switch). */
export const HEARTBEAT_TIMEOUT_MS = 5000

// ---------------------------------------------------------------------------
// Blog (src/blog/)
// ---------------------------------------------------------------------------

/** A post's description, shown in the list and in search results. */
export const BLOG_DESCRIPTION_MAX = 160
/** A picture of a post. */
export const BLOG_IMAGE_MAX_BYTES = 2_000_000
/** How often the web app reloads the published posts, and how long a reload may take before the last copy is served. */
export const BLOG_RELOAD_MS = 60_000
export const BLOG_LOAD_TIMEOUT_MS = 3000
/** How long a browser keeps a blog page, in seconds. */
export const BLOG_PAGE_MAX_AGE_S = 300
/** The other posts a post links to, newest first. */
export const BLOG_MORE_POSTS = 3

// ---------------------------------------------------------------------------
// Admin panel (src/admin.tsx)
// ---------------------------------------------------------------------------

/** The admin funnel: how long daily visit rows are kept. */
export const VISITS_KEPT_DAYS = 90
/** The most a user's limit can be set to. */
export const ADMIN_LIMIT_MAX = 100_000
/** Credits in one gift, and the length of its note. */
export const ADMIN_GRANT_MAX = 100_000
export const ADMIN_NOTE_MAX = 200
export const ADMIN_ACTIVE_USERS_MAX = 1_000_000
/** A pending run this late counts as late on the admin panel and, with no result since, in /healthz/deep. */
export const ADMIN_QUEUE_LATE_MS = 15 * 60_000

// ---------------------------------------------------------------------------
// Periodic jobs
// ---------------------------------------------------------------------------

/** The sweeper keeps unreferenced images younger than this. */
export const MEDIA_MIN_AGE_MS = 60 * 60_000

// ---------------------------------------------------------------------------
// Login, OAuth, request signing, alerts
// ---------------------------------------------------------------------------

/** The session cookie: 400 days, the browser maximum. */
export const SESSION_MAX_AGE_S = 34_560_000
/** The short cookies that carry a Google login (or contacts import) through its redirect. */
export const LOGIN_COOKIE_TTL_S = 600
export const OAUTH_CODE_TTL_MS = 5 * 60_000
export const OAUTH_ACCESS_TTL_S = 3600
export const OAUTH_REFRESH_TTL_MS = 30 * 24 * 3600_000
export const OAUTH_REDIRECT_URIS_MAX = 10
export const OAUTH_REDIRECT_URI_MAX = 2000
/** A registered client's display name is cut to this. */
export const OAUTH_CLIENT_NAME_MAX = 60
/** Dynamic client registrations (anonymous): per address and in all, per hour; the clean-up of old ones runs at most this often. */
export const OAUTH_REGISTER_PER_IP_HOUR = 60
export const OAUTH_REGISTER_TOTAL_HOUR = 1000
export const OAUTH_CLEANUP_INTERVAL_MS = 60_000
/** Clock difference accepted on a signed worker request, and how long its nonce is remembered. */
export const SIGNATURE_WINDOW_S = 60
export const SIGNATURE_NONCE_TTL_MS = 2 * 60_000
/** Discord alerts: characters per message, repeat suppression, and errors per hour. */
export const DISCORD_MAX_CHARS = 1800
export const DISCORD_DEDUPE_MS = 10 * 60_000
export const DISCORD_ERRORS_PER_HOUR = 10
/** Analytics events (PostHog): how long a send may take, and what a referrer or campaign tag is cut to. */
export const POSTHOG_TIMEOUT_MS = 3000
export const POSTHOG_VALUE_MAX = 200
/** Facebook ads (Meta Conversions API): how long a send may take, and the longest ad click id (`fbclid`) that is used. */
export const META_TIMEOUT_MS = 3000
export const META_FBCLID_MAX = 500
/** Funnel events (job/meta.ts): the oldest step still sent (Meta refuses events over 7 days old), the wait before a retry
 * and how many times an event is tried. */
export const META_FUNNEL_MAX_AGE_MS = 7 * 86_400_000 - 3_600_000
export const META_FUNNEL_RETRY_MS = 3_600_000
export const META_FUNNEL_TRIES = 5
/** The admin panel's Meta test events: the longest "Test events" code, and how long a browser keeps using it. */
export const META_TEST_CODE_MAX = 40
export const META_TEST_TTL_S = 3600

/** How long the repository's GitHub star count is remembered, and how long GitHub may take (src/github-stars.ts). */
export const GITHUB_STARS_TTL_MS = 60 * 60_000
export const GITHUB_STARS_TIMEOUT_MS = 3_000

/** The reasons offered when the onboarding's pair step is skipped (stored as the option id; texts in `dash.onboarding.skipReason.reasons`). */
export const PAIR_SKIP_REASONS = ["no_phone", "not_sure", "later", "privacy", "other"] as const
