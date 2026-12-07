import { useEffect, useState } from "hono/jsx/dom"
import type { InferResponseType } from "hono/client"
import { api, unwrap } from "../api"
import { tr } from "../i18n"
import { stores } from "../stores"
import { CopyField } from "./CopyField"

type Data = InferResponseType<typeof api.referral.$get, 200>

/** Read when the tab opens, and again when the credits change (a friend pairing adds some, and the server pings `credits`). */
function useReferral() {
    const balance = stores.credits.use().data?.balance
    const [data, setData] = useState<Data | null>(null)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        let live = true
        void api.referral
            .$get()
            .then((r) => unwrap(r))
            .then((d) => {
                if (!live) return
                setData(d as Data)
                setFailed(false)
            })
            .catch(() => live && setFailed(true))
        return () => void (live = false)
    }, [balance])
    return { data, failed }
}

export function Referral() {
    const t = tr()
    const r = t.dash.referral
    const zone = stores.me.use().data?.timezone ?? "UTC"
    const { data, failed } = useReferral()
    if (!data) return <p class="muted">{failed ? t.common.somethingWrong : t.common.loading}</p>
    const day = new Intl.DateTimeFormat(t.locale, { dateStyle: "medium", timeZone: zone })
    return (
        <div>
            <div class="group">
                <p>{r.intro(data.credits_per_friend)}</p>
                {data.link ? (
                    <>
                        <h2>{r.link}</h2>
                        <CopyField id="referral-link" value={data.link} label={r.link} />
                    </>
                ) : (
                    <p class="muted">{r.locked}</p>
                )}
            </div>
            <div class="group">
                <h2>{r.friends}</h2>
                {data.friends.length === 0 ? (
                    <p class="muted">{r.none}</p>
                ) : (
                    <>
                        <p class="muted small">{r.summary(data.signed_up, data.paired, data.credits_earned)}</p>
                        <table class="attempts">
                            <thead><tr><th>{r.friend}</th><th>{r.status}</th><th>{r.signedUp}</th></tr></thead>
                            <tbody>
                                {data.friends.map((f) => (
                                    <tr key={`${f.signed_up_at}${f.friend}`}>
                                        <td dir="ltr">{f.friend}</td>
                                        <td>{r.statuses[f.status]}</td>
                                        <td class="muted small">{day.format(new Date(f.signed_up_at))}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {data.signed_up > data.friends.length && <p class="muted small">{r.latest(data.friends.length)}</p>}
                    </>
                )}
            </div>
        </div>
    )
}
