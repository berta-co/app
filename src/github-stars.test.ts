import { afterEach, expect, test } from "bun:test"
import app from "./app"
import { setStarsFetch } from "./github-stars"

afterEach(() => setStarsFetch(async () => null))

test("the count is asked once and then remembered", async () => {
    let calls = 0
    setStarsFetch(async () => (calls++, 7))
    for (let i = 0; i < 2; i++) expect(await (await app.request("/github/stars")).json()).toEqual({ stars: 7 })
    expect(calls).toBe(1)
})

test("a failure gives no count", async () => {
    setStarsFetch(async () => {
        throw new Error("down")
    })
    expect(await (await app.request("/github/stars")).json()).toEqual({ stars: null })
})

test("the footer links to the repository in every language", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const html = await (await app.request(`/${lang}`)).text()
        expect(html).toContain('href="https://github.com/berta-co/app"')
        expect(html).toContain("data-stars")
        expect(html).toContain("/github-stars.js?v=")
    }
})
