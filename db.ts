import { SQL } from "bun";
import {
    Kysely,
    PostgresAdapter,
    PostgresIntrospector,
    PostgresQueryCompiler,
    CompiledQuery,
    type DatabaseConnection,
    type Dialect,
    type Driver,
    type ColumnType,
    type Generated,
    type GeneratedAlways,
    type QueryResult,
    type TransactionSettings,
} from "kysely";
import { BufferJSON, type AuthenticationCreds, type SignalDataTypeMap } from "@whiskeysockets/baileys";
import { config } from "./config";
import type { Lang } from "./src/i18n";

// ---------------------------------------------------------------------------
// Table types (mirror db.sql; keep in sync)
// ---------------------------------------------------------------------------

/**
 * What a Baileys value looks like after `JSON.parse(JSON.stringify(v, BufferJSON.replacer))`:
 * every Buffer/Uint8Array becomes `{ type: 'Buffer', data: <base64> }`, everything else is unchanged.
 *
 * jsonb columns take/return this plain-object form. Pass the object itself (Bun.sql serializes it);
 * do NOT pass JSON.stringify(...), that is stored as a jsonb string scalar (double-encoded).
 * Convert with `toStored(v)` on write and `fromStored(v)` on read.
 */
export type Serialized<T> = T extends Uint8Array
    ? { type: "Buffer"; data: string }
    : T extends readonly (infer U)[]
      ? Serialized<U>[]
      : T extends object
        ? { [K in keyof T]: Serialized<T[K]> }
        : T;

/**
 * jsonb column: select/insert/update all use the plain-object form.
 * (Kysely's JSONColumnType is not used: it requires `object | null` and defaults inserts to string,
 * which Bun.sql would double-encode; signal values can also be strings or arrays.)
 */
export type Jsonb<T> = ColumnType<Serialized<T>, Serialized<T>, Serialized<T>>;

export const toStored = <T>(value: T): Serialized<T> =>
    JSON.parse(JSON.stringify(value, BufferJSON.replacer));

export const fromStored = <T>(value: Serialized<T>): T =>
    JSON.parse(JSON.stringify(value), BufferJSON.reviver);

export type SignalType = keyof SignalDataTypeMap;
/** Stored (serialized) form of a signal key value for a given key type. */
export type SignalValue<T extends SignalType = SignalType> = Serialized<SignalDataTypeMap[T]>;

