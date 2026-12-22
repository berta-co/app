// The static files and how browsers (and Cloudflare, which follows these headers) may cache them. A URL that names its
// bytes is cached forever: `?v=<hash>` (asset()), or a file named `<hash>.<ext>` (the slideshow images). Any other URL is
// checked on every use against the ETag. Server only: the dashboard gets its URLs in the embedded state.
import { GREETING_DESIGNS } from "./greeting-options"
import { readFileSync, statSync } from "node:fs"
import type { MiddlewareHandler } from "hono"
import { CACHE_CONTROL, mediaHash } from "./media"

/** Exact paths and folders (ending in "/") that are public. */
export const ASSET_PATHS = [
    "/style.css", "/doodle.svg", "/logo.svg", "/logo.png", "/logo-64.png", "/logo-256.png", "/favicon.ico",
    "/llms.txt", "/login.js", "/import-contacts.js", "/lang-menu.js", "/copy.js", "/guide-hash.js", "/slideshow.js", "/github-stars.js", "/animation.js", "/animation.css",
    "/admin-funnel.js",
    "/dodo-checkout.js", // vendored dodopayments-checkout@2.1.1 (UMD)
    "/qrcode.mjs", "/firebase-messaging.js", "/firebase-messaging-sw.js",
    "/build/", // the dashboard client bundle (bun run build:client)
    "/walkthrough/", "/tutorial/", // slideshows (walkthrough/run.ts)
    "/icon/",
    "/og/", // the pictures of shared links (walkthrough/og.tsx)
    "/blog-images/",
    "/greetings/", // the onboarding's greeting pictures (scripts/greeting-images.ts) // the first posts' social pictures, for links shared before the blog moved to the database
]
/** Files that are not at `public/<path>`. */
const SOURCES: Record<string, string> = {
    "/logo.svg": "logo.svg",
    "/favicon.ico": "public/logo-64.png", // PNG bytes: connector UIs (ChatGPT) fetch /favicon.ico and cannot render the SVG
}

type Asset = { stamp: string; body: Uint8Array<ArrayBuffer>; hash: string; type: string }
const cache = new Map<string, Asset>()

/** The file served at `path`, read again only after it changed on disk (development); undefined if there is none. */
function load(path: string): Asset | undefined {
    const listed = ASSET_PATHS.some((p) => (p.endsWith("/") ? path.startsWith(p) : path === p))
    if (!listed || !/^[\w./-]+$/.test(path) || path.includes("..")) return
    const source = SOURCES[path] ?? `public${path}`
    const stat = statSync(source, { throwIfNoEntry: false })
    if (!stat?.isFile()) return
    // A stylesheet names its background by URL, so it changes with that file too.
    const background = path.endsWith(".css") ? asset("/doodle.svg") : ""
    const stamp = `${stat.mtimeMs}:${stat.size}:${background}`
    const cached = cache.get(path)
    if (cached?.stamp === stamp) return cached
    let body = new Uint8Array(readFileSync(source))
    if (background) body = new TextEncoder().encode(new TextDecoder().decode(body).replaceAll("url(/doodle.svg)", `url(${background})`))
    const loaded = { stamp, body, hash: mediaHash(body), type: Bun.file(source).type }
    cache.set(path, loaded)
    return loaded
}

/** The URL to put in a page for a public file: `<path>?v=<hash>` (the bare path if the file does not exist). */
export function asset(path: string): string {
    const found = load(path)
    return found ? `${path}?v=${found.hash}` : path
}

export const serveAsset: MiddlewareHandler = async (c, next) => {
    const path = c.req.path
    const file = c.req.method === "GET" || c.req.method === "HEAD" ? load(path) : undefined
    if (!file) return next()
    const named = c.req.query("v") === file.hash || path.slice(path.lastIndexOf("/") + 1).startsWith(`${file.hash}.`)
    // Weak: a proxy that compresses the response keeps a weak tag.
    const headers = { etag: `W/"${file.hash}"`, "cache-control": named ? CACHE_CONTROL : "no-cache" }
    if (c.req.header("if-none-match")?.includes(`"${file.hash}"`)) return c.body(null, 304, headers)
    return c.body(file.body, 200, { ...headers, "content-type": file.type })
}

/** The greeting designs' pictures, as the onboarding shows them. */
export const greetingAssets = (): Record<string, string> => Object.fromEntries(Object.values(GREETING_DESIGNS).flat().map((d) => [d, asset(`/greetings/${d}.svg`)]))
