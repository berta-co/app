// The worker's database statement timeout (db.ts). Each case runs in a process of its own: the setting belongs to a
// process's pool, and the pool of this one is shared with every other test.
import { expect, setDefaultTimeout, test } from "bun:test"
import { WORKER_STATEMENT_TIMEOUT_MS } from "../src/limits"

setDefaultTimeout(60_000)
const root = `${import.meta.dir}/..`

/** Runs `body` in a new Bun process, against the throwaway database only, and returns what it prints as JSON. */
async function inProcess(body: string) {
    // Without it db.ts would connect to the live database.
    expect(process.env.TEST_PG_PORT).toBeTruthy()
    const code = `
        if (!process.env.TEST_PG_PORT) process.exit(2)
        const { sql } = await import("kysely")
        const { db, connectDatabase, setStatementTimeout } = await import("./db")
        const setting = async (on = db) => (await sql\`show statement_timeout\`.execute(on)).rows[0].statement_timeout
        ${body}
        process.exit(0)`
    const child = Bun.spawn([process.execPath, "-e", code], { cwd: root, env: { ...process.env }, stdout: "pipe", stderr: "pipe" })
    const [out, err, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    expect([exit, err]).toEqual([0, ""])
    return JSON.parse(out)
}

test("the worker's limit reaches the connections of its pool, also with its modules loaded, and not the send lock's", async () => {
    const out = await inProcess(`
        await Promise.all(["./worker/sending", "./worker/sessions", "./worker/authstate", "./worker/test-send", "./src/waitlist", "./src/push"].map((m) => import(m)))
        setStatementTimeout(${WORKER_STATEMENT_TIMEOUT_MS})
        const pool = await Promise.all([setting(), db.transaction().execute((trx) => setting(trx))])
        const lock = connectDatabase({ max: 1 })
        console.log(JSON.stringify({ pool, lock: (await lock\`show statement_timeout\`)[0].statement_timeout }))`)
    expect(out).toEqual({ pool: ["30s", "30s"], lock: "0" })
})

test("a query over the limit fails, and the database goes on answering, still in UTC", async () => {
    const out = await inProcess(`
        setStatementTimeout(100)
        const failed = await sql\`select pg_sleep(10)\`.execute(db).then(() => "answered", (e) => e.message)
        const zone = (await sql\`show timezone\`.execute(db)).rows[0].TimeZone
        console.log(JSON.stringify({ failed, zone, after: await setting() }))`)
    expect(out).toEqual({ failed: expect.stringContaining("statement timeout"), zone: "UTC", after: "100ms" })
})

test("without it (the web app, jobs, migrations) there is no limit, and it cannot be set once the database is in use", async () => {
    const out = await inProcess(`
        const before = await setting()
        let late = "set"
        try { setStatementTimeout(100) } catch (e) { late = e.message }
        console.log(JSON.stringify({ before, late }))`)
    expect(out).toEqual({ before: "0", late: expect.stringContaining("already in use") })
})

test("the worker sets it, and nothing else does", async () => {
    const callers: string[] = []
    for await (const file of new Bun.Glob("{src,job,worker,migrations,scripts}/**/*.{ts,tsx}").scan(root)) {
        if (!file.endsWith(".test.ts") && (await Bun.file(`${root}/${file}`).text()).includes("setStatementTimeout(")) callers.push(file)
    }
    expect(callers).toEqual(["worker/wa.ts"])
    expect(await Bun.file(`${root}/worker/wa.ts`).text()).toContain("\nsetStatementTimeout(WORKER_STATEMENT_TIMEOUT_MS)\n")
})
