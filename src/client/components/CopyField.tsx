import { useRef, useState } from "hono/jsx/dom"
import { tr } from "../i18n"

/** A read-only value with a copy button. */
export function CopyField({ id, value, label: name }: { id: string; value: string; label: string }) {
    const t = tr()
    const input = useRef<HTMLInputElement>(null)
    const [label, setLabel] = useState<string>(t.common.copy)
    const copy = async () => {
        let ok = true
        try {
            await navigator.clipboard.writeText(input.current!.value)
        } catch {
            input.current!.select()
            ok = document.execCommand("copy")
        }
        setLabel(ok ? t.common.copied : t.common.copyFailed)
        setTimeout(() => setLabel(t.common.copy), 2000)
    }
    return (
        <div class="inline copy">
            <input id={id} dir="ltr" ref={input} value={value} readonly aria-label={name} />
            <button type="button" class={label === t.common.copied ? "copied" : ""} aria-live="polite" onClick={copy}>{label}</button>
        </div>
    )
}
