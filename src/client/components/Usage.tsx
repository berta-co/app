import { useState } from "hono/jsx/dom"
import { api, dashApi, unwrap } from "../api"
import { env } from "../env"
import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { stores } from "../stores"
import { Status, useStatus } from "./Status"
import type { Note } from "../status"

type Dodo = {
    DodoPayments: {
        Initialize(o: { mode: string; displayType: string; onEvent: (e: { event_type: string }) => void }): void
        Checkout: { open(o: { checkoutUrl: string; options: { manualRedirect: boolean } }): Promise<void>; close(): void }
    }
}
const dodo = (): Dodo | undefined => (window as unknown as { DodoPaymentsCheckout?: Dodo }).DodoPaymentsCheckout

// The checkout overlay reports events asynchronously, so its state lives outside the component.
let sessionId: string | null = null
let confirming = false
let initialized = false
let say: Note = () => {}

/** After the overlay reports anything, ask Dodo (through our server) whether the session was paid; the webhook is the other, idempotent way credits land. */
async function confirm() {
    if (!sessionId || confirming) return
    confirming = true
    try {
        const res = await dashApi["checkout-confirm"].$post({ json: { session_id: sessionId } })
        const body = (await res.json().catch(() => ({}))) as { status?: string }
        if (body.status === "paid") {
            dodo()?.DodoPayments.Checkout.close()
            say(tr().dash.usage.payOk, true)
            sessionId = null
        } else if (!res.ok) say(tr().dash.usage.payUnconfirmed)
    } finally {
        confirming = false
    }
}

function init() {
    const d = dodo()
    if (!d || initialized) return
    initialized = true
    d.DodoPayments.Initialize({
        mode: env().dodoMode,
        displayType: "overlay",
        onEvent: (event) => {
            if (event.event_type === "checkout.error") say(tr().dash.usage.checkoutFailed)
            if (["checkout.status", "checkout.redirect_requested", "checkout.closed"].includes(event.event_type)) void confirm()
        },
    })
}

/** green: more than 30 days of credits, yellow: 30 days or fewer (the first alert email), red: 7 days or fewer or out. */
const urgency = (balance: number, days: number | null, low: boolean) =>
    balance <= 0 || low || (days !== null && days <= 7) ? "red" : days !== null && days <= 30 ? "yellow" : "green"

export function Usage() {
    const t = tr()
    const u = t.dash.usage
    const credits = stores.credits.use().data
    const packs = stores.credit_packs.use().data ?? []
    const zone = stores.me.use().data?.timezone ?? "UTC"
    const [status, note] = useStatus()
    const [busy, setBusy] = useState<string | null>(null)
    const readOnly = useReadOnly()
    say = note
    if (!credits) return <p class="muted">{t.common.loading}</p>
    init()

    const buy = async (sku: string) => {
        setBusy(sku)
        note(u.openingCheckout)
        try {
            const d = dodo()
            if (!d) throw new Error("checkout script missing")
            const body = await unwrap(await dashApi.checkout[":sku"].$post({ param: { sku } }))
            sessionId = body.session_id
            note("")
            await d.DodoPayments.Checkout.open({ checkoutUrl: body.checkout_url, options: { manualRedirect: true } })
        } catch {
            note(u.checkoutUnavailable)
        }
        setBusy(null)
    }

    const { balance, low, days_left, sent_30d } = credits
    const { packs: catalog, addons, addonPriceUsd } = env()
    const level = urgency(balance, days_left, low)
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone })
    return (
        <div>
            {!readOnly && (
                <div class="group">
                    <h2>{u.buy}</h2>
                    <h3>{u.buyCredits}</h3>
                    <div class="packs">
                        {catalog.map((p) => (
                            <button type="button" class="secondary" disabled={busy !== null} data-checkout={p.sku} onClick={() => buy(p.sku)}>
                                <strong>{u.pack(p.credits)}</strong><span class="muted small"> · ${p.priceUsd}</span>
                            </button>
                        ))}
                    </div>
                    <h3>{u.lifetime}</h3>
                    <p class="muted small">{u.oneTime}</p>
                    <div class="packs">
                        {addons.map((a) => (
                            <button type="button" class="secondary" disabled={busy !== null} data-checkout={a.sku} onClick={() => buy(a.sku)}>
                                <strong>{u.addon(a.resource, a.amount)}</strong><span class="muted small"> · ${addonPriceUsd.toFixed(2)}</span>
                            </button>
                        ))}
                    </div>
                    <Status text={status} />
                </div>
            )}
            <div class="group">
                <h2>{u.credits}</h2>
                <div class={`runway ${level}`}>
                    <p class="balance">{balance} <span class="small">{u.creditsLeft(balance)}</span></p>
                    {balance <= 0 ? (
                        <p class="headline">{u.outOfCredits}</p>
                    ) : days_left !== null ? (
                        <>
                            <p class="headline">{u.runwayHeadline(days_left)}</p>
                            <p class="small disclaimer">{u.runwayNote(sent_30d)}</p>
                        </>
                    ) : (
                        <p class="small">{u.noRunway}</p>
                    )}
                </div>
            </div>
            <div class="group">
                <h2>{u.purchaseHistory}</h2>
                {packs.length === 0 ? (
                    <p class="muted">{u.noPurchases}</p>
                ) : (
                    <table class="attempts">
                        <thead><tr><th>{u.date}</th><th>{u.details}</th><th>{u.credits}</th></tr></thead>
                        <tbody>
                            {packs.map((p) => (
                                <tr>
                                    <td class="muted small">{day.format(new Date(p.created_at))}</td>
                                    <td>{u.sources[p.source] ?? p.source}{p.note ? ` · ${p.note}` : ""}</td>
                                    <td>{p.credits > 0 ? "+" : ""}{p.credits}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    )
}
