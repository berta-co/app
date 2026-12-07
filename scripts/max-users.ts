// Usage: bun scripts/max-users.ts [max]  — shows the active and waiting users and, with a number, sets the limit.
// New signups use free spots at once; waiting users are invited by email (job/invite.ts, daily; `bun job/invite.ts` sends at once).
import { setMaxActive, waitlistStatus } from "../src/waitlist"

const [max] = process.argv.slice(2)
if (max !== undefined) await setMaxActive(max.trim() === "" ? NaN : Number(max))
const s = await waitlistStatus()
console.log(`limit ${s.max}, active ${s.active}, waiting ${s.waiting}`)
process.exit(0)
