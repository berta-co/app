// bun walkthrough/run.ts walkthrough/scripts/add-contact.yml [out-dir] [--lang he] [--mobile]
// The engine: reads a walkthrough script (a .yml, see walkthrough/README.md), runs it with Playwright against a local dev
// server and a throwaway PostgreSQL (logged in with a signed dummy cookie, no Google), and writes ONE folder (default
// public/walkthrough/<id>) with the AVIF screenshots and slideshow.json, the file the SlideShow component reads
// (src/slideshow.tsx): the screenshots, the timeline of zooms and annotations of each slide, and the captions. With
// --lang the dashboard is in that language, with the words of walkthrough/i18n/<lang>.yml (walkthrough/localize.ts), and
// the folder is public/walkthrough/<lang>/<id>.
import { sign } from "cookie-signature";
import { cp, mkdir, readdir, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { plan, type Mark, type Typing } from "./plan";
import { localize, outFolder, type Strings } from "./localize";
import { isLang, langs, LANGS } from "../src/i18n/langs";
import { mediaHash } from "../src/media";
import { startThrowawayPg } from "../src/throwaway-pg";
import type { SlideshowData } from "../src/slideshow";

/** `type`: text typed into the input as a typewriter overlay on the slide (the screenshot shows the input empty); the engine then really types it, so the next steps show it. */
export type Target = { el: string; mark?: Mark; type?: string };
/** A target on a hand-taken screenshot: where it is cannot be measured, so the script says it (0..1 fractions). */
type FixedTarget = { name: string; box?: [number, number, number, number]; mark?: Mark; type?: string };
/** How the text of a screenshot's inputs looks, in CSS pixels; `inset`: from the input's left edge to its text. */
type Font = { size: number; inset: number; color: string; family: string; weight: string };
type Step = {
    id: string;
    caption: string;
    /** Alt text of the screenshot (default: the caption without markup). */
    alt?: string;
    /** Only in the recording for this device (default: both): the steps of a phone differ, e.g. pairing by link code. */
    only?: "desktop" | "mobile";
    /** Page to open first (path on the dev server). */
    url?: string;
    /** Selector to wait for before the screenshot. */
    wait?: string;
    /** Elements to point at: their bounding boxes are measured right before the screenshot. With `screenshot`: FixedTarget. */
    targets?: (string | Target | FixedTarget)[];
    /** A hand-taken screenshot (PNG, relative to the repository root) used instead of the browser's; its size must be the viewport at 2x. */
    screenshot?: string;
    /** With `screenshot`: needed by targets that `type`. */
    font?: Font;
    /** Opens berta's OAuth consent page as an app of this name would (registers it first). */
    consent?: string;
    /** The phone scanned the code: the throwaway device being paired gets this number and the open dialog is told so, before the screenshot. */
    paired?: string;
    /** Actions done BEFORE the screenshot (e.g. fill a whole form so one slide can pan across its fields). */
    before?: Action[];
    /** Done after the screenshot, so the next step shows the result. */
    action?: Action["action"];
    el?: string;
    value?: string;
};
/** `upload`: `value` is the file to choose in the file input `el`, relative to the repository root. `scroll`: centres `el`.
 * `pair` (only in `before`): once `el` (the dialog's code) shows, the device is paired with the number `value`. */
export type Action = { action: "click" | "type" | "select" | "upload" | "scroll" | "pair"; el: string; value?: string };
/** `out`: the folder to write, relative to the repository root (default public/walkthrough/<id>). */
/** `device`: the phone number of a paired device the account starts with (most of the dashboard is locked without one). */
export type Script = { id: string; title: string; intro?: string; out?: string; viewport?: { width: number; height: number }; lang?: string; device?: string; steps: Step[] };

const root = resolve(import.meta.dir, "..");
/** The picture uploaded last: what the browser is shown for the media host (the server keeps uploads in memory). */
let uploaded: string | undefined;

const perform = async (page: { locator: (s: string) => any }, a: Action) => {
    const el = page.locator(a.el).first();
    if (a.action === "upload") await el.setInputFiles((uploaded = resolve(root, a.value ?? "")));
    else if (a.action === "scroll") await el.evaluate((e: any) => e.scrollIntoView({ block: "center" }));
    else if (a.action === "click") await el.click();
    else if (a.action === "type") await el.pressSequentially(a.value ?? "", { delay: 20 });
    else await el.selectOption(a.value ?? "");
};

const args = process.argv.slice(2);
const mobileFlag = args.indexOf("--mobile");
const mobile = mobileFlag >= 0;
if (mobile) args.splice(mobileFlag, 1);
const flag = args.indexOf("--lang");
const lang = flag < 0 ? "en" : args.splice(flag, 2)[1];
const [scriptPath, outArg] = args;
if (!scriptPath || !isLang(lang)) throw new Error(`usage: bun walkthrough/run.ts <script.yml> [out-dir] [--lang ${LANGS.join("|")}] [--mobile]`);
const words = lang === "en" ? undefined : (Bun.YAML.parse(await Bun.file(`${import.meta.dir}/i18n/${lang}.yml`).text()) as Strings);
const script = localize(Bun.YAML.parse(await Bun.file(scriptPath).text()) as Script, lang, words);
if (mobile) {
    if (script.out) throw new Error(`${script.id}: hand-taken screenshots are desktop only`);
    script.steps = script.steps.filter((s) => s.only !== "desktop");
} else script.steps = script.steps.filter((s) => s.only !== "mobile");
const { dir, locale } = langs[lang];
const out = outArg ?? resolve(root, outFolder(script, lang, mobile));
// A phone: a narrow touch screen (so the dashboard is in its phone layout and pairs by link code).
const viewport = mobile ? { width: 390, height: 844 } : (script.viewport ?? { width: 1280, height: 800 });
const scale = 2;

// Hand-taken screenshots are checked before anything starts, all problems at once.
const problems: string[] = [];
for (const s of script.steps) {
    if (!s.screenshot) continue;
    const file = resolve(root, s.screenshot);
    if (!(await Bun.file(file).exists())) {
        problems.push(`${s.screenshot}: missing`);
        continue;
    }
    const { width, height } = await sharp(file).metadata();
    if (width !== viewport.width * scale || height !== viewport.height * scale) problems.push(`${s.screenshot}: is ${width}x${height}, must be ${viewport.width * scale}x${viewport.height * scale}`);
    for (const t of (s.targets ?? []) as FixedTarget[]) {
        if (!t.box) problems.push(`step ${s.id}: target "${t.name}" has no box yet (measure it on ${s.screenshot})`);
        if (t.type !== undefined && !s.font) problems.push(`step ${s.id}: target "${t.name}" types, so the step needs a font`);
    }
}
if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
}

