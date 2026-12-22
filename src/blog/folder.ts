// A post as a folder (docs/blog-migration.md), edited and committed in git under blog/, read for publishing and written
// by `pull` (recovery):
//     <slug>/post.json    { "date", "updated"?, "image": "social.png", "walkthroughs": ["schedule"], "skip"?: ["he"] }
//     <slug>/<lang>.json  { "title", "description", "blocks" }; an image block's "src" is a file in the folder
// A walkthrough is taken from <slug>/walkthroughs/<name>/<lang>/ (what `pull` writes) if there, else from the
// repository's recordings (walkthrough/run.ts).
import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { basename, resolve, sep } from "node:path"
import sharp from "sharp"
import { z } from "zod"
import { outFolder } from "../../walkthrough/localize"
import { LANGS } from "../i18n/langs"
import { BLOG_IMAGE_MAX_BYTES } from "../limits"
import { mediaHash, type MediaType, type Space } from "../media"
import { recordedSlideshow, type SlideshowData } from "../slideshow"
import { BlogError, issues, languagesOf, parseRevision, slug as slugSchema, type Revision } from "./schema"
import { liveContent, publishRevision } from "./store"

const REPO = resolve(import.meta.dir, "../..")

const postFile = z.strictObject({ date: z.string(), updated: z.string().optional(), image: z.string(), walkthroughs: z.array(slugSchema).optional(), skip: z.array(z.enum(LANGS).exclude(["en"])).optional() })

/** The object a stored picture name stands for. */
export const blogKey = (name: string) => `blog/${name}`

export type ReadPost = {
    content: Revision
    /** The pictures to upload, by stored name. */
    files: Map<string, Uint8Array>
    /** The folders the post was read from: its own and those of the walkthroughs it uses. */
    sources: string[]
}

/** Reads and checks a post folder. Throws a BlogError listing what is wrong. */
export async function readFolder(dir: string, repo = REPO): Promise<ReadPost> {
    dir = resolve(dir)
    const problems: string[] = []
    const files = new Map<string, Uint8Array>()
    const sources = new Set([dir])

    const json = async (path: string, name: string): Promise<any> => {
        const file = Bun.file(path)
        if (!(await file.exists())) return void problems.push(`${name}: missing`)
        try {
            return await file.json()
        } catch (e) {
            problems.push(`${name}: not valid JSON (${(e as Error).message})`)
        }
    }

    /** Adds a picture to the upload list; its stored name and size, or undefined after noting the problem. */
    const picture = async (folder: string, name: unknown, where: string) => {
        const path = resolve(folder, String(name))
        const fail = (problem: string) => void problems.push(`${where}: ${String(name)} ${problem}`)
        if (typeof name !== "string" || !path.startsWith(folder + sep)) return fail("is not a file in the folder")
        const file = Bun.file(path)
        if (!(await file.exists())) return fail("is missing")
        if (file.size > BLOG_IMAGE_MAX_BYTES) return fail(`is over ${BLOG_IMAGE_MAX_BYTES} bytes`)
        const body = await file.bytes()
        const meta = await sharp(body).metadata().catch(() => undefined)
        const types: Record<string, MediaType> = { png: "png", jpeg: "jpg", webp: "webp", heif: "avif" }
        const type = types[meta?.format ?? ""]
        if (!meta || !type) return fail("is not a PNG, JPEG, WebP or AVIF picture")
        const stored = `${mediaHash(body)}.${type}`
        files.set(stored, body)
        return { src: stored, type, width: meta.width!, height: meta.height! }
    }

    const head = await json(`${dir}/post.json`, "post.json")
    const parsed = head === undefined ? undefined : postFile.safeParse(head)
    if (parsed && !parsed.success) problems.push(...issues(parsed.error, "post.json: "))
    const post = parsed?.success ? parsed.data : undefined

    let social: string | undefined
    if (post) {
        const image = await picture(dir, post.image, "post.json image")
        if (image && (image.width !== 1200 || image.height !== 630 || !["png", "jpg"].includes(image.type))) problems.push("post.json image: the social picture must be a 1200×630 PNG or JPEG")
        social = image?.src
    }

    const skipped: readonly string[] = post?.skip ?? []
    const languages = LANGS.filter((l) => !skipped.includes(l))
    for (const lang of skipped) if (await Bun.file(`${dir}/${lang}.json`).exists()) problems.push(`${lang}.json: skipped in post.json: delete one of the two`)

    const text: Record<string, unknown> = {}
    for (const lang of languages) {
        const body = await json(`${dir}/${lang}.json`, `${lang}.json`)
        for (const [i, block] of (Array.isArray(body?.blocks) ? body.blocks : []).entries()) {
            if (block?.type !== "image") continue
            const image = await picture(dir, block.src, `${lang}.json block ${i + 1}`)
            if (image) Object.assign(block, { src: image.src, width: image.width, height: image.height })
        }
        text[lang] = body
    }

    const walkthroughs: Record<string, Record<string, unknown>> = {}
    for (const name of post?.walkthroughs ?? []) {
        const own = `${dir}/walkthroughs/${name}`
        const script = Bun.file(`${repo}/walkthrough/scripts/${name}.yml`)
        const out = (await script.exists()) ? (Bun.YAML.parse(await script.text()) as { out?: string }).out : undefined
        walkthroughs[name] = {}
        for (const lang of languages) {
            const folder = existsSync(own) ? `${own}/${lang}` : resolve(repo, outFolder({ id: name, out }, lang))
            const where = `walkthrough ${name} (${lang})`
            sources.add(folder)
            const recorded = await json(`${folder}/slideshow.json`, where)
            if (recorded === undefined) continue
            if (!Array.isArray(recorded.slides) || recorded.slides.some((s: any) => typeof s?.id !== "string")) {
                problems.push(`${where}: its slides need a step "id" (record it again)`)
                continue
            }
            const data: SlideshowData = recordedSlideshow(recorded)
            for (const s of data.slides) s.image = (await picture(folder, s.image, where))?.src ?? s.image
            walkthroughs[name][lang] = data
        }
    }

    if (problems.length) throw new BlogError(problems)
    const content = parseRevision({ version: 1, date: post!.date, ...(post!.updated && { updated: post!.updated }), image: social, text, walkthroughs })
    return { content, files, sources: [...sources] }
}

