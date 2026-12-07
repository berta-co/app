// Usage: bun scripts/grant.ts <email> <credits> [note...]  — gift (admin / promo) credits to an existing account.
import { db } from "../db"
import { grantCredits } from "../src/credits"
import { getBalance } from "../src/quota"

const [email, amount, ...note] = process.argv.slice(2)
const credits = Number(amount)
if (!email || !Number.isInteger(credits) || credits <= 0) throw new Error("usage: bun scripts/grant.ts <email> <credits> [note...]")
const user = await db.selectFrom("users").select("user_id").where("email", "=", email.toLowerCase()).executeTakeFirst()
if (!user) throw new Error(`no account with email ${email}`)
await grantCredits(user.user_id, credits, note.join(" ") || undefined)
console.log(`granted ${credits} credits to ${email}; balance is now ${await getBalance(user.user_id)}`)
process.exit(0)
