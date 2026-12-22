// A post's blocks drawn as our own components. Nothing here reads a string as HTML.
import { config } from "../../config"
import { Animation } from "../animations"
import type { Lang } from "../i18n"
import { plainText, RichText, type Text } from "../rich-text"
import { Shot, Slideshow } from "../slideshow"
import { Snippet } from "../snippet"
import type { Block, Revision } from "./schema"

/** Where the blog's pictures are served from (the preview serves its own). */
export const BLOG_MEDIA_BASE = `${config.media.publicBaseUrl}/blog/`

/** The code of a paragraph that is nothing but code: a command to copy. Code within a sentence is not one. */
const command = (text: Text) => {
    const [span, ...more] = typeof text === "string" ? [] : text
    return !more.length && typeof span === "object" && "code" in span ? plainText(span.code) : undefined
}

export const Blocks = ({ blocks, walkthroughs, lang, mediaBase }: { blocks: Block[]; walkthroughs: Revision["walkthroughs"]; lang: Lang; mediaBase: string }) => {
    const draw = (b: Block) => {
        switch (b.type) {
            case "heading":
                return b.level === 2 ? <h2><RichText text={b.text} /></h2> : <h3><RichText text={b.text} /></h3>
            case "paragraph": {
                const code = command(b.text)
                return code === undefined ? <p><RichText text={b.text} /></p> : <Snippet text={code} lang={lang} />
            }
            case "list": {
                const items = b.items.map((item) => <li><RichText text={item} /></li>)
                return b.ordered ? <ol>{items}</ol> : <ul>{items}</ul>
            }
            case "table":
                return (
                    <div class="table-scroll">
                        <table>
                            <thead>
                                <tr>{b.head.map((cell) => <th scope="col"><RichText text={cell} /></th>)}</tr>
                            </thead>
                            <tbody>
                                {b.rows.map(([name, ...cells]) => (
                                    <tr>
                                        <th scope="row"><RichText text={name!} /></th>
                                        {cells.map((cell) => <td><RichText text={cell} /></td>)}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )
            // parseRevision made sure the walkthrough and the step exist.
            case "shot":
                return <Shot slide={walkthroughs[b.walkthrough]![lang]!.slides.find((s) => s.id === b.step)!} base={mediaBase} lang={lang} />
            case "slideshow":
                return <Slideshow data={walkthroughs[b.walkthrough]![lang]!} base={mediaBase} lang={lang} />
            case "animation":
                return <Animation name={b.name} lang={lang} />
            case "image":
                return <img src={mediaBase + b.src} width={b.width} height={b.height} alt={b.alt} loading="lazy" decoding="async" />
            case "prompt":
                return <blockquote class="prompt"><RichText text={b.text} /></blockquote>
            case "button":
                return <p><a class="button" href={b.href}><RichText text={b.text} /></a></p>
        }
    }
    return <>{blocks.map(draw)}</>
}
