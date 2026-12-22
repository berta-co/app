// Keeps the local secret files in the private repository, age encrypted. See docs/secrets.md.
//   bun scripts/secrets.ts init | backup-key | save | check | restore
import { Decrypter, Encrypter, armor, generateX25519Identity, identityToRecipient } from "age-encryption"
import { existsSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

/** `path` is the local file, `file` its name in private/secrets/ (plus ".age"). A new secret file goes here. */
export const SECRETS = (root: string, home: string) => [
    { file: "env", path: join(root, ".env") },
    { file: "firebase.json", path: join(root, "firebase.json") },
    { file: "search-console.json", path: join(home, ".config/berta/search-console.json") },
    { file: "youtube-client.json", path: join(home, ".config/youtube-manager/client.json") },
    { file: "youtube-token.json", path: join(home, ".config/youtube-manager/token.json") },
    { file: "reviewer-password.txt", path: join(home, "berta-reviewer-password.txt") },
]

export type Context = { root: string; home: string }
export type Status = "same" | "differs" | "not saved" | "missing locally" | "empty" | "missing"
export type Result = { file: string; status: Status; action: "saved" | "restored" | null }

const paths = ({ root, home }: Context) => ({
    recipient: join(root, "private/secrets/recipient.txt"),
    encrypted: (file: string) => join(root, "private/secrets", `${file}.age`),
    identity: join(home, ".config/berta/age.txt"),
    keyFile: join(root, "private/secrets/identity.age"),
})

const read = async (path: string) => (existsSync(path) ? await Bun.file(path).bytes() : null)

/** Creates a file only its owner can read; fails if it exists. */
async function createPrivate(path: string, data: string | Uint8Array) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, data, { mode: 0o600, flag: "wx" })
}

async function localIdentity(ctx: Context) {
    const { identity } = paths(ctx)
    if (!existsSync(identity)) throw new Error(`No key at ${identity}. Run: bun scripts/secrets.ts restore`)
    return (await Bun.file(identity).text()).trim()
}

async function decrypt(identity: string, path: string) {
    const d = new Decrypter()
    d.addIdentity(identity)
    try {
        return await d.decrypt(armor.decode(await Bun.file(path).text()))
    } catch (err) {
        throw new Error(`Cannot decrypt ${path}: ${(err as Error).message}`)
    }
}

async function inspect(ctx: Context) {
    const identity = await localIdentity(ctx)
    return Promise.all(
        SECRETS(ctx.root, ctx.home).map(async ({ file, path }) => {
            const encrypted = paths(ctx).encrypted(file)
            const local = await read(path)
            const stored = existsSync(encrypted) ? await decrypt(identity, encrypted) : null
            const status: Status =
                local === null ? (stored ? "missing locally" : "missing")
                : local.length === 0 ? "empty"
                : stored === null ? "not saved"
                : Buffer.from(local).equals(stored) ? "same"
                : "differs"
            return { file, path, encrypted, local, stored, status }
        }),
    )
}

export async function check(ctx: Context): Promise<Result[]> {
    return (await inspect(ctx)).map(({ file, status }) => ({ file, status, action: null }))
}

export async function save(ctx: Context): Promise<Result[]> {
    const recipient = (await Bun.file(paths(ctx).recipient).text()).trim()
    // Never encrypt to a public key someone swapped in the repository.
    if (recipient !== (await identityToRecipient(await localIdentity(ctx))))
        throw new Error("private/secrets/recipient.txt does not belong to your key; nothing was saved")
    const results: Result[] = []
    for (const { file, encrypted, local, status } of await inspect(ctx)) {
        const changed = status === "differs" || status === "not saved"
        if (changed) {
            const e = new Encrypter()
            e.addRecipient(recipient)
            await Bun.write(encrypted, armor.encode(await e.encrypt(local!)))
        }
        results.push({ file, status, action: changed ? "saved" : null })
    }
    return results
}

export async function restore(ctx: Context): Promise<Result[]> {
    const results: Result[] = []
    for (const { file, path, stored, status } of await inspect(ctx)) {
        const missing = status === "missing locally"
        if (missing) await createPrivate(path, stored!)
        results.push({ file, status, action: missing ? "restored" : null })
    }
    return results
}

/** Creates the key pair and saves the files. Run once per repository. */
export async function init(ctx: Context): Promise<Result[]> {
    const p = paths(ctx)
    if (existsSync(p.recipient)) throw new Error(`${p.recipient} already exists`)
    const identity = await generateX25519Identity()
    await rm(p.identity, { force: true }) // a key left from an earlier setup
    await createPrivate(p.identity, `${identity}\n`)
    await Bun.write(p.recipient, `${await identityToRecipient(identity)}\n`)
    return save(ctx)
}

