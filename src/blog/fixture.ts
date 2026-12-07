// A small valid post for the tests.
import { LANGS } from "../i18n/langs"
import type { Lang } from "../i18n"
import type { Block, Revision } from "./schema"

export const fixtureRevision = ({ title = "Title", date = "2026-01-02", blocks }: { title?: string; date?: string; blocks?: Block[] } = {}): Revision => {
    const per = <T>(f: (l: Lang) => T) => Object.fromEntries(LANGS.map((l) => [l, f(l)])) as Record<Lang, T>
    return {
        version: 1,
        date,
        image: "AAAAAAAAAAAAAAAA.png",
        text: per((l) => ({ title: `${title} ${l}`, description: `About ${title} ${l}`, blocks: blocks ?? [{ type: "paragraph", text: `Text of ${title} in ${l}` }] })),
        walkthroughs: {
            tour: per((l) => ({
                title: `Tour ${l}`,
                slides: [{ id: "first", image: "BBBBBBBBBBBBBBBB.avif", width: 100, height: 50, alt: `First ${l}`, caption: ["Click ", { b: "here" }], timeline: [] }],
            })),
        },
    }
}
