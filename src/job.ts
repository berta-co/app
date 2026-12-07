// How every scheduled job (job/*.ts, app.yml) runs: once, with its result in the log, a failure reported, and nothing
// lost on exit.
import { db } from "../db"
import { flushDiscord, reportError } from "./discord"
import { JOB_FLUSH_MS } from "./limits"
import { flushPush } from "./push"

/** Runs a job's task and waits for its alerts and pushes. 1 when it failed (and the owner was told). */
export async function runTask(name: string, task: () => Promise<unknown>): Promise<0 | 1> {
    let code: 0 | 1 = 0
    try {
        console.log(`job ${name}:`, JSON.stringify(await task()))
    } catch (e) {
        console.error(`job ${name} failed:`, e)
        reportError(`job ${name}`, e)
        code = 1
    }
    await Promise.race([Promise.all([flushPush(), flushDiscord()]), Bun.sleep(JOB_FLUSH_MS)])
    return code
}

/** The whole process of `bun job/<name>.ts`. */
export async function runJob(name: string, task: () => Promise<unknown>): Promise<never> {
    process.on("uncaughtException", (e) => (console.error("uncaught exception:", e), reportError(`job ${name}`, e)))
    process.on("unhandledRejection", (e) => (console.error("unhandled rejection:", e), reportError(`job ${name}`, e)))
    const code = await runTask(name, task)
    await db.destroy().catch(() => {})
    process.exit(code)
}
