import { afterEach, expect, setDefaultTimeout, test } from "bun:test"
import { sql } from "kysely"
import { connectDatabase, db } from "../db"
import { Leadership } from "./leader"

setDefaultTimeout(30_000)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const all: Leadership[] = []
let key = 100
const make = (k: number, onWaiting?: () => void, onHeld?: () => void) => {
    const l = new Leadership({ connect: () => connectDatabase({ max: 1, idleTimeout: 0, maxLifetime: 0 }), key: k, pollMs: 20, checkMs: 20, waitingAlertMs: 60, onWaiting, onHeld })
    all.push(l)
    l.start()
    return l
}
const until = async (f: () => boolean, ms = 3000) => {
    for (const end = Date.now() + ms; !f(); await sleep(10)) if (Date.now() > end) throw new Error("timed out")
}
afterEach(async () => {
    for (const l of all.splice(0)) await l.release()
})

test("only one holds the lock; the next takes over when it is released", async () => {
    const k = key++
    const old = make(k)
    await old.whenHeld()
    const next = make(k)
    let taken = false
    void next.whenHeld().then(() => (taken = true))
    await sleep(100)
    expect(old.held).toBe(true)
    expect(next.held).toBe(false)
    expect(taken).toBe(false)
    await old.release()
    await until(() => taken)
    expect(next.held).toBe(true)
    expect(old.held).toBe(false)
})

test("says so once when the lock is not obtained for a long time", async () => {
    const k = key++
    await make(k).whenHeld()
    let alerts = 0
    make(k, () => alerts++)
    await sleep(200)
    expect(alerts).toBe(1)
})

test("a lost database session is noticed and the lock taken again", async () => {
    const k = key++
    const l = make(k)
    await l.whenHeld()
    const holder = async () => (await sql<{ pid: number }>`select pid from pg_locks where locktype = 'advisory' and classid = 5 and objid = ${k} and granted`.execute(db)).rows[0]?.pid
    const first = (await holder())!
    await sql`select pg_terminate_backend(${first})`.execute(db)
    await until(() => !l.held)
    await until(() => l.held)
    expect(await holder()).not.toBe(first)
})

test("onHeld runs every time the lock is taken, also after it was lost", async () => {
    const k = key++
    let taken = 0
    const l = make(k, undefined, () => taken++)
    await l.whenHeld()
    await sleep(100)
    expect(taken).toBe(1)
    await sql`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and classid = 5 and objid = ${k} and granted`.execute(db)
    await until(() => taken === 2)
})
