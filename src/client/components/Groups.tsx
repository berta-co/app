import { UsersRound } from "lucide"
import { useState } from "hono/jsx/dom"
import { ApiError, api, unwrap } from "../api"
import { stores, type Boot } from "../stores"
import { useReadOnly } from "../read-only"
import { tr } from "../i18n"
import { ask } from "./Confirm"
import { Icon } from "./Icon"
import { TrashButton } from "./TrashButton"
import { Status, useStatus } from "./Status"
import type { Note } from "../status"
import { GROUPS_FETCH_CREDITS } from "../../limits"

type Group = Boot["groups"][number]
type Fetched = { name: string; can_send: boolean; group_id: number | null; token: string | null }

const explain = (e: unknown) => {
    const t = tr()
    const g = t.dash.groups
    if (e instanceof ApiError && e.code === "limit") return (e.body as { resource?: string } | undefined)?.resource === "credits" ? g.noCredits : g.limit
    const errors: Record<string, string> = { too_soon: g.tooSoon, whatsapp_unavailable: g.unavailable, device_not_paired: g.notPaired, invalid: g.expired, not_found: g.expired }
    return e instanceof ApiError ? (errors[e.code] ?? t.common.somethingWrong) : t.common.somethingWrong
}

/** A group's picture, or the groups icon when it has none. */
export function GroupIcon({ g }: { g: Pick<Group, "group_id" | "has_icon" | "updated_at"> }) {
    return g.has_icon ? (
        <img class="group-icon" src={`/dash/groups/${g.group_id}/icon?v=${Date.parse(g.updated_at)}`} alt="" width="36" height="36" loading="lazy" />
    ) : (
        <span class="group-icon"><Icon icon={UsersRound} /></span>
    )
}

function Row({ g, note }: { g: Group; note: Note }) {
    const t = tr()
    const readOnly = useReadOnly()
    const remove = async () => {
        if (!(await ask(t.dash.groups.deleteConfirm(g.name)))) return
        try {
            await unwrap(await api.group[":id"].$delete({ param: { id: String(g.group_id) } }))
            note(t.common.deleted, true)
        } catch (err) {
            note(explain(err))
        }
    }
    return (
        <li class="group-row">
            <GroupIcon g={g} />
            <strong><bdi>{g.name}</bdi></strong>
            <span class="muted small">{g.device_name}</span>
            {!readOnly && (
                <div class="actions">
                    <TrashButton onClick={remove} />
                </div>
            )}
        </li>
    )
}

/**
 * Fetches a device's groups from WhatsApp (for credits) and lists them here, held by this component only: each is added on
 * its own, in place, until Done hides the list.
 */
function Import() {
    const t = tr()
    const g = t.dash.groups
    const devices = (stores.devices.use().data ?? []).filter((d) => d.paired)
    const imported = stores.groups.use().data ?? []
    const [chosen, setChosen] = useState(0)
    const [found, setFound] = useState<Fetched[] | null>(null)
    const [busy, setBusy] = useState<string | null>(null)
    const [status, note] = useStatus()
    const device = devices.find((d) => d.device_id === chosen) ?? devices[0]
    if (!device) return null // fetching needs a device that is paired now

    const load = async () => {
        setBusy("fetch")
        note(g.fetching)
        try {
            setFound((await unwrap(await api.groups.fetch.$post({ json: { device_id: device.device_id } }))).groups)
            note("")
        } catch (err) {
            note(explain(err))
        }
        setBusy(null)
    }
    const add = async (f: Fetched) => {
        setBusy(f.token)
        note(t.common.adding)
        try {
            const row = await unwrap(await api.group.$post({ json: { token: f.token! } }))
            setFound((list) => list && list.map((x) => (x.token === f.token ? { ...x, group_id: row.group_id } : x)))
            note(f.group_id === null ? t.common.added : t.common.saved, true)
        } catch (err) {
            note(explain(err))
        }
        setBusy(null)
    }
    // A group removed meanwhile can be added again.
    const added = (f: Fetched) => f.group_id !== null && imported.some((x) => x.group_id === f.group_id)
    return (
        <div class="group">
            {found === null ? (
                <>
                    <div class="group-import">
                        {devices.length > 1 && (
                            <select aria-label={g.device} onChange={(e: Event) => setChosen(Number((e.target as HTMLSelectElement).value))}>
                                {devices.map((d) => <option key={d.device_id} value={d.device_id} selected={d.device_id === device.device_id}>{d.name}</option>)}
                            </select>
                        )}
                        <button type="button" class="import-groups" disabled={busy !== null} onClick={load}>{g.import}</button>
                    </div>
                    <p class="muted small">{g.importNote(GROUPS_FETCH_CREDITS)}</p>
                </>
            ) : (
                <>
                    <div class="group-import">
                        <h2>{g.foundTitle(device.name)}</h2>
                        <button type="button" class="secondary done-groups" onClick={() => (setFound(null), note(""))}>{g.done}</button>
                    </div>
                    {found.length === 0 && <p class="muted">{g.noneFound}</p>}
                    <ul class="group-list">
                        {found.map((f) => (
                            <li class="group-row found">
                                <span class="group-icon"><Icon icon={UsersRound} /></span>
                                <strong><bdi>{f.name}</bdi></strong>
                                <div class="actions">
                                    {!f.can_send ? (
                                        <span class="badge">{g.adminsOnly}</span>
                                    ) : added(f) ? (
                                        <>
                                            <span class="badge next">{g.added}</span>
                                            <button type="button" class="secondary" disabled={busy !== null} onClick={() => add(f)}>{g.update}</button>
                                        </>
                                    ) : (
                                        <button type="button" disabled={busy !== null} onClick={() => add(f)}>{t.common.add}</button>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            <Status text={status} />
        </div>
    )
}

export function Groups() {
    const t = tr()
    const groups = stores.groups.use().data ?? []
    const [status, note] = useStatus()
    const readOnly = useReadOnly()
    return (
        <>
            {!readOnly && <Import />}
            <div class="group">
                {groups.length === 0 && <p class="muted">{t.dash.groups.empty}</p>}
                <ul class="group-list">
                    {groups.map((g) => <Row key={g.group_id} g={g} note={note} />)}
                </ul>
                <Status text={status} />
            </div>
        </>
    )
}
