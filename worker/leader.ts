// Only one worker may send: two would each deliver what is due and take over each other's WhatsApp connections. During a
// deploy the new instance runs next to the old one, so it holds back until the old one lets go. The right to send is a
// PostgreSQL session advisory lock, which the database also frees when its holder's connection dies.
import type { SQL } from "bun"
import { LEADER_CHECK_MS, LEADER_POLL_MS, LEADER_QUERY_TIMEOUT_MS, LEADER_WAITING_ALERT_MS } from "../src/limits"

/** The first key of the two-key advisory lock (2, 3 and 4 are taken by transaction locks elsewhere). */
const LOCK_CLASS = 5

type Options = {
    /** A client of its own: one connection that is never recycled, as the lock lives exactly as long as it does. */
    connect: () => SQL
    key?: number
    pollMs?: number
    checkMs?: number
    waitingAlertMs?: number
    /** Called once per wait that gets long. */
    onWaiting?: () => void
    /** Called each time the lock is taken. */
    onHeld?: () => void
}

const within = <T>(p: PromiseLike<T>, ms: number) => {
    let t: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => (t = setTimeout(() => reject(new Error("database did not answer")), ms)))
    return Promise.race([p, late]).finally(() => clearTimeout(t))
}

export class Leadership {
    held = false
    private client: SQL | null = null
    private waiters: (() => void)[] = []
    private stopped = false
    private wake = () => { }
    private running: Promise<void> = Promise.resolve()

    constructor(private opts: Options) { }

    start() {
        this.running = this.loop()
    }

    /** Resolves as soon as this process holds the lock (at once if it does). */
    whenHeld(): Promise<void> {
        return this.held ? Promise.resolve() : new Promise((r) => this.waiters.push(r))
    }

    /** Stops asking and frees the lock. */
    async release() {
        this.stopped = true
        this.held = false
        this.wake()
        await this.running
        await this.disconnect()
    }

    private async disconnect() {
        const client = this.client
        this.client = null
        // Closing the connection is what frees the lock.
        await client?.close({ timeout: 1 }).catch(() => { })
    }

    private async loop() {
        const { key = 1, pollMs = LEADER_POLL_MS, checkMs = LEADER_CHECK_MS, waitingAlertMs = LEADER_WAITING_ALERT_MS } = this.opts
        let waitingSince = Date.now()
        let alerted = false
        while (!this.stopped) {
            try {
                const sql = (this.client ??= this.opts.connect())
                if (this.held) {
                    // A reconnect is a new database session, which does not have the lock.
                    const [row] = await within(sql`select exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and classid = ${LOCK_CLASS} and objid = ${key} and granted) as ok`, LEADER_QUERY_TIMEOUT_MS)
                    if (!row.ok) this.held = false
                } else {
                    const [row] = await within(sql`select pg_try_advisory_lock(${LOCK_CLASS}, ${key}) as ok`, LEADER_QUERY_TIMEOUT_MS)
                    if (row.ok && !this.stopped) {
                        this.held = true
                        alerted = false
                        for (const resolve of this.waiters.splice(0)) resolve()
                        this.opts.onHeld?.()
                    }
                }
            } catch (e) {
                console.error("worker: send lock:", e instanceof Error ? e.message : e)
                this.held = false
                await this.disconnect()
            }
            if (this.held) waitingSince = Date.now()
            else if (!alerted && Date.now() - waitingSince >= waitingAlertMs) {
                alerted = true
                this.opts.onWaiting?.()
            }
            if (this.stopped) break
            await new Promise<void>((resolve) => {
                const t = setTimeout(resolve, this.held ? checkMs : pollMs)
                this.wake = () => (clearTimeout(t), resolve())
            })
        }
    }
}