export interface UsersTable {
    user_id: Generated<number>;
    email: string;
    timezone: Generated<string>; // IANA name, default 'UTC'
    timezone_set: Generated<boolean>; // chosen or detected; while false the dashboard saves the browser's zone
    feedback_seen_at: Generated<Date>;
    created_at: Generated<Date>;
    /** NULL = waitlisted (src/waitlist.ts). */
    activated_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** Waitlist invitation (job/invite.ts): set = invited, or being invited until `invite_sent`. */
    invited_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    invite_sent: Generated<boolean>;
    /** Of the last dashboard visit (signup at first): emails are written in it. */
    lang: Generated<Lang>;
    source: ColumnType<number | null, number | null | undefined, number | null>; // Source in src/funnel.ts
    /** Unsubscribed from promotional emails (src/unsubscribe.ts). */
    email_opt_out_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** A friend a user referred (src/referrals.ts). `user_id` is the referrer, who owns the row; the friend is in at most one. */
export interface ReferralsTable {
    user_id: number;
    referred_id: number;
    created_at: Generated<Date>;
    /** Set once, when the friend paired a first device and the referrer got `REFERRAL_CREDITS`. */
    rewarded_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** Promotional emails (job/reminders.ts): one per user and type; sent_at NULL = claimed or failed. */
export interface EmailsTable {
    user_id: number;
    type: number; // smallint, app-level enum (ReminderEmail in job/reminders.ts)
    tries: Generated<number>;
    claimed_at: Generated<Date>;
    sent_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** An account whose funnel steps are reported to Meta (src/meta.ts). */
export interface MetaUsersTable {
    user_id: number;
    fbc: string | null;
    user_agent: string;
    created_at: Generated<Date>;
}

export interface MetaEventsTable {
    user_id: number;
    type: number; // smallint, app-level enum (MetaStep in job/meta.ts)
    tries: Generated<number>;
    claimed_at: Generated<Date>;
    sent_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** One row: the limit on active users (src/waitlist.ts). */
export interface WaitlistTable {
    id: Generated<boolean>;
    max_active_users: number;
}

export interface TermsAcceptancesTable {
    user_id: number;
    version: string;
    accepted_at: Generated<Date>;
}

export interface NotificationsTable {
    notification_id: GeneratedAlways<number>;
    user_id: number;
    type: number; // smallint, app-level enum (Notification in src/notifications.ts)
    created_at: Generated<Date>;
    /** Set on the emails job/emails.ts sends: pending while `sent_at` is NULL. */
    data: ColumnType<Record<string, string | number> | null, Record<string, string | number> | null | undefined, never>;
    sent_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    claimed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    tries: Generated<number>;
}

export interface OnboardingStepsTable {
    user_id: number;
    step: number; // smallint, app-level enum (OnboardingStep in src/onboarding.ts)
    at: Generated<Date>;
}

export interface OnboardingAnswersTable {
    user_id: number;
    /** The question id in the onboarding survey. */
    question: string;
    survey_id: number;
    answer: Jsonb<SurveyAnswer>;
    at: Generated<Date>;
}

export interface DevicesTable {
    device_id: Generated<number>;
    user_id: number;
    name: string;
    phone_number: string | null;
    paired: Generated<boolean>;
    /** NULL until the first pairing attempt starts. */
    creds: ColumnType<Serialized<AuthenticationCreds> | null, Serialized<AuthenticationCreds> | null | undefined, Serialized<AuthenticationCreds> | null>;
    /** First successful pairing; NULL = never. */
    paired_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

export interface SignalTable {
    device_id: number;
    type: SignalType;
    key_id: string;
    value: ColumnType<SignalValue, SignalValue, SignalValue>;
}

export interface ContactsTable {
    contact_id: Generated<number>;
    user_id: number;
    first_name: string;
    last_name: Generated<string>;
    /** Generated: first_name + " " + last_name. */
    name: GeneratedAlways<string>;
    phone: string; // E.164
    gender: number | null; // app-level enum
    created_at: Generated<Date>;
    /** Imported from Google: never shown to an AI assistant (src/assistant.ts). */
    from_google: Generated<boolean>;
}

/** A WhatsApp group the user imported from a device that is in it. */
export interface GroupsTable {
    group_id: Generated<number>;
    user_id: number;
    device_id: number;
    /** WhatsApp's id of the group, `…@g.us`. */
    wa_id: string;
    /** The group's name at the last fetch. */
    name: string;
    /** A small AVIF of the group's picture; null = none. */
    icon: Uint8Array | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
}

export interface TemplatesTable {
    template_id: Generated<number>;
    user_id: number;
    name: string;
    body: string;
    /** The language of the text, chosen by the author. */
    lang: Lang;
    /** Null: the welcome template, and those older than the column. */
    created_at: ColumnType<Date | null, Date | null | undefined, never>;
}

export interface MediaTable {
    /** The object is `<hash>.<type>` in the Space (src/media.ts); rows with the same image share it. */
    hash: string;
    type: "avif" | "jpg" | "png" | "webp";
    user_id: number;
    template_id: number;
}

/** Recently sent messages, for resend requests (worker/sent-messages.ts). */
export interface WaMessagesTable {
    device_id: number;
    message_id: string;
    message: Uint8Array;
    created_at: Generated<Date>;
}
export interface SchedulesTable {
    schedule_id: Generated<number>;
    user_id: number;
    /** User-chosen label. */
    title: Generated<string>;
    device_id: number;
    contact_id: number;
    template_id: number;
    /** Local wall-clock time in users.timezone (timestamp without time zone). */
    dtstart: Date | string;
    rrule: string;
    /** RRULE exhausted; src/planning.ts skips it. Reset when dtstart/rrule change. */
    completed: Generated<boolean>;
    /** false = paused: nothing is planned or sent. */
    active: Generated<boolean>;
    /** End its messages with the removal link (src/removals.ts). */
    removal_link: Generated<boolean>;
    created_at: Generated<Date>;
}

/** One run of a schedule or of a one-time message (docs/scheduling.md); pending while it has no `sent` row. */
/** A schedule for a group (the device is the group's). Columns as in SchedulesTable. */
export interface GroupSchedulesTable {
    group_schedule_id: Generated<number>;
    user_id: number;
    title: Generated<string>;
    group_id: number;
    template_id: number;
    dtstart: Date | string;
    rrule: string;
    completed: Generated<boolean>;
    active: Generated<boolean>;
    created_at: Generated<Date>;
}

export interface RunAtTable {
    run_at_id: GeneratedAlways<number>;
    user_id: number;
    /** Both schedule ids are null for a one-time message; then device_id, contact_id and body are set. */
    schedule_id: number | null;
    group_schedule_id: Generated<number | null>;
    device_id: number | null;
    contact_id: number | null;
    at: Date;
    /** Name and phone as sent, null until the send. */
    recipient_name: string | null;
    recipient_phone: string | null;
    /** The text as sent; of a one-time message, set when it is created. */
    body: string | null;
    /** The image of a one-time message: the object `<hash>.<type>` (src/media.ts), captioned by `body`. */
    media: string | null;
}

export type SentStatus = "sent" | "failed" | "missed";

/** The result of a run. No FK to run_at: the row outlives the run and the schedule. */
export interface SentTable {
    run_at_id: number;
    user_id: number;
    status: SentStatus;
    error: string | null;
    created_at: Generated<Date>;
}

export interface OAuthClientsTable {
    client_id: string;
    client_name: string;
    redirect_uris: string[];
    created_at: Generated<Date>;
}

export interface OAuthCodesTable {
    /** sha256 hex of the code. */
    code_hash: string;
    client_id: string;
    user_id: number;
    redirect_uri: string;
    /** PKCE S256 challenge. */
    code_challenge: string;
    expires_at: Date;
}

export interface OAuthTokensTable {
    token_id: Generated<number>;
    user_id: number;
    client_id: string;
    /** sha256 hex values; the plaintext is only ever sent to the client. */
    access_hash: string;
    access_expires_at: Date;
    refresh_hash: string;
    refresh_expires_at: Date;
    created_at: Generated<Date>;
}

export interface PaymentsTable {
    /** Dodo payment id. */
    payment_id: string;
    user_id: number;
    product_id: string;
    created_at: Generated<Date>;
}

export interface RefundsTable {
    payment_id: string;
    created_at: Generated<Date>;
}

export interface LimitPurchasesTable {
    purchase_id: Generated<number>;
    user_id: number;
    resource: "contacts" | "groups" | "templates" | "schedules" | "devices" | "daily_messages";
    amount: number;
    payment_id: string;
    created_at: Generated<Date>;
}

/** Quota changes made in the admin panel (src/admin.tsx). */
export interface LimitAdjustmentsTable {
    user_id: number;
    resource: "contacts" | "groups" | "templates" | "schedules" | "devices" | "daily_messages";
    amount: number;
    updated_at: Generated<Date>;
}

export interface PushTokensTable {
    token: string;
    user_id: number;
    created_at: Generated<Date>;
    last_seen: Generated<Date>;
}

export interface FeedbackTable {
    feedback_id: GeneratedAlways<number>;
    user_id: number;
    /** FeedbackType; default other. */
    type: Generated<number>;
    body: string;
    created_at: Generated<Date>;
}

/** One question of a survey (src/surveys.ts); `options` only for single and multiple choice. */
export interface SurveyQuestion {
    id: string;
    type: "single" | "multi" | "text";
    text: string;
    required: boolean;
    options: { id: string; text: string; other?: boolean }[];
}
/** The answer to a question: option ids (and the text of an "other" one), or the free text. */
export type SurveyAnswer = { options?: string[]; other?: string; text?: string };

export interface SurveysTable {
    survey_id: GeneratedAlways<number>;
    title: string;
    lang: Lang;
    intro: string | null;
    questions: Jsonb<SurveyQuestion[]>;
    credits: Generated<number>;
    open: Generated<boolean>;
    max_responses: number | null;
    created_at: Generated<Date>;
    /** Who is emailed an invitation (job/surveys.ts); null = nobody. */
    invite_audience: SurveyAudience | null;
    /** Days after activation. */
    invite_delay_days: Generated<number>;
    /** The onboarding questionnaire of its language: the newest such survey is the one shown (src/onboarding.ts `onboardingSurvey`). */
    onboarding: Generated<boolean>;
}
/** The audiences an invitation can go to (job/surveys.ts). */
export const SURVEY_AUDIENCES = ["never_paired"] as const;
export type SurveyAudience = (typeof SURVEY_AUDIENCES)[number];

export interface SurveyInvitesTable {
    survey_id: number;
    user_id: number;
    tries: Generated<number>;
    claimed_at: Generated<Date>;
    sent_at: Date | null;
    /** Resend's id of the email. */
    email_id: string | null;
}

export interface SurveyResponsesTable {
    survey_id: number;
    user_id: number;
    /** Question id → answer. */
    answers: Jsonb<Record<string, SurveyAnswer>>;
    /** Credits granted with it. */
    credits: number;
    created_at: Generated<Date>;
}

export interface FeedbackVotesTable {
    feedback_id: number;
    user_id: number;
    created_at: Generated<Date>;
}

/** App-level enum stored in `feedback.type` (smallint, no DB check). */
export const FeedbackType = { bug: 0, feature: 1, question: 2, other: 3 } as const;
export type FeedbackTypeName = keyof typeof FeedbackType;
export const FEEDBACK_TYPES = Object.keys(FeedbackType) as FeedbackTypeName[];
export const feedbackTypeName = (t: number): FeedbackTypeName => FEEDBACK_TYPES.find((name) => FeedbackType[name] === t) ?? "other";

/** App-level enum stored in `credit_packs.source` (smallint, no DB check). */
export const CreditSource = { free: 0, purchase: 1, gift: 2, refund: 3, groups: 4, referral: 5 } as const;
export type CreditSource = (typeof CreditSource)[keyof typeof CreditSource];
export const creditSourceName = (s: number) => Object.entries(CreditSource).find(([, v]) => v === s)?.[0] ?? String(s);

export interface CreditPacksTable {
    credit_pack_id: Generated<number>;
    user_id: number;
    /** Negative for refunds and group fetches. */
    credits: number;
    source: CreditSource;
    payment_id: string | null;
    note: string | null;
    created_at: Generated<Date>;
}

/** A recipient who asked to stop receiving messages (src/removals.ts). */
export interface RemovalsTable {
    removal_id: GeneratedAlways<number>;
    /** NULL once the account is deleted: the sender number still blocks. */
    user_id: number | null;
    sender_phone: string | null;
    phone: string;
    created_at: Generated<Date>;
}

export interface BlogPostsTable {
    slug: string;
    published_revision: number | null;
    created_at: Generated<Date>;
}

export interface BlogRevisionsTable {
    revision_id: GeneratedAlways<number>;
    slug: string;
    /** One whole version of a post (src/blog/schema.ts); read it through parseRevision. Pass the object itself. */
    content: ColumnType<unknown, object, never>;
    created_at: Generated<Date>;
}

export interface VisitSaltsTable {
    day: string; // date, `YYYY-MM-DD`
    salt: string;
}

export interface VisitsTable {
    day: string; // date, `YYYY-MM-DD`
    visitor: string;
    source: number; // smallint, app-level enum (Source in src/funnel.ts)
    signin: Generated<boolean>;
}

export interface EmailSendsTable {
    token: string;
    user_id: number;
    kind: number; // smallint, app-level enum (EmailKind in src/funnel.ts)
    sent_at: Generated<Date>;
    clicked_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** Daily email limits (src/email-limits.ts). */
export interface EmailLimitsTable {
    kind: number; // smallint: EmailKind in src/funnel.ts, or 0 for all together
    per_day: number | null;
}

export interface GoogleTokensTable {
    user_id: number;
    refresh_token: string; // AES-256-GCM, base64
    created_at: Generated<Date>;
}

export interface Database {
    visit_salts: VisitSaltsTable;
    visits: VisitsTable;
    email_sends: EmailSendsTable;
    email_limits: EmailLimitsTable;
    blog_posts: BlogPostsTable;
    blog_revisions: BlogRevisionsTable;
    removals: RemovalsTable;
    users: UsersTable;
    waitlist: WaitlistTable;
    notifications: NotificationsTable;
    onboarding_steps: OnboardingStepsTable;
    onboarding_answers: OnboardingAnswersTable;
    emails: EmailsTable;
    referrals: ReferralsTable;
    google_tokens: GoogleTokensTable;
    meta_users: MetaUsersTable;
    meta_events: MetaEventsTable;
    terms_acceptances: TermsAcceptancesTable;
    devices: DevicesTable;
    signal: SignalTable;
    wa_messages: WaMessagesTable;
    contacts: ContactsTable;
    groups: GroupsTable;
    templates: TemplatesTable;
    media: MediaTable;
    schedules: SchedulesTable;
    group_schedules: GroupSchedulesTable;
    run_at: RunAtTable;
    sent: SentTable;
    oauth_clients: OAuthClientsTable;
    oauth_codes: OAuthCodesTable;
    oauth_tokens: OAuthTokensTable;
    payments: PaymentsTable;
    refunds: RefundsTable;
    credit_packs: CreditPacksTable;
    limit_purchases: LimitPurchasesTable;
    limit_adjustments: LimitAdjustmentsTable;
    push_tokens: PushTokensTable;
    feedback: FeedbackTable;
    feedback_votes: FeedbackVotesTable;
    surveys: SurveysTable;
    survey_responses: SurveyResponsesTable;
    survey_invites: SurveyInvitesTable;
}

// ---------------------------------------------------------------------------
// Kysely dialect on top of Bun.sql (no `pg` dependency)
// ---------------------------------------------------------------------------

class BunConnection implements DatabaseConnection {
    constructor(private readonly conn: SQL) {}

