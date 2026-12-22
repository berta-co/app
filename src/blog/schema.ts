// What a blog post is: one revision (blog_revisions.content), validated when it is published and again when it is loaded.
// This is the one definition; docs/blog-post.schema.json is generated from it (`bun scripts/blog-schema.ts`). Format in
// words: docs/blog-migration.md.
import { z } from "zod"
import { ANIMATIONS } from "../animations/names"
import { LANGS } from "../i18n/langs"
import type { Lang } from "../i18n"
import { BLOG_DESCRIPTION_MAX } from "../limits"
import { VARIABLES, type Text, type Variable } from "../rich-text"

const named = <T extends z.ZodType>(id: string, schema: T, description?: string): T => schema.meta({ id, ...(description && { description }) }) as T

const str = z.string().min(1)
const positive = z.int().min(1)
const fraction = z.number().min(0).max(1)
const point = z.tuple([fraction, fraction])
const box = z.tuple([fraction, fraction, fraction, fraction])
/** A step id, a walkthrough's name, a post's address. */
export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)

/** A stored picture: `<hash>.<ext>`, the object `blog/<hash>.<ext>` in the bucket. */
const media = named("media", z.string().regex(/^[0-9A-Za-z]{16}\.(avif|jpg|png|webp)$/))
const href = named("href", z.string().regex(/^(https:\/\/|mailto:|\/(?![/\\])|#)/))
const variable = named("variable", z.enum(Object.keys(VARIABLES) as [Variable, ...Variable[]]))

const text: z.ZodType<Text> = named(
    "text",
    z.lazy(() => z.union([str, z.array(z.union([str, bold, code, link, ltr, variableSpan])).min(1)])),
    "Inline text: a plain string, or a list of strings and marks.",
)
const bold = named("bold", z.strictObject({ b: text }))
const code = named("code", z.strictObject({ code: text }))
const link = named("link", z.strictObject({ href, text }))
const ltr = named("ltr", z.strictObject({ ltr: str }), "Left-to-right inside right-to-left text (a phone number, @berta).")
const variableSpan = named("var", z.strictObject({ var: variable }), "A value of the app (src/limits.ts), filled in when the page is drawn.")

const typed = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.strictObject({ type: z.literal(type), ...shape })

const block = named(
    "block",
    z.discriminatedUnion("type", [
        named("heading", typed("heading", { level: z.union([z.literal(2), z.literal(3)]), text })),
        named("paragraph", typed("paragraph", { text })),
        named("list", typed("list", { ordered: z.boolean().optional(), items: z.array(text).min(1) })),
        named("table", typed("table", { head: z.array(text).min(2), rows: z.array(z.array(text).min(2)).min(1) }), "The first cell of each row is its header. Every row is as long as head."),
        named("shot", typed("shot", { walkthrough: slug, step: slug })),
        named("slideshow", typed("slideshow", { walkthrough: slug })),
        named("animation", typed("animation", { name: z.enum(ANIMATIONS) }), "A mock-up drawn by the app (src/animations), in the page's language."),
        named("image", typed("image", { src: media, width: positive, height: positive, alt: str })),
        named("prompt", typed("prompt", { text })),
        named("button", typed("button", { href, text })),
    ]),
)
export type Block = z.infer<typeof block>

const languageText = named("languageText", z.strictObject({ title: str, description: str.max(BLOG_DESCRIPTION_MAX), blocks: z.array(block).min(1) }))
export type LanguageText = z.infer<typeof languageText>

const timed = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => typed(type, { at: z.number().min(0), duration: z.number().min(0), ...shape })
const event = named(
    "event",
    z.discriminatedUnion("type", [
        timed("view", { center: point, zoom: z.number().min(1) }),
        timed("circle", { box, seed: z.number() }),
        timed("arrow", { from: point, to: point, seed: z.number() }),
        timed("type", { box, text: z.string(), size: z.number(), color: str, family: str, weight: str, inset: z.number(), rtl: z.boolean().optional() }),
    ]),
)
const slide = named("slide", z.strictObject({ id: slug, image: media, width: positive, height: positive, alt: str, caption: text, timeline: z.array(event) }))
const walkthrough = named("walkthrough", z.strictObject({ title: str, slides: z.array(slide).min(1) }))

// Not strict: a language this version of the app does not know is ignored, so posts can be published with a new language
// before the release that adds it.
// English is required; a post may leave out other languages (post.json "skip"), and is then not on that language's blog.
const perLanguage = <T extends z.ZodType>(value: T) =>
    z.object(Object.fromEntries(LANGS.map((l) => [l, l === "en" ? value : value.optional()])) as { en: T } & Record<Exclude<Lang, "en">, z.ZodOptional<T>>)

const date = z.iso.date()
export const revisionSchema = z.strictObject({
    version: z.literal(1),
    date,
    updated: date.optional(),
    image: media.describe("The 1200×630 social picture."),
    text: perLanguage(languageText),
    walkthroughs: z.record(slug, perLanguage(walkthrough)),
})
export type Revision = z.infer<typeof revisionSchema>

/** What is wrong with a post, one problem per line. */
export class BlogError extends Error {
    constructor(readonly problems: string[]) {
        super(problems.join("\n"))
        this.name = "BlogError"
    }
}

export const issues = (error: z.ZodError, where = ""): string[] => error.issues.map((i) => `${where}${i.path.join(".") || "(root)"}: ${i.message}`)

/** The languages a post is written in. */
export const languagesOf = (r: Revision): Lang[] => LANGS.filter((l) => r.text[l])

/** What the schema cannot say: rows as long as their header, and walkthroughs and steps that exist in that language. */
function crossCheck(r: Revision): string[] {
    const problems: string[] = []
    for (const lang of languagesOf(r)) {
        r.text[lang]!.blocks.forEach((b, i) => {
            const fail = (problem: string) => problems.push(`${lang}, block ${i + 1}: ${problem}`)
            if (b.type === "table" && b.rows.some((row) => row.length !== b.head.length)) fail("a table row is not as long as the head")
            if (b.type !== "shot" && b.type !== "slideshow") return
            const w = Object.hasOwn(r.walkthroughs, b.walkthrough) ? r.walkthroughs[b.walkthrough] : undefined
            if (!w?.[lang]) fail(`no walkthrough "${b.walkthrough}"`)
            else if (b.type === "shot" && !w[lang].slides.some((s) => s.id === b.step)) fail(`the walkthrough "${b.walkthrough}" has no step "${b.step}"`)
        })
    }
    return problems
}

/** A valid revision, or a BlogError naming every problem. */
export function parseRevision(content: unknown): Revision {
    const parsed = revisionSchema.safeParse(content)
    if (!parsed.success) throw new BlogError(issues(parsed.error))
    const problems = crossCheck(parsed.data)
    if (problems.length) throw new BlogError(problems)
    return parsed.data
}

/** docs/blog-post.schema.json */
export const blogJsonSchema = () => ({
    ...z.toJSONSchema(revisionSchema, { io: "input" }),
    title: "A blog post revision (blog_revisions.content)",
})
