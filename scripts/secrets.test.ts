import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { generateX25519Identity } from "age-encryption"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { SECRETS, backupKey, check, init, restore, save, unlock, type Context } from "./secrets"

let tmp: string
let ctx: Context

const write = (path: string, data: string | Uint8Array) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data)
}
const secrets = () => SECRETS(ctx.root, ctx.home)
const local = (file: string) => secrets().find((s) => s.file === file)!.path
const encrypted = (file: string) => join(ctx.root, "private/secrets", `${file}.age`)
const identity = () => join(ctx.home, ".config/berta/age.txt")
const statuses = async () => Object.fromEntries((await check(ctx)).map((r) => [r.file, r.status]))

beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "secrets-"))
    ctx = { root: join(tmp, "repo"), home: join(tmp, "home") }
    mkdirSync(ctx.root, { recursive: true })
    mkdirSync(ctx.home, { recursive: true })
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

test("lists every secret file", () => {
    expect(SECRETS("/r", "/h")).toEqual([
        { file: "env", path: "/r/.env" },
        { file: "firebase.json", path: "/r/firebase.json" },
        { file: "search-console.json", path: "/h/.config/berta/search-console.json" },
        { file: "youtube-client.json", path: "/h/.config/youtube-manager/client.json" },
        { file: "youtube-token.json", path: "/h/.config/youtube-manager/token.json" },
        { file: "reviewer-password.txt", path: "/h/berta-reviewer-password.txt" },
    ])
})

const recipient = () => join(ctx.root, "private/secrets/recipient.txt")

describe("init", () => {
    test("writes a local key, its public key and the files, and no key in the repository", async () => {
        write(local("env"), "A=topsecret\n")
        const results = await init(ctx)

        expect(readFileSync(identity(), "utf8")).toStartWith("AGE-SECRET-KEY-1")
        expect(statSync(identity()).mode & 0o777).toBe(0o600)
        expect(readFileSync(recipient(), "utf8")).toStartWith("age1")
        expect(readdirSync(join(ctx.root, "private/secrets")).sort()).toEqual(["env.age", "recipient.txt"])
        expect(results.find((r) => r.file === "env")!.action).toBe("saved")
    })

    test("never replaces an existing key", async () => {
        await init(ctx)
        const before = readFileSync(identity(), "utf8")
        await expect(init(ctx)).rejects.toThrow("already")
        expect(readFileSync(identity(), "utf8")).toBe(before)
    })
})

describe("save", () => {
    test("writes no plain text", async () => {
        write(local("env"), "A=topsecret\n")
        await init(ctx)
        expect(readFileSync(encrypted("env"), "utf8")).not.toContain("topsecret")
    })

    test("rewrites only what changed", async () => {
        write(local("env"), "A=1\n")
        write(local("firebase.json"), "{}")
        await init(ctx)
        const env = readFileSync(encrypted("env"), "utf8")
        const firebase = readFileSync(encrypted("firebase.json"), "utf8")
        write(local("env"), "A=2\n")

        const results = await save(ctx)
        expect(results.find((r) => r.file === "env")).toEqual({ file: "env", status: "differs", action: "saved" })
        expect(results.find((r) => r.file === "firebase.json")).toEqual({ file: "firebase.json", status: "same", action: null })
        expect(readFileSync(encrypted("env"), "utf8")).not.toBe(env)
        expect(readFileSync(encrypted("firebase.json"), "utf8")).toBe(firebase)
    })

    test("keeps the stored copy of a missing or empty file", async () => {
        write(local("env"), "A=1\n")
        write(local("firebase.json"), "{}")
        await init(ctx)
        const env = readFileSync(encrypted("env"), "utf8")
        const firebase = readFileSync(encrypted("firebase.json"), "utf8")
        write(local("env"), "")
        rmSync(local("firebase.json"))

        await save(ctx)
        expect(readFileSync(encrypted("env"), "utf8")).toBe(env)
        expect(readFileSync(encrypted("firebase.json"), "utf8")).toBe(firebase)
    })

    test("fails without touching a copy it cannot decrypt", async () => {
        write(local("env"), "A=1\n")
        await init(ctx)
        writeFileSync(encrypted("env"), "garbage")
        await expect(save(ctx)).rejects.toThrow("env")
        expect(readFileSync(encrypted("env"), "utf8")).toBe("garbage")
    })

    test("refuses a public key that does not belong to the local key", async () => {
        await init(ctx)
        writeFileSync(join(ctx.root, "private/secrets/recipient.txt"), "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p\n")
        write(local("env"), "A=1\n")
        await expect(save(ctx)).rejects.toThrow("recipient.txt")
        expect(existsSync(encrypted("env"))).toBe(false)
    })
})