    async executeQuery<R>(q: CompiledQuery): Promise<QueryResult<R>> {
        const res: any = await this.conn.unsafe(q.sql, q.parameters as any[]);
        const rows = Array.from(res) as R[];
        const isDml = /^\s*(insert|update|delete|merge)/i.test(q.sql);
        return {
            rows,
            numAffectedRows: isDml && res.count != null ? BigInt(res.count) : undefined,
        };
    }

    // eslint-disable-next-line require-yield
    async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
        throw new Error("streaming is not supported by the Bun.sql dialect");
    }
}

/** The pool behind `db`: made at the first query, so that setStatementTimeout can still shape it. */
type Pool = { get(): SQL; close(): Promise<void> };

class BunDriver implements Driver {
    constructor(private readonly pool: Pool) {}

    async init() {}

    async acquireConnection() {
        const reserved = await this.pool.get().reserve();
        const conn = new BunConnection(reserved as unknown as SQL) as BunConnection & { release(): Promise<void> };
        conn.release = async () => reserved.release();
        return conn;
    }

    async beginTransaction(conn: DatabaseConnection, settings: TransactionSettings) {
        const parts = ["begin"];
        if (settings.isolationLevel) parts.push(`isolation level ${settings.isolationLevel}`);
        if (settings.accessMode) parts.push(settings.accessMode);
        await conn.executeQuery(CompiledQuery.raw(parts.join(" ")));
    }