/** Refuses folders holding anything that is not committed, so that whatever is on the site is also in git. */
export async function assertCommitted(folders: string[]): Promise<void> {
    const problems: string[] = []
    for (const folder of folders) {
        // Ignored files are listed too: git does not have them either.
        const git = await Bun.$`git -C ${folder} status --porcelain --ignored --untracked-files=all -- .`.nothrow().quiet()
        if (git.exitCode !== 0) problems.push(`${folder}: git cannot check it (${git.stderr.toString().trim()})`)
        else problems.push(...git.stdout.toString().split("\n").filter(Boolean).map((line) => `not committed: ${line.slice(3)}`))
    }
    if (problems.length) throw new BlogError(problems)
}

/**
 * Checks the folder, uploads its pictures and publishes it under the folder's name. Nothing is published if `allow`
 * throws or an upload fails.
 */
export async function publishFolder(dir: string, space: Space, allow?: (post: ReadPost) => Promise<void>): Promise<{ slug: string; revision_id: number }> {
    const slug = basename(resolve(dir))
    if (!slugSchema.safeParse(slug).success) throw new BlogError([`the folder's name "${slug}" is not a slug: lowercase letters, digits and single dashes`])
    const post = await readFolder(dir)
    await allow?.(post)
    const { content, files } = post
    for (const [name, body] of files) await space.put(blogKey(name), body)
    return { slug, revision_id: await publishRevision(slug, content) }
}

/** Writes the post that is on the site to a new folder, ready to edit and publish again. */
export async function pullPost(slug: string, dir: string, space: Space): Promise<void> {
    const live = await liveContent(slug)
    if (live === undefined) throw new BlogError([`${slug} is not on the site (see \`history ${slug}\`)`])
    const r = parseRevision(live)
    if (existsSync(`${dir}/post.json`)) throw new BlogError([`${dir} already holds a post: move it away first`])

    const save = async (path: string, name: string) => {
        const body = await space.get(blogKey(name))
        if (!body) throw new BlogError([`the picture ${blogKey(name)} is not in the bucket`])
        await Bun.write(path, body)
    }
    const skip = LANGS.filter((l) => !r.text[l])
    const write = (path: string, value: unknown) => Bun.write(path, JSON.stringify(value, null, 4) + "\n")
    await mkdir(`${dir}/pictures`, { recursive: true })

    const social = `social${r.image.slice(r.image.lastIndexOf("."))}`
    await save(`${dir}/${social}`, r.image)
    const languages = languagesOf(r)
    for (const lang of languages) {
        const body = structuredClone(r.text[lang]!)
        for (const block of body.blocks) {
            if (block.type !== "image") continue
            await save(`${dir}/pictures/${block.src}`, block.src)
            block.src = `pictures/${block.src}`
        }
        await write(`${dir}/${lang}.json`, body)
    }
    for (const [name, perLang] of Object.entries(r.walkthroughs)) {
        for (const lang of languages) {
            const folder = `${dir}/walkthroughs/${name}/${lang}`
            for (const s of perLang[lang]!.slides) await save(`${folder}/${s.image}`, s.image)
            await write(`${folder}/slideshow.json`, perLang[lang])
        }
    }
    // Last, so a folder with a post.json is a complete one.
    await write(`${dir}/post.json`, { date: r.date, ...(r.updated && { updated: r.updated }), image: social, walkthroughs: Object.keys(r.walkthroughs), ...(skip.length > 0 && { skip }) })
}