test("check reports each status without writing", async () => {
    write(local("env"), "A=1\n")
    write(local("firebase.json"), "{}")
    write(local("search-console.json"), "{}")
    write(local("youtube-client.json"), "{}")
    await init(ctx)
    write(local("firebase.json"), "{ }")
    rmSync(local("search-console.json"))
    write(local("youtube-client.json"), "")
    write(local("youtube-token.json"), "{}")

    expect(await statuses()).toEqual({
        "env": "same",
        "firebase.json": "differs",
        "search-console.json": "missing locally",
        "youtube-client.json": "empty",
        "youtube-token.json": "not saved",
        "reviewer-password.txt": "missing",
    })
    expect(existsSync(local("search-console.json"))).toBe(false)
    expect(existsSync(encrypted("youtube-token.json"))).toBe(false)
})

describe("a new machine", () => {
    const bytes = new Uint8Array([0, 255, 10, 13, 10])
    let key: string
    const paste = async () => `  ${key}  `
    beforeEach(async () => {
        write(local("env"), "A=1\n")
        write(local("search-console.json"), bytes)
        await init(ctx)
        key = readFileSync(identity(), "utf8").trim()
        ctx = { ...ctx, home: join(tmp, "new-home") }
        rmSync(local("env"))
    })

    test("restores everything with the pasted key, owner readable only", async () => {
        await unlock(ctx, paste)
        const results = await restore(ctx)
        expect(readFileSync(identity(), "utf8")).toBe(`${key}\n`)
        expect(readFileSync(local("env"), "utf8")).toBe("A=1\n")
        expect(new Uint8Array(readFileSync(local("search-console.json")))).toEqual(bytes)
        expect(statSync(local("search-console.json")).mode & 0o777).toBe(0o600)
        expect(statSync(identity()).mode & 0o777).toBe(0o600)
        expect(results.find((r) => r.file === "env")!.action).toBe("restored")
    })

    test("another key writes nothing", async () => {
        const other = await generateX25519Identity()
        await expect(unlock(ctx, async () => other)).rejects.toThrow("recipient.txt")
        expect(existsSync(identity())).toBe(false)
    })

    test("text that is not a key writes nothing and is not repeated", async () => {
        const error = await unlock(ctx, async () => "hunter2").catch((e: Error) => e)
        expect((error as Error).message).not.toContain("hunter2")
        expect(existsSync(identity())).toBe(false)
    })

    test("without the key says to run restore", async () => {
        await expect(check(ctx)).rejects.toThrow("restore")
    })

    test("never overwrites a local file", async () => {
        await unlock(ctx, paste)
        write(local("env"), "")
        chmodSync(local("env"), 0o644)
        write(local("search-console.json"), "mine")
        const results = await restore(ctx)
        expect(readFileSync(local("env"), "utf8")).toBe("")
        expect(readFileSync(local("search-console.json"), "utf8")).toBe("mine")
        expect(results.every((r) => r.action === null)).toBe(true)
    })

    test("does not ask for the key again", async () => {
        await unlock(ctx, paste)
        await unlock(ctx, async () => {
            throw new Error("asked")
        })
    })
})

