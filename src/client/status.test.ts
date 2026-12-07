import { expect, test } from "bun:test"
import { createNote } from "./status"

const wait = (ms: number) => Bun.sleep(ms)
const setup = () => {
    const shown: string[] = []
    return { shown, ...createNote((t) => shown.push(t), 20) }
}

test("a finished action's status goes away by itself", async () => {
    const { shown, note } = setup()
    note("Added", true)
    expect(shown).toEqual(["Added"])
    await wait(40)
    expect(shown).toEqual(["Added", ""])
})

test("progress and errors stay until replaced", async () => {
    const { shown, note } = setup()
    note("Adding…")
    await wait(40)
    expect(shown).toEqual(["Adding…"])
})

test("a newer status is not cleared by an older one's timer", async () => {
    const { shown, note } = setup()
    note("Added", true)
    note("Something went wrong")
    await wait(40)
    expect(shown).toEqual(["Added", "Something went wrong"])
})

test("stop cancels a pending clear", async () => {
    const { shown, note, stop } = setup()
    note("Added", true)
    stop()
    await wait(40)
    expect(shown).toEqual(["Added"])
})
