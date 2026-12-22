import { expect, test } from "bun:test"
import { rm } from "node:fs/promises"
import app from "./app"
import { asset } from "./assets"
import { mediaHash } from "./media"
import { cookieFor, makeUser } from "./test-util"

const FOREVER = "public, max-age=31536000, immutable"
const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers })
const hashOf = async (res: Response) => mediaHash(new Uint8Array(await res.arrayBuffer()))

test("an asset URL carries the hash of the served bytes and is cached forever", async () => {
    const url = asset("/style.css")
    expect(url).toMatch(/^\/style\.css\?v=[0-9A-Za-z]{16}$/)
    const res = await get(url)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toStartWith("text/css")
    expect(res.headers.get("cache-control")).toBe(FOREVER)
    expect(url).toEndWith(await hashOf(res))
})

test("without the current hash a file is checked on every use: ETag, then an empty 304", async () => {
    for (const path of ["/style.css", "/style.css?v=0000000000000000", "/favicon.ico", "/logo.png", "/logo-64.png", "/firebase-messaging-sw.js"]) {
        const res = await get(path)
        expect([path, res.status, res.headers.get("cache-control")]).toEqual([path, 200, "no-cache"])
        const etag = res.headers.get("etag")!
        expect(etag).toBe(`W/"${await hashOf(res)}"`)
        // A proxy may hand the tag back strong, or among others.
        for (const sent of [etag, etag.slice(2), `"other", ${etag}`]) {
            const again = await get(path, { "if-none-match": sent })
            expect([again.status, again.headers.get("etag"), again.headers.get("cache-control")]).toEqual([304, etag, "no-cache"])
            expect((await again.arrayBuffer()).byteLength).toBe(0)
        }
        expect((await get(path, { "if-none-match": `W/"stale"` })).status).toBe(200)
    }
})

test("content types", async () => {
    const types = { "/favicon.ico": "image/png", "/logo.svg": "image/svg+xml", "/qrcode.mjs": "text/javascript", "/lang-menu.js": "text/javascript", "/walkthrough/schedule/slideshow.json": "application/json" }
    for (const [path, type] of Object.entries(types)) expect((await get(path)).headers.get("content-type")).toStartWith(type)
})

test("the stylesheet points at the versioned background", async () => {
    expect(await (await get("/style.css")).text()).toContain(`url(${asset("/doodle.svg")})`)
})

test("a slideshow image is named by its hash, so it is cached forever as it is", async () => {
    const { slides } = (await Bun.file("public/walkthrough/schedule/slideshow.json").json()) as { slides: { image: string }[] }
    const res = await get(`/walkthrough/schedule/${slides[0]!.image}`)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("image/avif")
    expect(res.headers.get("cache-control")).toBe(FOREVER)
})

test("every file the pages load is cached forever", async () => {
    const u = await makeUser()
    const seen = new Set<string>()
    for (const page of ["/en", "/he", "/en/guide", "/he/about", "/en/pricing", "/en/feedback", "/en/dash"]) {
        const html = await (await get(page, page === "/en/dash" ? { cookie: cookieFor(u.user_id) } : {})).text()
        for (const m of html.matchAll(/(?:src|href)="(\/[^"]*\.(?:css|js|mjs|svg|png|avif)(?:\?[^"]*)?)"/g)) seen.add(m[1]!)
        // The dashboard's own files reach the client through the embedded state.
        const boot = /<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(html)
        if (boot) for (const url of Object.values((JSON.parse(boot[1]!) as { env: { assets: Record<string, string | Record<string, string>> } }).env.assets).flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) seen.add(url)
    }
    expect(seen.size).toBeGreaterThan(20)
    for (const url of seen) {
        // The bundle is generated output: unversioned only where it was never built.
        if (url === "/build/main.js" && !(await Bun.file("public/build/main.js").exists())) continue
        const res = await get(url)
        expect([url, res.status, res.headers.get("cache-control")]).toEqual([url, 200, FOREVER])
    }
})

test("a file that changes on disk gets a new URL", async () => {
    const file = "public/build/asset-test.js"
    try {
        await Bun.write(file, "one")
        const first = asset("/build/asset-test.js")
        await Bun.write(file, "second")
        expect(asset("/build/asset-test.js")).not.toBe(first)
        expect((await get(first)).headers.get("cache-control")).toBe("no-cache")
    } finally {
        await rm(file, { force: true })
    }
})

test("only public files are served", async () => {
    for (const path of ["/build/missing.js", "/walkthrough/", "/icon/%2e%2e%2f%2e%2e%2fpackage.json", "/walkthrough/..%2F..%2F.env", "/build/%2E%2E/%2E%2E/config.ts"]) {
        const res = await get(path)
        expect([path, res.status]).toEqual([path, 404])
        expect(res.headers.get("cache-control")).not.toBe(FOREVER)
    }
})
