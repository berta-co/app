import { expect, setDefaultTimeout, test } from "bun:test"
import { config } from "../config"
import { db } from "../db"
import { sweepMedia } from "../job/media-sweep"
import { deleteTemplate, listTemplates } from "./api"
import { mediaKey, memorySpace, setSpace } from "./media"
import { makeUser } from "./test-util"
import { langs } from "./i18n/langs"
import { createWelcomeTemplate } from "./welcome"

setDefaultTimeout(30_000)

test("the welcome template points at the shared image, and deleting it never removes the shared object", async () => {
    const space = memorySpace()
    setSpace(space)
    try {
        await space.put(mediaKey(config.media.welcome), new Uint8Array([1]))
        const a = await makeUser()
        const b = await makeUser()
        const ta = await createWelcomeTemplate(a.user_id)
        await createWelcomeTemplate(b.user_id, "he")

        const [listed] = await listTemplates(a.user_id, "https://x.test")
        expect(listed!.name).toBe(langs.en.welcome.name)
        expect(listed!.image_url).toBe(`${config.media.publicBaseUrl}/${mediaKey(config.media.welcome)}`)

        await deleteTemplate(a.user_id, { template_id: ta })
        expect(space.objects.has(mediaKey(config.media.welcome))).toBe(true)
        const [hebrew] = await listTemplates(b.user_id, "https://x.test")
        expect(hebrew!.image_url).not.toBeNull()
        expect(hebrew!.name).toBe(langs.he.welcome.name) // written in the language the user signed up in

        // the sweeper keeps it even when no row points at it
        await db.deleteFrom("users").where("user_id", "=", b.user_id).execute()
        await sweepMedia(new Date(Date.now() + 2 * 3_600_000), space)
        expect(space.objects.has(mediaKey(config.media.welcome))).toBe(true)
    } finally {
        setSpace(undefined)
    }
})
