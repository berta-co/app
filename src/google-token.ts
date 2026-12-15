import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { db } from "../db"

// The refresh token of a user who allowed read-only access to their Google contacts (src/google-contacts.tsx). Stored encrypted
// (AES-256-GCM, key derived from COOKIE_SECRET) so a copy of the database alone does not give access to anyone's contacts.
const key = () => {
    const s = process.env.COOKIE_SECRET
    if (!s) throw new Error("COOKIE_SECRET is not configured")
    return createHash("sha256").update(`google-token:${s}`).digest()
}

export const sealToken = (token: string): string => {
    const iv = randomBytes(12)
    const cipher = createCipheriv("aes-256-gcm", key(), iv)
    const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")
}

/** The token, or null when it cannot be decrypted (a changed secret): the user then allows access again. */
export const openToken = (sealed: string): string | null => {
    try {
        const raw = Buffer.from(sealed, "base64")
        const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12))
        decipher.setAuthTag(raw.subarray(12, 28))
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8")
    } catch {
        return null
    }
}

export async function saveGoogleToken(userId: number, token: string): Promise<void> {
    const refresh_token = sealToken(token)
    await db.insertInto("google_tokens").values({ user_id: userId, refresh_token }).onConflict((oc) => oc.column("user_id").doUpdateSet({ refresh_token, created_at: new Date() })).execute()
}

export async function loadGoogleToken(userId: number): Promise<string | null> {
    const row = await db.selectFrom("google_tokens").select("refresh_token").where("user_id", "=", userId).executeTakeFirst()
    return row ? openToken(row.refresh_token) : null
}

export async function deleteGoogleToken(userId: number): Promise<void> {
    await db.deleteFrom("google_tokens").where("user_id", "=", userId).execute()
}
