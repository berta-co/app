import { useState } from "hono/jsx/dom"
import { api, dashApi, unwrap } from "../api"
import { env } from "../env"
import { useReadOnly } from "../read-only"
import { switchHref, tr } from "../i18n"
import { CONNECT_APPS, claudeCodeCommand } from "../../connect"
import { isSetUp } from "../derived"
import { Devices } from "./Devices"
import { langs, LANGS } from "../../i18n/langs"
import { stores } from "../stores"
import { ask } from "./Confirm"
import { Status, useStatus } from "./Status"
import { CopyField } from "./CopyField"

function Timezone() {
    const t = tr()
    const current = stores.me.use().data?.timezone ?? "UTC"
    const [chosen, setChosen] = useState<string | null>(null) // nothing is saved until "Save"
    const [status, note] = useStatus()
    const zones = [...new Set(["UTC", current, ...(Intl.supportedValuesOf?.("timeZone") ?? [])])].sort()
    const value = chosen ?? current
    const readOnly = useReadOnly()
    const save = async (e: Event) => {
        e.preventDefault()
        const timezone = ((e.currentTarget as HTMLFormElement).elements[0] as HTMLSelectElement).value
        note(t.common.saving)
        try {
            await unwrap(await api.timezone.$put({ json: { timezone } }))
            setChosen(null)
            note(t.common.saved, true)
        } catch {
            note(t.dash.settings.couldNotSave)
        }
    }
    return (
        <div class="group">
            <h2>{t.dash.settings.timezone}</h2>
            {readOnly ? <p dir="ltr">{current}</p> : <form class="inline" onSubmit={save}>
                <select aria-label={t.dash.settings.timezone} onChange={(e) => setChosen((e.target as HTMLSelectElement).value)}>
                    {zones.map((z) => <option value={z} selected={z === value}>{z}</option>)}
                </select>
                <button type="submit">{t.common.save}</button>
                <span class="status muted small" role="status">{status}</span>
            </form>}
        </div>
    )
}

function Connections() {
    const t = tr()
    const readOnly = useReadOnly()
    return (
        <div class="group">
            <h2>{t.dash.settings.mcp}</h2>
            {!readOnly && <div class="connect-row">
                {CONNECT_APPS.map((a) => (
                    <a class="button connect" key={a.id} href={a.url(env().mcpUrl)} target="_blank" rel="noopener">
                        <img src={env().assets[a.id]} alt="" width="20" height="20" />
                        {t.common.connectApp(a.name)}
                    </a>
                ))}
            </div>}
            <h3>Claude Code</h3>
            <p class="mcp-lead">{t.dash.settings.claudeCodeRun}</p>
            <CopyField id="claude-code-command" value={claudeCodeCommand(env().mcpUrl)} label="Claude Code" />
            <p class="mcp-lead">{t.dash.settings.claudeCodeAuth}</p>
            <h3>{t.dash.settings.otherApps}</h3>
            <p class="mcp-lead">{t.dash.settings.mcpLead}</p>
            <CopyField id="mcp-url" value={env().mcpUrl} label={t.pages.guide.copyLabel} />
            <p class="small"><a href={`/${env().lang}/guide#mcp`} target="_blank" rel="noopener">{t.dash.settings.guideLink}</a></p>
        </div>
    )
}

function Apps() {
    const t = tr()
    const apps = stores.apps.use().data ?? []
    const [status, note] = useStatus()
    const readOnly = useReadOnly()
    const disconnect = async (a: { client_id: string; client_name: string }) => {
        if (!(await ask(t.dash.settings.disconnectConfirm(a.client_name), t.dash.settings.disconnect))) return
        try {
            await unwrap(await dashApi.apps[":client_id"].$delete({ param: { client_id: a.client_id } }))
        } catch {
            note(t.common.somethingWrong)
        }
    }
    return (
        <div class="group">
            <h2>{t.dash.settings.apps}</h2>
            {apps.length === 0 ? (
                <p class="muted">{t.dash.settings.noApps}</p>
            ) : (
                <ul class="devices">
                    {apps.map((a) => (
                        <li class="device app" key={a.client_id}>
                            <span class="phone">{a.client_name}</span>
                            {!readOnly && <button type="button" class="danger" onClick={() => disconnect(a)}>{t.dash.settings.disconnect}</button>}
                        </li>
                    ))}
                </ul>
            )}
            <Status text={status} error />
        </div>
    )
}

/** The timezone, devices and the AI assistants (which can pair a device); the only tab open until a device was paired. */
export function Setup() {
    const t = tr()
    const setUp = isSetUp(stores.devices.use().data ?? [])
    return (
        <>
            {!setUp && <p class="setup-needed" role="status">{t.dash.setupNeeded}</p>}
            <Timezone />
            <Devices />
            <Connections />
            <Apps />
        </>
    )
}
