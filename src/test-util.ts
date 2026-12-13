import { afterEach, beforeEach, spyOn } from "bun:test";
import { sign } from "cookie-signature";
import { sql } from "kysely";
import { db } from "../db";
import { grantFreeCredits } from "./credits";
import { acceptTerms } from "./terms";

const created: number[] = [];
const clients: string[] = [];
const bearers = new Map<number, string>();

const TEST_EMAIL = "test-%@example.invalid";

/** afterAll does not run when a test run is interrupted or killed, so the first makeUser of every run also removes test users
 * older than an hour (never younger ones: another test run may be using them). Deleting a user cascades to credits etc. */
let swept: Promise<unknown> | undefined;
const sweepStale = () =>
    (swept ??= db
        .deleteFrom("users")
        .where("email", "like", TEST_EMAIL)
        .where("created_at", "<", sql<Date>`now() - interval '1 hour'`)
        .execute());

/** Inserts a throwaway user (removed in afterAll). Tests run against the live DB, so only these rows are touched. */
export const makeUser = async ({ acceptTerms: accepted = true, active = true } = {}) => {
    await sweepStale();
    const u = await db
        .insertInto("users")
        .values({ email: `test-${crypto.randomUUID()}@example.invalid`, activated_at: active ? new Date() : null })
        .returning("user_id")
        .executeTakeFirstOrThrow();
    created.push(u.user_id);
    await grantFreeCredits(u.user_id); // like a real signup: the free credits
    if (accepted) await acceptTerms(u.user_id); // dashboard users have accepted the terms
    return u;
};

/** A user with a paired device, as sending and testing need. */
export const makeSetUpUser = async () => {
    const u = await makeUser();
    await db.insertInto("devices").values({ user_id: u.user_id, name: "setup", paired: true }).execute();
    return u;
};

/** Removes a user a test created through the app (e.g. a Google login) with the others. */
export const trackUser = (user_id: number) => created.push(user_id);

/** Removes everything this test process created. Registered once for the whole run by `src/test-setup.ts` (bunfig preload):
 * `bun test` loads this module once, so an afterAll declared here would only run after the first file that imports it
 * and leave every later file's users and OAuth clients behind. */
export const cleanup = async () => {
    const users = created.splice(0);
    const ids = clients.splice(0);
    bearers.clear();
    if (users.length) await db.deleteFrom("users").where("user_id", "in", users).execute();
    if (ids.length) await db.deleteFrom("oauth_clients").where("client_id", "in", ids).execute();
};

export const timezoneOf = async (user_id: number) =>
    (await db.selectFrom("users").select("timezone").where("user_id", "=", user_id).executeTakeFirstOrThrow()).timezone;

/** A valid signed session cookie header for `user_id`. */
export const cookieFor = (user_id: number) =>
    `session=${encodeURIComponent(sign(JSON.stringify({ timestamp: Date.now(), user_id }), process.env.COOKIE_SECRET!))}`;

/** A live OAuth access token for `user_id` (inserted directly; the client row is removed in afterAll). */
export const bearerFor = async (user_id: number) => {
    const cached = bearers.get(user_id);
    if (cached) return cached;
    const client_id = crypto.randomUUID();
    clients.push(client_id);
    await db.insertInto("oauth_clients").values({ client_id, client_name: "Test app", redirect_uris: sql`'{"https://example.test/cb"}'::text[]` as unknown as string[] }).execute();
    const access = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const sha = (v: string) => new Bun.CryptoHasher("sha256").update(v).digest("hex");
    await db
        .insertInto("oauth_tokens")
        .values({ user_id, client_id, access_hash: sha(access), access_expires_at: new Date(Date.now() + 3600_000), refresh_hash: sha(access + "r"), refresh_expires_at: new Date(Date.now() + 3600_000) })
        .execute();
    bearers.set(user_id, access);
    return access;
};

/** Registers a client through the real endpoint (removed in afterAll). */
export const trackClient = (client_id: string) => clients.push(client_id);

/**
 * Records `n` messages sent at `at` (default now), one credit each, as `sent` rows alone: their ids are fresh ones of the
 * run_at sequence, and there is no run behind them.
 */
export const spendCredits = async (user_id: number, n: number, at?: Date) => {
    await sql`
        insert into sent (run_at_id, user_id, status, created_at)
        select nextval(pg_get_serial_sequence('run_at', 'run_at_id')), ${user_id}::int, 'sent', coalesce(${at ?? null}::timestamptz, now())
        from generate_series(1, ${n}::int)
    `.execute(db);
};

/**
 * Makes writes of one user's rows in `table` fail, as a full database or a missing migration would, until the returned
 * function is called. Reads keep working.
 */
export const failWrites = async (table: "schedules" | "sent", user_id: number, on: "insert" | "update" = "insert") => {
    const name = `fail_${table}_${on}_${user_id}`;
    await sql.raw(`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'writes fail (test)'; end $$`).execute(db);
    await sql.raw(`create trigger ${name} before ${on} on ${table} for each row when (new.user_id = ${Number(user_id)}) execute function ${name}()`).execute(db);
    return async () => {
        await sql.raw(`drop function if exists ${name}() cascade`).execute(db);
    };
};

/**
 * Keeps what a test file's expected failures log out of the test output. Call it at the top level of the file.
 */
export const quietConsole = (...methods: ("error" | "log")[]) => {
    let spies: { mockRestore(): void }[] = [];
    beforeEach(() => {
        spies = (methods.length ? methods : (["error"] as const)).map((m) => spyOn(console, m).mockImplementation(() => {}));
    });
    afterEach(() => spies.forEach((s) => s.mockRestore()));
};

/** An email without the `em` tags of its links (src/funnel.ts), to compare with its template. */
export const untagged = <T extends { text: string; html?: string }>(e: T): T => {
    const strip = (s: string) => s.replace(/(\?|&amp;|&)em=[0-9a-f-]{36}/g, "")
    return { ...e, text: strip(e.text), ...(e.html !== undefined && { html: strip(e.html) }) }
}
