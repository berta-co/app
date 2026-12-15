// The template body field: a textarea over a mirror that colours each {{placeholder}}, a picker that opens on
// typing "{{", and delete/backspace that removes a whole placeholder. Still a plain <textarea name=…>, so forms,
// IME and the phone keyboard behave as usual. Text is rendered as text nodes only.
import { useRef, useState } from "hono/jsx/dom"
import { tr } from "../i18n"
import { PLACEHOLDERS } from "../../template"

const ANY = /\{\{[^{}\n]*\}\}/g
const OPEN = /\{\{([a-z_]*)$/

type Props = { value: string; onChange: (value: string) => void; name?: string; placeholder?: string; rows: number; maxlength: number; label: string }

export function PlaceholderEditor({ value, onChange, name, placeholder, rows, maxlength, label }: Props) {
    const t = tr()
    const box = useRef<HTMLTextAreaElement>(null)
    const [pick, setPick] = useState<{ start: number; query: string } | null>(null)
    const [active, setActive] = useState(0)
    const describe: Record<string, string> = { first_name: t.dash.templates.firstName, full_name: t.dash.templates.fullName }
    const options = pick ? PLACEHOLDERS.filter((p) => p.startsWith(pick.query)) : []

    const look = () => {
        const ta = box.current
        if (!ta || ta.selectionStart !== ta.selectionEnd) return setPick(null)
        const m = OPEN.exec(ta.value.slice(0, ta.selectionStart))
        setPick(m ? { start: m.index, query: m[1]! } : null)
    }
    const change = () => {
        onChange(box.current!.value)
        setActive(0)
        look()
    }
    const choose = (key: string) => {
        const ta = box.current
        if (!ta || !pick) return
        let end = ta.selectionStart
        if (ta.value.startsWith("}}", end)) end += 2 // the user already closed it
        ta.setRangeText(`{{${key}}}`, pick.start, end, "end")
        setPick(null)
        onChange(ta.value)
        ta.focus()
    }
    const keydown = (e: KeyboardEvent) => {
        const ta = box.current!
        if (pick && options.length) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault()
                setActive((active + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length)
                return
            }
            if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault()
                return choose(options[active] ?? options[0]!)
            }
        }
        if (e.key === "Escape" && pick) {
            e.preventDefault()
            return setPick(null)
        }
        if ((e.key !== "Backspace" && e.key !== "Delete") || ta.selectionStart !== ta.selectionEnd || e.isComposing) return
        const at = ta.selectionStart
        for (const m of ta.value.matchAll(ANY)) {
            const start = m.index!
            const end = start + m[0].length
            const hit = e.key === "Backspace" ? start < at && at <= end : start <= at && at < end
            if (!hit) continue
            e.preventDefault()
            ta.setRangeText("", start, end, "end")
            onChange(ta.value)
            look()
            return
        }
    }

    const parts: unknown[] = []
    let last = 0
    for (const m of value.matchAll(ANY)) {
        const key = m[0].slice(2, -2)
        parts.push(value.slice(last, m.index))
        parts.push(<span class={`ph ${(PLACEHOLDERS as readonly string[]).includes(key) ? `ph-${key}` : "ph-bad"}`}>{m[0]}</span>)
        last = m.index! + m[0].length
    }
    parts.push(value.slice(last), "​") // the last blank line still takes room

    return (
        <div class="ph-editor" style={`--rows:${rows}`}>
            <div class="ph-mirror" dir="auto" aria-hidden="true">{parts}</div>
            <textarea
                ref={box}
                name={name}
                dir="auto"
                value={value}
                placeholder={placeholder}
                maxlength={maxlength}
                required
                aria-label={label}
                aria-autocomplete="list"
                aria-expanded={pick && options.length ? "true" : "false"}
                onInput={change}
                onKeyDown={keydown}
                onKeyUp={(e: KeyboardEvent) => { if (e.key.startsWith("Arrow") && !(pick && options.length && (e.key === "ArrowUp" || e.key === "ArrowDown"))) look() }}
                onClick={look}
                onBlur={() => setPick(null)}
            ></textarea>
            {pick && options.length > 0 && (
                <ul class="ph-menu" role="listbox">
                    {options.map((key, i) => (
                        <li key={key} role="option" aria-selected={i === active ? "true" : "false"} class={i === active ? "on" : ""} onMouseDown={(e: Event) => { e.preventDefault(); choose(key) }}>
                            <code class={`ph ph-${key}`}>{`{{${key}}}`}</code>
                            <span>{describe[key]}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
