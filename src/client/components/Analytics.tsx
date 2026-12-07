import { UsersRound } from "lucide"
import { Icon } from "./Icon"
import { useEffect, useState } from "hono/jsx/dom"
import type { InferResponseType } from "hono/client"
import { api, unwrap } from "../api"
import { tr } from "../i18n"
import { stores } from "../stores"
import { ANALYTICS_LOG_SIZE } from "../../limits"

type Stats = InferResponseType<typeof api.analytics.$get, 200>
type Item = InferResponseType<typeof api.usage.$get, 200>["items"][number]

/** Both are read when the tab opens and again after a send, a failure or a removal: those change the schedules or the credits. */
function useAnalytics() {
    const balance = stores.credits.use().data?.balance
    const schedules = stores.schedules.use().data
    const [data, setData] = useState<{ stats: Stats; items: Item[] } | null>(null)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        let live = true
        const load = async () => {
            const [stats, usage] = await Promise.all([
                api.analytics.$get().then((r) => unwrap(r)),
                api.usage.$get({ query: { page: "1" } }).then((r) => unwrap(r)),
            ])
            if (!live) return
            setData({ stats: stats as Stats, items: usage.items.slice(0, ANALYTICS_LOG_SIZE) })
            setFailed(false)
        }
        void load().catch(() => live && setFailed(true))
        return () => void (live = false)
    }, [balance, schedules])
    return { data, failed }
}

function Figure({ value, label }: { value: number; label: string }) {
    return (
        <div class="figure">
            <strong>{value}</strong>
            <span class="muted small">{label}</span>
        </div>
    )
}

export function Analytics() {
    const t = tr()
    const a = t.dash.analytics
    const zone = stores.me.use().data?.timezone ?? "UTC"
    const { data, failed } = useAnalytics()
    if (!data) return <p class="muted">{failed ? t.common.somethingWrong : t.common.loading}</p>
    const { stats, items } = data
    const time = new Intl.DateTimeFormat(t.locale, { dateStyle: "medium", timeStyle: "short", timeZone: zone })
    const { opt_outs } = stats
    return (
        <div>
            <div class="group">
                <h2>{a.lastDays(stats.days)}</h2>
                <div class="figures">
                    <Figure value={stats.sent} label={a.sent} />
                    <Figure value={stats.failed} label={a.failed} />
                </div>
                <p class="muted small">{a.countNote}</p>
            </div>
            <div class="group">
                <h2>{a.optOuts}</h2>
                {opt_outs.total === 0 ? (
                    <p class="muted">{a.noOptOuts}</p>
                ) : (
                    <>
                        <div class="figures">
                            <Figure value={opt_outs.total} label={a.optOutsTotal} />
                            <Figure value={opt_outs.recent} label={a.lastDays(stats.days)} />
                        </div>
                        <table class="attempts">
                            <thead><tr><th>{a.time}</th><th>{a.contact}</th><th>{a.phone}</th></tr></thead>
                            <tbody>
                                {opt_outs.items.map((o) => (
                                    <tr key={o.phone}>
                                        <td class="muted small">{time.format(new Date(o.created_at))}</td>
                                        <td>{o.contact_name ?? "—"}</td>
                                        <td><bdi class="phone" dir="ltr">+{o.phone}</bdi></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </>
                )}
            </div>
            <div class="group">
                <h2>{a.recent}</h2>
                {items.length === 0 ? (
                    <p class="muted">{a.nothingSent}</p>
                ) : (
                    <table class="attempts">
                        <thead><tr><th>{a.time}</th><th>{a.title}</th><th>{a.contact}</th><th>{a.status}</th></tr></thead>
                        <tbody>
                            {items.map((x) => (
                                <tr key={x.run_id}>
                                    <td class="muted small">{time.format(new Date(x.sent_at ?? x.created_at))}</td>
                                    <td>{x.title ?? "—"}</td>
                                    <td>{x.group_schedule_id !== null && <span class="kind" role="img" aria-label={t.dash.scheduling.group} title={t.dash.scheduling.group}><Icon icon={UsersRound} size={14} /> </span>}{x.contact_name}</td>
                                    <td><span class={`badge status-${x.status}`} title={x.error ?? undefined}>{a.statuses[x.status]}</span></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    )
}
