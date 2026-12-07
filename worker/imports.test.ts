// The worker only pairs and sends: it runs no job and sends no email, so nothing it imports may lead to either.
import { expect, test } from "bun:test"
import { dirname, join, relative, resolve } from "node:path"

const root = resolve(import.meta.dir, "..")

/** Every local file reachable from `entry` through static and dynamic imports (type-only imports excluded). */
async function reachable(entry: string): Promise<string[]> {
    const seen = new Set<string>()
    const walk = async (file: string) => {
        if (seen.has(file)) return
        seen.add(file)
        const loader = file.endsWith("x") ? "tsx" : "ts"
        for (const { path } of new Bun.Transpiler({ loader }).scanImports(await Bun.file(file).text())) {
            if (!path.startsWith(".")) continue
            await walk(Bun.resolveSync(path, dirname(file)))
        }
    }
    await walk(join(root, entry))
    return [...seen].map((f) => relative(root, f))
}

test("the worker imports no job and no email sender", async () => {
    const files = await reachable("worker/wa.ts")
    expect(files).toContain("src/should-send.ts")
    expect(files.filter((f) => f.startsWith("job/") || f === "src/email.ts")).toEqual([])
})
