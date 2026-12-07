import { expect, test } from "bun:test"
import { LANGS, langs } from "../i18n/langs"
import { CONTACT_NAME_MAX } from "../limits"
import { loadTestName, saveTestName } from "./test-names"

const storage = (items = new Map<string, string>()) => ({ getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) })

test("with nothing remembered, the sample name of the template's language", () => {
    expect(loadTestName("en", storage())).toEqual({ first_name: "Dana", last_name: "Cohen" })
    expect(loadTestName("he", storage())).toEqual({ first_name: "דנה", last_name: "כהן" })
    expect(loadTestName("es", storage())).toEqual({ first_name: "Sofía", last_name: "García" })
    for (const l of LANGS) {
        const { first_name, last_name } = langs[l].sampleName
        expect(first_name.length > 0 && first_name.length <= CONTACT_NAME_MAX && last_name.length <= CONTACT_NAME_MAX).toBe(true)
    }
})

test("saved names come back, separately for each language; the last name may be empty", () => {
    const s = storage()
    saveTestName("he", { first_name: "נועה", last_name: "" }, s)
    expect(loadTestName("he", s)).toEqual({ first_name: "נועה", last_name: "" })
    expect(loadTestName("en", s)).toEqual(langs.en.sampleName)
})

test("a corrupt or old-shaped value gives the sample", () => {
    for (const bad of ["not json", "null", '{"first_name":1,"last_name":""}', '{"first_name":"","last_name":"x"}', '{"first_name":"A"}'])
        expect(loadTestName("en", storage(new Map([["berta-test-name-en", bad]])))).toEqual(langs.en.sampleName)
})

test("storage that throws is ignored", () => {
    const broken = {
        getItem: (): string => {
            throw new Error("blocked")
        },
        setItem: () => {
            throw new Error("blocked")
        },
    }
    expect(loadTestName("en", broken)).toEqual(langs.en.sampleName)
    expect(() => saveTestName("en", { first_name: "A", last_name: "" }, broken)).not.toThrow()
})
