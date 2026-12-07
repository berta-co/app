// "berta.co" at the end of every sent message, until the user buys anything (credits or a limit add-on). Free and gifted
// credits are not purchases, and a refunded payment no longer counts.
import { sql, type RawBuilder } from "kysely"
import { db } from "../db"

export const MESSAGE_FOOTER = "berta.co"

export const withFooter = (message: string, footer: boolean) => (footer ? `${message}\n\n${MESSAGE_FOOTER}` : message)

/** SQL: whether the footer applies to the user `userId` (a value, or a column reference in a larger query). */
export const footerApplies = (userId: number | RawBuilder<unknown>): RawBuilder<boolean> => sql<boolean>`exists (
    select 1 from users u where u.user_id = ${userId}
        and not exists (select 1 from payments p where p.user_id = u.user_id and not exists (select 1 from refunds r where r.payment_id = p.payment_id))
)`

export async function hasFooter(userId: number): Promise<boolean> {
    const row = await db.selectNoFrom(footerApplies(userId).as("footer")).executeTakeFirstOrThrow()
    return row.footer
}