/**
 * Saves the local key in the private repository, locked with a passphrase, so the repository
 * alone can restore everything. Run again after choosing a new passphrase to replace it.
 */
export async function backupKey(ctx: Context, askPassphrase: () => Promise<string>): Promise<void> {
    const p = paths(ctx)
    const identity = await localIdentity(ctx)
    if ((await Bun.file(p.recipient).text()).trim() !== (await identityToRecipient(identity)))
        throw new Error("private/secrets/recipient.txt does not belong to your key; nothing was written")
    const passphrase = await askPassphrase()
    if (!passphrase) throw new Error("The passphrase is empty; nothing was written")
    const e = new Encrypter()
    e.setPassphrase(passphrase)
    await Bun.write(p.keyFile, armor.encode(await e.encrypt(identity)))
}

/** The key stored by `backupKey`. The library's error repeats nothing typed, and neither do we. */
async function storedKey(ctx: Context, passphrase: string) {
    const d = new Decrypter()
    d.addPassphrase(passphrase)
    try {
        return new TextDecoder().decode(await d.decrypt(armor.decode(await Bun.file(paths(ctx).keyFile).text()))).trim()
    } catch {
        throw new Error("Wrong passphrase; nothing was written")
    }
}

/**
 * Writes the local key, if it is missing. With a stored key and `askPassphrase`, the passphrase
 * opens it; an empty passphrase (or no stored key) falls back to the key `ask` returns.
 */
export async function unlock(
    ctx: Context,
    ask: () => Promise<string>,
    askPassphrase?: () => Promise<string>,
): Promise<void> {
    const p = paths(ctx)
    if (existsSync(p.identity)) return
    const passphrase = askPassphrase && existsSync(p.keyFile) ? await askPassphrase() : ""
    const identity = passphrase ? await storedKey(ctx, passphrase) : (await ask()).trim()
    // The library's error repeats what was typed.
    const own = await identityToRecipient(identity).catch(() => {
        throw new Error("That is not an age private key; nothing was written")
    })
    if (own !== (await Bun.file(p.recipient).text()).trim())
        throw new Error("That key does not belong to private/secrets/recipient.txt; nothing was written")
    await createPrivate(p.identity, `${identity}\n`)
}

/** Reads a line from the terminal without showing it. */
function askHidden(prompt: string) {
    const { stdin, stdout } = process
    if (!stdin.isTTY) throw new Error("Run this in your own terminal: it asks for a secret")
    stdout.write(prompt)
    stdin.setRawMode(true)
    stdin.setEncoding("utf8")
    stdin.resume()
    return new Promise<string>((done) => {
        let line = ""
        const onData = (chunk: string) => {
            for (const c of chunk) {
                if (c === "\u0003") {
                    stdin.setRawMode(false)
                    process.exit(130)
                }
                if (c === "\r" || c === "\n") {
                    stdin.off("data", onData)
                    stdin.setRawMode(false)
                    stdin.pause()
                    stdout.write("\n")
                    return done(line)
                }
                line = c === "\u007f" || c === "\b" ? line.slice(0, -1) : line + c
            }
        }
        stdin.on("data", onData)
    })
}

if (import.meta.main) {
    const ctx: Context = { root: join(import.meta.dir, ".."), home: homedir() }
    const commands: Record<string, () => Promise<Result[]>> = {
        init: async () => {
            const results = await init(ctx)
            console.log(`Now run: bun scripts/secrets.ts backup-key (locks ${paths(ctx).identity} with a passphrase).\n`)
            return results
        },
        save: () => save(ctx),
        check: () => check(ctx),
        "backup-key": async () => {
            await backupKey(ctx, async () => {
                const passphrase = await askHidden("New passphrase: ")
                if (passphrase !== (await askHidden("Again: "))) throw new Error("The passphrases differ; nothing was written")
                return passphrase
            })
            console.log("Key saved in private/secrets/identity.age. Now commit and push in private/\n")
            return []
        },
        restore: async () => {
            await unlock(
                ctx,
                () => askHidden("Private key (AGE-SECRET-KEY-1…): "),
                () => askHidden("Passphrase (empty to paste the private key instead): "),
            )
            return restore(ctx)
        },
    }
    const command = commands[process.argv[2] ?? ""]
    if (!command) {
        console.error(`Usage: bun scripts/secrets.ts ${Object.keys(commands).join(" | ")}`)
        process.exit(1)
    }
    try {
        const results = await command()
        for (const r of results) console.log(`${r.file.padEnd(24)}${r.status}${r.action ? ` -> ${r.action}` : ""}`)
        if (results.some((r) => r.action === "saved")) console.log("\nNow commit and push in private/")
    } catch (err) {
        console.error((err as Error).message)
        process.exit(1)
    }
}
