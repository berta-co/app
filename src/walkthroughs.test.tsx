import { expect, test } from "bun:test"
import { mediaHash } from "./media"
import app from "./app"
import { langs, LANGS } from "./i18n/langs"
import { Slideshow } from "./slideshow"
import { WALKTHROUGHS } from "./walkthroughs"

const html = async (path: string) => await (await app.request(path)).text()

test("every language has every walkthrough, with the same steps, and its pictures are served", async () => {
    for (const lang of LANGS) {
        for (const [id, { data, base }] of Object.entries(WALKTHROUGHS[lang])) {
            const english = WALKTHROUGHS.en[id as keyof (typeof WALKTHROUGHS)["en"]]
            expect(data.slides).toHaveLength(english.data.slides.length)
            if (lang !== "en") {
                expect(base).toContain(`/${lang}/`)
                expect(data.slides[0]!.caption).not.toEqual(english.data.slides[0]!.caption)
            }
            for (const s of data.slides) {
                const res = await app.request(base + s.image)
                expect(res.status).toBe(200)
                expect(s.image).toBe(`${mediaHash(new Uint8Array(await res.arrayBuffer()))}.avif`)
            }
        }
    }
})

test("the guide shows the pictures of the page's language", async () => {
    for (const lang of LANGS) {
        const guide = await html(`/${lang}/guide`)
        for (const { data, base } of Object.values(WALKTHROUGHS[lang])) expect(guide).toContain(base + data.slides[0]!.image)
    }
})

test("the player's labels are in the page's language", () => {
    const { data, base } = WALKTHROUGHS.he.schedule
    const out = String(<Slideshow data={data} base={base} lang="he" />)
    const t = langs.he.slideshow
    for (const label of [t.replay, t.previous, t.next, t.step(1), t.position(1, data.slides.length)]) expect(out).toContain(`aria-label="${label}"`)
    expect(out).not.toContain('aria-label="Next step"')
})