// The dev server imports every language's slideshows (src/walkthroughs.ts), so it cannot start while one is missing: a new
// language starts as copies of the English folders, each replaced by its script's run (src/walkthroughs.test.tsx fails on
// a copy that is left).
// The phone's recordings (public/walkthrough/mobile/) start as copies of the computer's the same way.
for (const file of new Bun.Glob("*.yml").scanSync(`${import.meta.dir}/scripts`)) {
    const other = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/scripts/${file}`).text()) as Script;
    for (const l of LANGS) {
        for (const phone of other.out ? [false] : [false, true]) {
            const folder = resolve(root, outFolder(other, l, phone));
            if (!(await Bun.file(`${folder}/slideshow.json`).exists())) await cp(resolve(root, outFolder(other, l)), folder, { recursive: true });
        }
    }
}

const secret = crypto.randomUUID();
const pg = await startThrowawayPg();
let server: ReturnType<typeof Bun.spawn> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
    // db.ts picks its connection from these when it is imported.
    process.env.TEST_PG_PORT = String(pg.port);
    process.env.COOKIE_SECRET = secret;
    const { db } = await import("../db");
    const { grantFreeCredits } = await import("../src/credits");
    const user = await db.insertInto("users").values({ email: "walkthrough@example.invalid", activated_at: new Date() }).returning("user_id").executeTakeFirstOrThrow();
    await grantFreeCredits(user.user_id);
    const { acceptTerms } = await import("../src/terms");
    await acceptTerms(user.user_id);
    // The onboarding gate (src/onboarding.ts) closes the dashboard for a new account: the walkthrough user has been through it.
    await db.insertInto("onboarding_steps").values([2, 4, 5, 6].map((step) => ({ user_id: user.user_id, step }))).execute();
    if (script.device) await db.insertInto("devices").values({ user_id: user.user_id, name: words?.text["My phone"] ?? "My phone", phone_number: script.device, paired: true }).execute();

    await Bun.$`bun run build:client`.quiet();
    const port = 30000 + Math.floor(Math.random() * 20000);
    const base = `http://127.0.0.1:${port}`;
    server = Bun.spawn(["bun", "walkthrough/server.ts"], {
        env: { ...process.env, PORT: String(port), NODE_ENV: "development", R2_ACCESS_KEY_ID: "", R2_SECRET: "" },
        stdout: "ignore",
        stderr: "inherit",
    });
    for (let i = 0; ; i++) {
        if (await fetch(base + "/about").then((r) => r.ok, () => false)) break;
        if (i > 100) throw new Error("the dev server did not start");
        await Bun.sleep(100);
    }

    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true,
        // Chrome's own widgets (date and time fields) follow the browser's language, not the page's.
        ...(lang !== "en" && { args: [`--lang=${locale}`], env: { ...process.env, LANGUAGE: locale } }),
    });
    const context = await browser.newContext({ viewport, ...(mobile && { isMobile: true, hasTouch: true }), locale: lang === "en" ? "en-US" : locale, deviceScaleFactor: scale, ...(words?.timezone && { timezoneId: words.timezone }) });
    const cookie = sign(JSON.stringify({ timestamp: Date.now(), user_id: user.user_id }), secret);
    await context.addCookies([
        { name: "session", value: encodeURIComponent(cookie), url: base },
        { name: "lang", value: lang, url: base },
    ]);
    const { config } = await import("../config");
    await context.route(`${config.media.publicBaseUrl}/**`, (route) => (uploaded ? route.fulfill({ path: uploaded, contentType: "image/png" }) : route.abort()));
    // The "live updates" notice is not part of what the walkthroughs explain.
    await context.addInitScript(
        `addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "#live-notice{display:none!important}"; document.head.append(st) })`,
    );
    // There is no worker: the pairing dialog's socket is answered here with a harmless code (never a real pairing code, the
    // screenshots are public).
    let pairing: { device_id: number; send: (message: string) => void } | undefined;
    await context.routeWebSocket(/\/wa\/pair/, (ws) => {
        pairing = { device_id: Number(new URL(ws.url()).searchParams.get("device_id")), send: (m) => ws.send(m) };
        // The shape and length of a real code, so it looks like one, but it leads to the guide.
        pairing.send(JSON.stringify({ type: "qr", qr: `https://berta.co/${lang}/guide#${"example-pairing-code,".repeat(9)}` }));
    });
    // A phone pairs by link code: the worker's answers are made here (a harmless code, never a real one).
    let linked = false;
    if (mobile) {
        await context.route(/\/dash\/devices\/\d+\/pair-code/, (route) => route.fulfill({ json: { code: "WALK1234", expires_in: 160 } }));
        await context.route(/\/dash\/devices\/\d+\/pairing/, (route) => route.fulfill({ json: { status: linked ? "paired" : "waiting" } }));
    }
    const page = await context.newPage();

    // Everything is written next to `out` and swapped in at the end: a failed run keeps the previous walkthrough (which the
    // dev server imports).
    const tmp = `${out}.tmp`;
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    // What the worker does after a scan: the device gets the number and the open dialog is told so.
    const pair = async (phone: string, step: string) => {
        if (mobile) {
            const { device_id: id } = await db.selectFrom("devices").select("device_id").where("paired", "=", false).orderBy("device_id", "desc").executeTakeFirstOrThrow();
            await db.updateTable("devices").set({ phone_number: phone, paired: true }).where("device_id", "=", id).execute();
            linked = true;
            return;
        }
        if (!pairing) throw new Error(`step ${step}: no pairing dialog was opened`);
        await db.updateTable("devices").set({ phone_number: phone, paired: true }).where("device_id", "=", pairing.device_id).execute();
        pairing.send(JSON.stringify({ type: "paired", device_id: pairing.device_id, phone_number: phone }));
    };
    const steps: SlideshowData["slides"] = [];
    const save = async (i: number, s: Step, png: string | Buffer, targets: Parameters<typeof plan>[0]) => {
        const avif = await sharp(png).avif({ quality: 80, effort: 6, chromaSubsampling: "4:4:4" }).toBuffer();
        // Named by its bytes, like user images: the server lets browsers cache it forever.
        const image = `${mediaHash(avif)}.avif`;
        await Bun.write(`${tmp}/${image}`, avif);
        const { width, height } = await sharp(png).metadata();
        steps.push({ id: s.id, image, width, height, alt: s.alt ?? s.caption.replace(/<[^>]+>/g, ""), caption: s.caption, timeline: plan(targets, i + 1, dir === "rtl" && !s.screenshot) });
    };
    for (const [i, s] of script.steps.entries()) {
        if (s.screenshot) {
            const file = resolve(root, s.screenshot);
            const fixed = (s.targets ?? []) as FixedTarget[];
            // The picture has the text already: the inside of each input that types is painted over with its own background
            // (sampled near its far end), so the typewriter writes into an empty field.
            const blanks = [];
            for (const t of fixed) {
                if (t.type === undefined) continue;
                const [x, y, w, h] = t.box!;
                const edge = 4 * scale; // keeps the input's border and rounded corners
                const area = { left: Math.round(x * viewport.width * scale) + edge, top: Math.round(y * viewport.height * scale) + edge, width: Math.round(w * viewport.width * scale) - 2 * edge, height: Math.round(h * viewport.height * scale) - 2 * edge };
                const pixel = await sharp(file).extract({ left: area.left + area.width - edge, top: area.top + Math.round(area.height / 2), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
                const background = { r: pixel[0]!, g: pixel[1]!, b: pixel[2]! };
                blanks.push({ input: { create: { width: area.width, height: area.height, channels: 3 as const, background } }, left: area.left, top: area.top });
            }
            const f = (n: number) => Math.round((n / viewport.width) * 1e5) / 1e5;
            await save(i, s, await sharp(file).composite(blanks).png().toBuffer(), fixed.map((t) => ({
                box: t.box!,
                mark: t.mark ?? "circle",
                typing: t.type === undefined ? undefined : { text: t.type, ...s.font!, size: f(s.font!.size), inset: f(s.font!.inset) },
            })));
            continue;
        }
        if (s.consent) {
            const redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect";
            const res = await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: s.consent, redirect_uris: [redirect_uri] }) });
            if (!res.ok) throw new Error(`step ${s.id}: registering the app failed (${res.status})`);
            const { client_id } = (await res.json()) as { client_id: string };
            // Any well formed PKCE challenge: the page is only looked at.
            const query = new URLSearchParams({ client_id, redirect_uri, response_type: "code", code_challenge: "A".repeat(43), code_challenge_method: "S256", state: "walkthrough" });
            await page.goto(`${base}/oauth/authorize?${query}`);
        }
        if (s.url) await page.goto(base + s.url);
        if (s.paired) await pair(s.paired, s.id);
        if (s.wait) await page.locator(s.wait).first().waitFor();
        for (const a of s.before ?? []) {
            if (a.action !== "pair") {
                await perform(page, a);
                continue;
            }
            await page.locator(a.el).first().waitFor();
            await pair(a.value ?? "", s.id);
            await page.locator("dialog#pair").waitFor({ state: "hidden" });
        }
        await page.waitForLoadState("networkidle");
        const targets: Parameters<typeof plan>[0] = [];
        const typed: Action[] = [];
        for (const t of (s.targets ?? []) as (string | Target)[]) {
            const { el, mark, type } = typeof t === "string" ? ({ el: t } as Target) : t;
            const loc = page.locator(el).first();
            const box = await loc.boundingBox();
            if (!box) throw new Error(`step ${s.id}: target ${el} is not visible`);
            const bbox = [box.x / viewport.width, box.y / viewport.height, box.width / viewport.width, box.height / viewport.height].map((n) => Math.round(n * 1e4) / 1e4);
            let typing: Typing | undefined;
            if (type !== undefined) {
                const st = await loc.evaluate((e: unknown, text: string) => {
                    // Runs in the browser (no DOM types in this project). The placeholder is cleared so the overlay text
                    // does not print on top of it; typing replaces it anyway.
                    (e as any).placeholder = "";
                    const s = (globalThis as any).getComputedStyle(e);
                    // A textarea writes on its first line, not in its middle: where that line is, from the top of the box.
                    const line = (e as any).tagName === "TEXTAREA" ? { top: parseFloat(s.paddingTop) + parseFloat(s.borderTopWidth), height: parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2 } : null;
                    // An empty `dir="auto"` field is left to right: its direction is the one it takes with the text in it.
                    (e as any).value = text;
                    const rtl = s.direction === "rtl";
                    (e as any).value = "";
                    const inset = rtl ? parseFloat(s.paddingRight) + parseFloat(s.borderRightWidth) : parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth);
                    return { line, size: parseFloat(s.fontSize), color: s.color as string, family: s.fontFamily as string, weight: s.fontWeight as string, inset, rtl };
                }, type);
                const f = (n: number) => Math.round((n / viewport.width) * 1e5) / 1e5;
                typing = { text: type, size: f(st.size), color: st.color, family: st.family, weight: st.weight, inset: f(st.inset), ...(st.rtl && { rtl: true }) };
                if (st.line) {
                    const v = (n: number) => Math.round((n / viewport.height) * 1e4) / 1e4;
                    typing.box = [bbox[0]!, v(box.y + st.line.top), bbox[2]!, v(st.line.height)];
                }
                typed.push({ action: "type", el, value: type });
            }
            targets.push({ box: bbox as [number, number, number, number], mark: mark ?? (type !== undefined ? "none" : "circle"), typing });
        }
        await save(i, s, await page.screenshot(), targets);
        for (const a of typed) await perform(page, a);
        if (s.action) {
            if (!s.el) throw new Error(`step ${s.id}: action ${s.action} needs el`);
            await perform(page, { action: s.action, el: s.el, value: s.value });
        }
    }
    await Bun.write(`${tmp}/slideshow.json`, JSON.stringify({ title: script.title, slides: steps }, null, 2) + "\n");
    // Keep the folder itself (the Vite dev server loses track of a recreated public/ folder): replace its files.
    await mkdir(out, { recursive: true });
    for (const f of await readdir(out)) await rm(`${out}/${f}`, { recursive: true, force: true });
    for (const f of await readdir(tmp)) await rename(`${tmp}/${f}`, `${out}/${f}`);
    await rm(tmp, { recursive: true, force: true });
    console.log(`${script.id}: ${steps.length} steps -> ${out}`);
} catch (e) {
    console.error(e);
    process.exitCode = 1;
} finally {
    await browser?.close();
    server?.kill();
    await pg.stop();
    process.exit(process.exitCode ?? 0);
}
