import { expect, test } from "bun:test"
import { config } from "../config"
import { ADDONS, PACKS } from "./billing"

for (const mode of ["test", "live"] as const)
    test(`every product has its own Dodo id in ${mode} mode, none from the old business`, () => {
        const ids = [...PACKS, ...ADDONS].map((p) => config.dodo.products[mode][p.sku])
        expect(ids.filter((id) => !id)).toEqual([])
        expect(new Set(ids).size).toBe(ids.length)
        const old = Object.values(config.dodo.legacyProducts[mode])
        expect(ids.filter((id) => old.includes(id!))).toEqual([])
    })
