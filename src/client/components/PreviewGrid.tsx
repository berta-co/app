import { useEffect, useRef, useState } from "hono/jsx/dom"
import { tr } from "../i18n"
import { bucketOf } from "../schedule-view"
import type { Schedule } from "../stores"
import { User, UsersRound } from "lucide"
import { Icon } from "./Icon"
import { WaBubble } from "./WaBubble"
import { QUEUE_PAGE_SIZE } from "../../limits"

/** Who receives a schedule's messages, marked as a contact or a group. */
export function Destination({ s }: { s: Schedule }) {
    const t = tr().dash.scheduling
    const kind = s.kind === "group" ? t.group : t.contact
    return (
        <strong class={`destination to-${s.kind}`}>
            <span class="kind" role="img" aria-label={kind} title={kind}><Icon icon={s.kind === "group" ? UsersRound : User} size={16} /></span>
            <span dir="auto">{s.to}</span>
        </strong>
    )
}

function Card({ s, zone, now }: { s: Schedule; zone: string; now: Date }) {
    const t = tr()
    const next = new Date(s.next_run!)
    const when = new Intl.DateTimeFormat(t.locale, { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(next)
    const hhmm = new Intl.DateTimeFormat(t.locale, { timeStyle: "short", timeZone: zone }).format(next)
    return (
        <article class={`tpl sched-card when-${bucketOf(next, now, zone)}`}>
            <div class="tpl-head">
                <Destination s={s} />
                <span class="muted small">{when} · {s.device_name}</span>
            </div>
            <div class="wa-chat">
                <WaBubble body={s.message} image_url={s.image_url} time={hhmm} />
            </div>
            <div class="tpl-foot">
                <span class="muted small sched-desc">{s.title}</span>
            </div>
        </article>
    )
}

/** How many of `total` cards to show, QUEUE_PAGE_SIZE at a time: the next batch loads when `end` scrolls into view. */
export function useBatches(total: number) {
    const [shown, setShown] = useState(QUEUE_PAGE_SIZE)
    const end = useRef<HTMLDivElement>(null)

    useEffect(() => {
        const el = end.current
        if (!el || typeof IntersectionObserver === "undefined") return
        const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setShown((n) => n + QUEUE_PAGE_SIZE), { rootMargin: "200px" })
        io.observe(el)
        return () => io.disconnect()
    }, [shown, total])

    return { shown, more: shown < total ? <div ref={end} class="more muted small">{tr().dash.queue.loadingMore}</div> : null }
}

/**
 * Preview cards of queued messages (`queuedOf`, in its order), in batches (`useBatches`). The legend explains the cards'
 * colors.
 */
export function PreviewGrid({ queued, zone }: { queued: Schedule[]; zone: string }) {
    const t = tr().dash.queue
    const { shown, more } = useBatches(queued.length)

    const now = new Date()
    return (
        <>
            <div class="legend small muted">
                <span class="chip when-today">{t.today}</span>
                <span class="chip when-week">{t.week}</span>
                <span class="chip when-month">{t.month}</span>
                <span class="chip when-later">{t.later}</span>
            </div>
            {queued.length === 0 && <p class="muted">{t.nothing}</p>}
            <div class="tpl-grid next-grid">
                {queued.slice(0, shown).map((s) => <Card key={s.key} s={s} zone={zone} now={now} />)}
            </div>
            {more}
        </>
    )
}
