// The removal link: a schedule may end its messages with it, and the recipient who confirms on its page (src/removal-page.tsx)
// is never sent to again by that user, nor by that WhatsApp number from any account. The block follows phone numbers, so
// re-adding the contact does not lift it, and there is no way to undo it from the app.
import { createHmac, timingSafeEqual } from "node:crypto"
import { sql, type RawBuilder } from "kysely"
import { db } from "../db"
import type { Lang } from "./i18n"
import { langs } from "./i18n/langs"
import { SITE_ORIGIN } from "./origin"
import { notifyUser } from "./push"
import { dropPending } from "./runs"

/** The API's error message for a recipient who used the removal link. */
export const OPTED_OUT_ERROR = "the recipient asked to stop receiving messages"

export class RecipientOptedOutError extends Error {
    constructor() {
        super(OPTED_OUT_ERROR)
    }
}

// ---------------------------------------------------------------------------
// The link
// ---------------------------------------------------------------------------

/** Who is asked to stop: the account and its WhatsApp number, and the number that receives. */
export type Removal = { user_id: number; sender_phone: string | null; phone: string }

// Binary, to keep the link short: user_id (4 bytes), sender and recipient numbers (8 bytes each, 0 = unknown), then a
// truncated HMAC. It never expires: the link must work however old the message is.
const CLAIMS = 20
const MAC = 12

const mac = (claims: Buffer) => {
    const s = process.env.COOKIE_SECRET
    if (!s) throw new Error("COOKIE_SECRET is not configured")
    return createHmac("sha256", `removal:${s}`).update(claims).digest().subarray(0, MAC)
}

export function removalToken(r: Removal): string {
    const claims = Buffer.alloc(CLAIMS)
    claims.writeUInt32BE(r.user_id, 0)
    claims.writeBigUInt64BE(BigInt(r.sender_phone ?? 0), 4)
    claims.writeBigUInt64BE(BigInt(r.phone), 12)
    return Buffer.concat([claims, mac(claims)]).toString("base64url")
}

/** Null when the token is malformed or forged. */
export function verifyRemovalToken(token: string): Removal | null {
    const bytes = Buffer.from(token, "base64url")
    // The round trip rejects other spellings of the same bytes (and characters the decoder skips).
    if (bytes.length !== CLAIMS + MAC || bytes.toString("base64url") !== token) return null
    const claims = bytes.subarray(0, CLAIMS)
    if (!timingSafeEqual(bytes.subarray(CLAIMS), mac(claims))) return null
    const sender = claims.readBigUInt64BE(4)
    return { user_id: claims.readUInt32BE(0), sender_phone: sender ? String(sender) : null, phone: String(claims.readBigUInt64BE(12)) }
}

export const removalUrl = (r: Removal) => `${SITE_ORIGIN}/stop/${removalToken(r)}`
/** For previews: shows where the link goes without being one that works. */
export const REMOVAL_URL_PREVIEW = `${SITE_ORIGIN}/stop/…`

/** The message with the link on its own line at the end, in the language of its template (the recipient's is unknown). */
export const withRemovalLink = (message: string, url: string, lang: Lang) => `${message}\n\n${langs[lang].removal.line(url)}`

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

type Value<T> = T | RawBuilder<unknown>

/** SQL: whether `phone` asked this user, or this sender number, to stop (values, or column references in a larger query). */
export const optedOut = (userId: Value<number>, senderPhone: Value<string | null>, phone: Value<string>) =>
    sql<boolean>`exists (select 1 from removals r where r.phone = ${phone} and (r.user_id = ${userId} or r.sender_phone = ${senderPhone}))`

/** SQL: `optedOut` for a row of `schedules` in the enclosing query. */
export const scheduleOptedOut = sql<boolean>`exists (
    select 1 from contacts rc
    join devices rd on rd.user_id = schedules.user_id and rd.device_id = schedules.device_id
    join removals r on r.phone = rc.phone and (r.user_id = schedules.user_id or r.sender_phone = rd.phone_number)
    where rc.user_id = schedules.user_id and rc.contact_id = schedules.contact_id
)`

export async function isOptedOut(r: Removal): Promise<boolean> {
    const row = await db.selectNoFrom(optedOut(r.user_id, r.sender_phone, r.phone).as("out")).executeTakeFirstOrThrow()
    return row.out
}

/**
 * Records a confirmed removal, pauses every schedule it covers and drops their pending runs (a copy the worker holds is then
 * refused). Idempotent.
 */
export async function remove(r: Removal): Promise<void> {
    const paused = await db.transaction().execute(async (trx) => {
        // The subquery gives NULL for a deleted account, whose sender number stays blocked.
        const user = sql`(select user_id from users where user_id = ${r.user_id})`
        await sql`
            insert into removals (user_id, sender_phone, phone)
            select ${user}, ${r.sender_phone}::text, ${r.phone}::text
            where not exists (select 1 from removals x where x.phone = ${r.phone} and x.sender_phone is not distinct from ${r.sender_phone}::text and x.user_id is not distinct from ${user})
            on conflict do nothing
        `.execute(trx)
        const rows = await trx
            .updateTable("schedules")
            .set({ active: false })
            .where(
                sql<boolean>`exists (
                    select 1 from contacts c, devices d
                    where c.user_id = schedules.user_id and c.contact_id = schedules.contact_id and c.phone = ${r.phone}
                      and d.user_id = schedules.user_id and d.device_id = schedules.device_id
                      and (schedules.user_id = ${r.user_id} or d.phone_number = ${r.sender_phone})
                )`,
            )
            .returning(["user_id", "schedule_id"])
            .execute()
        // The update locked the schedule rows; now their runs, as every action does.
        const byUser = Map.groupBy(rows, (s) => s.user_id)
        for (const [userId, schedules] of byUser) await dropPending(trx, userId, schedules.map((s) => s.schedule_id))
        return rows
    })
    for (const user_id of new Set([r.user_id, ...paused.map((s) => s.user_id)])) void notifyUser(user_id, "schedules")
}
