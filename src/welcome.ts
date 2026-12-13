// What a new account gets: the welcome email and the welcome template. The template: a ready-to-use message with a picture. All welcome templates share one
// Space object (config.media.welcome); each user has their own `media` row pointing at it. The text is in the language the user signed up in.
import { config } from "../config"
import { db } from "../db"
import { sendEmail, type EmailInput } from "./email"
import { welcomeEmail } from "./email-templates"
import { EmailKind, logEmail, tagEmail } from "./funnel"
import type { Lang } from "./i18n"
import { langs } from "./i18n/langs"
import { Notification, claimNotification } from "./notifications"
import { notifyUser } from "./push"

type Sender = (email: EmailInput) => Promise<unknown>
const defaultSender: Sender | null = process.env.NODE_ENV === "test" ? null : sendEmail
let sender = defaultSender
/** Tests only; null restores the default (which sends nothing under `bun test`). */
export const setWelcomeSender = (send: Sender | null) => void (sender = send ?? defaultSender)

/** Emails a new account once. */
export async function sendWelcomeEmail(userId: number, email: string, lang: Lang, active: boolean): Promise<void> {
    if (!(await claimNotification(userId, Notification.Welcome))) return
    if (!sender) return
    const tagged = tagEmail({ to: email, ...welcomeEmail(lang, active) })
    await sender(tagged.email)
    await logEmail(userId, EmailKind.Welcome, tagged.token)
}

/** Creates the welcome template (with the shared image) for a new user. Not subject to the template limit. */
export async function createWelcomeTemplate(userId: number, lang: Lang = "en"): Promise<number> {
    const { name, body } = langs[lang].welcome
    const id = await db.transaction().execute(async (trx) => {
        // No creation time: not a template the user made (job/meta.ts).
        const t = await trx.insertInto("templates").values({ user_id: userId, name, body, lang, created_at: null }).returning("template_id").executeTakeFirstOrThrow()
        await trx.insertInto("media").values({ ...config.media.welcome, user_id: userId, template_id: t.template_id }).execute()
        return t.template_id
    })
    void notifyUser(userId, ["templates", "schedules"])
    return id
}