describe("key backup in the repository", () => {
    const keyFile = () => join(ctx.root, "private/secrets/identity.age")
    const noPaste = async () => {
        throw new Error("asked for the key")
    }
    let key: string
    beforeEach(async () => {
        write(local("env"), "A=1\n")
        await init(ctx)
        key = readFileSync(identity(), "utf8").trim()
    })

    test("init does not write it, and the file holds no plain key", async () => {
        expect(existsSync(keyFile())).toBe(false)
        await backupKey(ctx, async () => "correct horse")
        const stored = readFileSync(keyFile(), "utf8")
        expect(stored).not.toContain(key)
        expect(stored).not.toContain("AGE-SECRET-KEY")
    })

    test("a new machine restores everything from the repository and the passphrase alone", async () => {
        await backupKey(ctx, async () => "correct horse")
        ctx = { ...ctx, home: join(tmp, "new-home") }
        await unlock(ctx, noPaste, async () => "correct horse")
        const results = await restore(ctx)
        expect(readFileSync(identity(), "utf8")).toBe(`${key}\n`)
        expect(statSync(identity()).mode & 0o777).toBe(0o600)
        expect(results.find((r) => r.file === "env")!.action).toBeNull() // env is still in the repo root, not missing
        rmSync(local("env"))
        expect((await restore(ctx)).find((r) => r.file === "env")!.action).toBe("restored")
        expect(readFileSync(local("env"), "utf8")).toBe("A=1\n")
    })

    test("a wrong passphrase writes nothing and is not repeated", async () => {
        await backupKey(ctx, async () => "correct horse")
        ctx = { ...ctx, home: join(tmp, "new-home") }
        const error = await unlock(ctx, noPaste, async () => "hunter2").catch((e: Error) => e)
        expect((error as Error).message).toContain("Wrong passphrase")
        expect((error as Error).message).not.toContain("hunter2")
        expect(existsSync(identity())).toBe(false)
    })

    test("an empty passphrase falls back to pasting the key", async () => {
        await backupKey(ctx, async () => "correct horse")
        ctx = { ...ctx, home: join(tmp, "new-home") }
        await unlock(ctx, async () => key, async () => "")
        expect(readFileSync(identity(), "utf8")).toBe(`${key}\n`)
    })

    test("without a stored key it still asks for the pasted key, never for a passphrase", async () => {
        ctx = { ...ctx, home: join(tmp, "new-home") }
        await unlock(ctx, async () => key, async () => {
            throw new Error("asked for a passphrase")
        })
        expect(readFileSync(identity(), "utf8")).toBe(`${key}\n`)
    })

    test("refuses an empty passphrase and a repository key that is not yours", async () => {
        await expect(backupKey(ctx, async () => "")).rejects.toThrow("empty")
        expect(existsSync(keyFile())).toBe(false)
        writeFileSync(join(ctx.root, "private/secrets/recipient.txt"), "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p\n")
        await expect(backupKey(ctx, async () => "correct horse")).rejects.toThrow("recipient.txt")
        expect(existsSync(keyFile())).toBe(false)
    })

    test("a new passphrase replaces the old one", async () => {
        await backupKey(ctx, async () => "old pass")
        await backupKey(ctx, async () => "new pass")
        ctx = { ...ctx, home: join(tmp, "new-home") }
        await expect(unlock(ctx, noPaste, async () => "old pass")).rejects.toThrow("Wrong passphrase")
        await unlock(ctx, noPaste, async () => "new pass")
        expect(readFileSync(identity(), "utf8")).toBe(`${key}\n`)
    })
})

test("results carry no contents", async () => {
    write(local("env"), "A=topsecret\n")
    const results = [await init(ctx), await check(ctx), await restore(ctx)]
    expect(JSON.stringify(results)).not.toContain("topsecret")
})
