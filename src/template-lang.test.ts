// Every template says which language it is written in; nothing on the server guesses it from the text.
import { LANGS } from "./i18n/langs"
import { expect, test } from "bun:test"
import { db } from "../db"
import app from "./app"
import { addTemplate, editTemplate, listTemplates } from "./api"
import { cookieFor, makeSetUpUser as makeUser } from "./test-util"
import { createWelcomeTemplate } from "./welcome"

const BASE = "http://x"
const langOf = async (template_id: number) => (await db.selectFrom("templates").select("lang").where("template_id", "=", template_id).executeTakeFirstOrThrow()).lang

test("a template is stored and listed with the language given, whatever its text looks like", async () => {
    const u = await makeUser()
    const added = await addTemplate(u.user_id, { name: "n", body: "מזל טוב", lang: "en" }, BASE)
    expect(added.lang).toBe("en")
    expect((await listTemplates(u.user_id, BASE))[0]!.lang).toBe("en")
})

test("adding needs a supported language", async () => {
    const u = await makeUser()
    await expect(addTemplate(u.user_id, { name: "n", body: "hi" }, BASE)).rejects.toThrow("lang")
    await expect(addTemplate(u.user_id, { name: "n", body: "hi", lang: "fr" }, BASE)).rejects.toThrow("lang")
})

test("an edit changes the language, and leaves it alone when it does not mention it", async () => {
    const u = await makeUser()
    const { template_id } = await addTemplate(u.user_id, { name: "n", body: "hi", lang: "en" }, BASE)
    expect((await editTemplate(u.user_id, { template_id, name: "n", body: "hi", lang: "he" })).lang).toBe("he")
    expect((await editTemplate(u.user_id, { template_id, name: "n2", body: "hi" })).lang).toBe("he")
    expect(await langOf(template_id)).toBe("he")
})

test("the web API takes and saves the language", async () => {
    const u = await makeUser()
    const send = (method: string, path: string, body: unknown) =>
        app.request(path, { method, headers: { cookie: cookieFor(u.user_id), "content-type": "application/json" }, body: JSON.stringify(body) })
    const res = await send("POST", "/api/template", { name: "n", body: "hi", lang: "he" })
    expect(res.status).toBe(201)
    const { template_id } = (await res.json()) as { template_id: number }
    expect((await send("PUT", `/api/template/${template_id}`, { name: "n", body: "hi", lang: "en" })).status).toBe(200)
    expect(await langOf(template_id)).toBe("en")
    expect((await send("POST", "/api/template", { name: "n", body: "hi" })).status).toBe(400)
})

test("a template can be written in every supported language", async () => {
    const u = await makeUser()
    for (const lang of LANGS) expect(await langOf((await addTemplate(u.user_id, { name: lang, body: "hi", lang }, BASE)).template_id)).toBe(lang)
})

test("the welcome template is in the language of the signup", async () => {
    const u = await makeUser()
    expect(await langOf(await createWelcomeTemplate(u.user_id, "he"))).toBe("he")
})
