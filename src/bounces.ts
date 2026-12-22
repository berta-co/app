// Addresses that bounced lately (a full inbox, mostly): the emails that can wait are not sent to them, so they don't bounce
// again and count against the sending domain. Read from Resend's list of sent emails each time, nothing is stored.
import { reportError } from "./discord"
import { BOUNCE_HOLD_DAYS, BOUNCE_MAX_PAGES, BOUNCE_PAGE_PAUSE_MS } from "./limits"

type Listed = { id: string; to: string[]; last_event: string; created_at: string }
type Options = { get?: (url: string, init: RequestInit) => Promise<Response>; key?: string; pauseMs?: number }

/** The addresses, lower case, of every email of the last `BOUNCE_HOLD_DAYS` that bounced. */
export async function bouncedAddresses(now = new Date(), opts: Options = {}): Promise<Set<string>> {
    const key = opts.key ?? process.env.RESEND_API_KEY
    if (!key) throw new Error("RESEND_API_KEY is not set")
    const oldest = now.getTime() - BOUNCE_HOLD_DAYS * 86_400_000
    const bounced = new Set<string>()
    let after = ""
    // Newest first, so reading stops at the first email older than the hold.
    for (let page = 0; page < BOUNCE_MAX_PAGES; page++) {
        if (page > 0) await Bun.sleep(opts.pauseMs ?? BOUNCE_PAGE_PAUSE_MS)
        const res = await (opts.get ?? fetch)(`https://api.resend.com/emails?limit=100${after}`, { headers: { Authorization: `Bearer ${key}` } })
        if (!res.ok) throw new Error(`Resend ${res.status} listing emails`)
        const { data, has_more } = (await res.json()) as { data: Listed[]; has_more: boolean }
        for (const e of data) {
            if (new Date(e.created_at).getTime() < oldest) return bounced
            if (e.last_event === "bounced") for (const to of e.to) bounced.add(to.toLowerCase())
        }
        if (!has_more || data.length === 0) break
        after = `&after=${data.at(-1)!.id}`
    }
    return bounced
}

/**
 * For one run of a job: whether an address is held back. When the list cannot be read, nobody is (the owner is told).
 * Tests inject `read`; otherwise nothing is asked of Resend under `bun test`.
 */
export async function bounceHold(now: Date, read?: () => Promise<Set<string>>): Promise<(email: string) => boolean> {
    const get = read ?? (process.env.NODE_ENV === "test" ? async () => new Set<string>() : () => bouncedAddresses(now))
    const bounced = await get().catch((e) => {
        console.error("bounces: could not be read:", e instanceof Error ? e.message : e)
        reportError("reading email bounces", e)
        return new Set<string>()
    })
    return (email) => bounced.has(email.toLowerCase())
}
