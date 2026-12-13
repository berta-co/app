// What the admin funnel records: visits and their source, the source of a new account, and clicks on links in our emails.
import { expect, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { EmailKind, funnelSettled, logEmail, Source, tagEmail, utcDay } from "./funnel"
import { makeUser } from "./test-util"

const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) Chrome/120"
let n = 0
const newIp = () => `203.0.113.${++n}`
const get = async (path: string, ip: string, headers: Record<string, string> = {}) => {
    const res = await app.request(path, { headers: { "user-agent": BROWSER, "cf-connecting-ip": ip, "accept-language": "en", ...headers } })
    await funnelSettled()
    return res
}
const visits = async () => db.selectFrom("visits").select(["visitor", "source", "signin"]).where("day", "=", utcDay()).execute()
/** The row added by `act`. */
async function added(act: () => Promise<unknown>) {
    const known = new Set((await visits()).map((v) => v.visitor))
    await act()
    return (await visits()).filter((v) => !known.has(v.visitor))
}

test("a visitor is counted once a day, with the source of the first page and a later click on sign in", async () => {
    const ip = newIp()
    const rows = await added(async () => {
        await get("/en", ip, { referer: "https://www.google.com/" })
        await get("/en/pricing", ip, { referer: "https://berta.co/en" })
    })
    expect(rows.map((r) => [r.source, r.signin])).toEqual([[Source.Search, false]])
    await get("/login", ip)
    expect((await visits()).find((v) => v.visitor === rows[0]!.visitor)).toMatchObject({ source: Source.Search, signin: true })
})

test("sources", async () => {
    const source = async (path: string, referer = "") => (await added(() => get(path, newIp(), referer ? { referer } : {})))[0]!.source
    expect(await source("/en")).toBe(Source.Direct)
    expect(await source("/en?utm_source=facebook&utm_medium=paid")).toBe(Source.Ads)
    expect(await source("/en?fbclid=abc")).toBe(Source.Ads)
    expect(await source("/en?utm_source=linkedin")).toBe(Source.Social)
    expect(await source("/en", "https://t.co/x")).toBe(Source.Social)
    expect(await source("/en", "https://www.google.co.il/")).toBe(Source.Search)
    expect(await source("/en", "https://mail.google.com/")).toBe(Source.Referrals)
    expect(await source("/en", "https://example.com/post")).toBe(Source.Referrals)
})

test("bots are not counted", async () => {
    expect(await added(() => get("/en", newIp(), { "user-agent": "Mozilla/5.0 Googlebot" }))).toEqual([])
})

test("a link in an email: the click is kept once and the visitor counts as coming from email", async () => {
    const user = await makeUser()
    const { email, token } = tagEmail({
        text: "Open: https://berta.co/en/dash?utm_source=email#setup\nStop: https://berta.co/unsubscribe/abc\n",
        html: '<a href="https://berta.co/en/dash?utm_source=email&amp;x=1#setup">a</a><a href="https://berta.co">b</a><a href="https://berta.co/unsubscribe/abc">c</a>',
    })
    expect(email.text).toBe(`Open: https://berta.co/en/dash?utm_source=email&em=${token}#setup\nStop: https://berta.co/unsubscribe/abc\n`)
    expect(email.html).toBe(`<a href="https://berta.co/en/dash?utm_source=email&amp;x=1&amp;em=${token}#setup">a</a><a href="https://berta.co">b</a><a href="https://berta.co/unsubscribe/abc">c</a>`)
    await logEmail(user.user_id, EmailKind.Pair, token)
    const clicked = async () => (await db.selectFrom("email_sends").select("clicked_at").where("token", "=", token).executeTakeFirstOrThrow()).clicked_at
    expect(await clicked()).toBeNull()
    const rows = await added(() => get(`/en/dash?em=${token}`, newIp()))
    expect(rows.map((r) => r.source)).toEqual([Source.Emails])
    const first = await clicked()
    expect(first).not.toBeNull()
    await get(`/en/dash?em=${token}`, newIp())
    expect(await clicked()).toEqual(first)
})
