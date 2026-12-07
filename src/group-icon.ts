// A WhatsApp group's picture, kept small in the database (`groups.icon`): it is other people's picture, so only its user
// can read it (GET /dash/groups/:id/icon) and it is deleted with the row; it never goes to the public media bucket.
import sharp from "sharp"
import { GROUP_ICON_MAX_BYTES, GROUP_ICON_SIDE, GROUP_ICON_TIMEOUT_MS } from "./limits"
import { fetchGroupIconUrl } from "./worker-client"

/** Downloads a picture from WhatsApp's own servers (the URL comes from WhatsApp; nothing else is fetched). */
async function download(url: string): Promise<Uint8Array> {
    const { protocol, hostname } = new URL(url)
    if (protocol !== "https:" || !hostname.endsWith(".whatsapp.net")) throw new Error(`not a WhatsApp picture: ${hostname}`)
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(GROUP_ICON_TIMEOUT_MS) })
    if (!res.ok || !res.body) throw new Error(`picture download failed: ${res.status}`)
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of res.body) {
        size += chunk.byteLength
        if (size > GROUP_ICON_MAX_BYTES) throw new Error("picture too large")
        chunks.push(chunk)
    }
    return Buffer.concat(chunks)
}

let current = download
/** Tests: replace the download (no argument restores it). */
export const setIconDownload = (f?: typeof download) => void (current = f ?? download)

/** The group's picture as a square AVIF; null when it has none; undefined when it could not be had (keep what there is). */
export async function groupIcon(device_id: number, wa_id: string): Promise<Uint8Array | null | undefined> {
    try {
        const url = await fetchGroupIconUrl(device_id, wa_id)
        if (url === null) return null
        const image = sharp(await current(url), { limitInputPixels: 4096 * 4096, pages: 1 })
        return await image.rotate().resize(GROUP_ICON_SIDE, GROUP_ICON_SIDE).avif({ quality: 60, effort: 2 }).toBuffer()
    } catch (e) {
        console.error("group icon:", e instanceof Error ? e.message : e)
        return undefined
    }
}
