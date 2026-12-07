import { expect, test } from "bun:test"
import { createWaVersion } from "./wa-version"

const answer = (revision: number) => ({ version: [2, 3000, revision] as [number, number, number], isLatest: true })
const noAnswer = { version: [2, 3000, 1] as [number, number, number], isLatest: false, error: { message: "offline" } }

test("sockets get the version WhatsApp Web runs now", async () => {
    const wa = createWaVersion({ fetchVersion: async () => answer(7), onError: () => {} })
    await wa.refresh()
    expect(wa.options()).toEqual({ version: [2, 3000, 7] })
})

test("without an answer the library's own version is left in place", async () => {
    const errors: unknown[] = []
    const wa = createWaVersion({ fetchVersion: async () => noAnswer, onError: (e) => errors.push(e) })
    await wa.refresh()
    // No `version` key at all: an undefined one would replace the library's default.
    expect(Object.keys(wa.options())).toEqual([])
    expect(errors).toHaveLength(1)
})

test("a failed refresh keeps the last version fetched", async () => {
    const answers = [answer(7), noAnswer]
    const wa = createWaVersion({ fetchVersion: async () => answers.shift()!, onError: () => {} })
    await wa.refresh()
    await wa.refresh()
    expect(wa.options()).toEqual({ version: [2, 3000, 7] })
})