    async commitTransaction(conn: DatabaseConnection) {
        await conn.executeQuery(CompiledQuery.raw("commit"));
    }

    async rollbackTransaction(conn: DatabaseConnection) {
        await conn.executeQuery(CompiledQuery.raw("rollback"));
    }

    async releaseConnection(conn: DatabaseConnection) {
        await (conn as unknown as { release(): Promise<void> }).release();
    }

    async destroy() {
        await this.pool.close();
    }
}

const dialect = (pool: Pool): Dialect => ({
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new BunDriver(pool),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler(),
});

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

// `bun test` starts a throwaway local Postgres (src/test-setup.ts) and exports its port; tests never touch the live DB.
const local = process.env.TEST_PG_PORT;

// Startup settings of every connection. Always UTC, so timestamptz handling never depends on server defaults.
const startup = { TimeZone: "UTC" };

const connectionOptions: Bun.SQL.Options = local
    ? { hostname: "127.0.0.1", port: Number(local), username: "postgres", database: "postgres", max: Number(process.env.PG_POOL_MAX) || 4, connection: startup }
    : {
          hostname: config.pg.host,
          port: config.pg.port,
          username: config.pg.username,
          password: process.env.PG_PASSWORD, // loaded from .env by Bun
          database: config.pg.database,
          tls: true,
          ...config.pg.pool, // max / idleTimeout / maxLifetime: see config.ts (Bun defaults would exhaust the cluster)
          connection: startup,
      };

/** A separate client with the same server and settings, for what must not share the pool (worker/leader.ts). */
export const connectDatabase = (overrides: Bun.SQL.PostgresOrMySQLOptions = {}) => new SQL({ ...connectionOptions, ...overrides } as Bun.SQL.PostgresOrMySQLOptions);

let statementTimeoutMs: number | null = null;
let pool: SQL | null = null;

/**
 * Has the server cancel any query of `db` that runs, or waits for a lock, longer than `ms`: for the worker, where one
 * that never answered would hold a device's queue for ever. Not for the clients of connectDatabase. Call it before the
 * first query.
 */
export function setStatementTimeout(ms: number) {
    if (pool) throw new Error("setStatementTimeout: the database is already in use");
    statementTimeoutMs = ms;
}

export const db = new Kysely<Database>({
    dialect: dialect({
        get: () => (pool ??= connectDatabase(statementTimeoutMs === null ? {} : { connection: { ...startup, statement_timeout: statementTimeoutMs } })),
        close: async () => void (await pool?.close()),
    }),
});
