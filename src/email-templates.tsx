// Transactional email templates, written as JSX (hono/jsx renders to an HTML string). Email clients ignore most CSS,
// so the layout is tables with inline styles only. Each template returns `{ subject, text, html }` for `sendEmail`.
import type { Child } from "hono/jsx"
import type { Lang } from "./i18n"
import { langs } from "./i18n/langs"

const SITE = "https://berta.co"
const BRAND = "#c9305c"
const FG = "#0d0d0d"
const MUTED = "#5d5d5d"
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`

export type Email = { subject: string; text: string; html: string }

type Tone = "warn" | "alert" | "hello"
const TONES: Record<Tone, { bg: string; fg: string; icon: string }> = {
    warn: { bg: "#fff4e0", fg: "#9a5b00", icon: "⚡" },
    alert: { bg: "#fde8ee", fg: BRAND, icon: "📵" },
    hello: { bg: "#e5f8ec", fg: "#128c7e", icon: "👋" },
}

function Shell(p: { preview: string; tone: Tone; title: string; children: Child; cta: { label: string; href: string }; footer: string; lang: Lang; unsubscribe?: { label: string; href: string } }) {
    const tone = TONES[p.tone]
    const t = langs[p.lang]
    return (
        <html lang={t.lang} dir={t.dir}>
            <head>
                <meta charset="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <meta name="color-scheme" content="light" />
                <title>{p.title}</title>
            </head>
            <body style={`margin:0;padding:0;background:#efeae2;font-family:${FONT};color:${FG};`}>
                {/* Inbox preview text */}
                <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{p.preview}</div>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#efeae2;">
                    <tr>
                        <td align="center" style="padding:32px 12px;">
                            <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="width:100%;max-width:480px;">
                                <tr>
                                    <td style="padding:0 4px 16px;">
                                        <a href={SITE} style={`font-size:20px;font-weight:700;color:${FG};text-decoration:none;letter-spacing:-.3px;`}>
                                            <img src={`${SITE}/logo-64.png`} width="28" height="28" alt="" style={`vertical-align:middle;border:0;border-radius:6px;margin-${t.dir === "rtl" ? "left" : "right"}:8px;`} />
                                            berta.co
                                        </a>
                                    </td>
                                </tr>
                                <tr>
                                    <td style="background:#ffffff;border-radius:16px;padding:36px 32px;box-shadow:0 1px 2px rgba(0,0,0,.05);">
                                        <table role="presentation" cellpadding="0" cellspacing="0">
                                            <tr>
                                                <td align="center" width="52" height="52" style={`width:52px;height:52px;border-radius:26px;background:${tone.bg};color:${tone.fg};font-size:24px;line-height:52px;text-align:center;`}>
                                                    {tone.icon}
                                                </td>
                                            </tr>
                                        </table>
                                        <h1 style={`margin:20px 0 12px;font-size:24px;line-height:1.25;font-weight:700;color:${FG};letter-spacing:-.4px;`}>{p.title}</h1>
                                        <div style={`font-size:16px;line-height:1.6;color:${MUTED};`}>{p.children}</div>
                                        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 4px;">
                                            <tr>
                                                <td align="center" bgcolor={BRAND} style={`border-radius:10px;background:${BRAND};`}>
                                                    <a
                                                        href={p.cta.href}
                                                        style={`display:inline-block;padding:14px 28px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;font-family:${FONT};`}
                                                    >
                                                        {p.cta.label} {t.dir === "rtl" ? "←" : "→"}
                                                    </a>
                                                </td>
                                            </tr>
                                        </table>
                                    </td>
                                </tr>
                                <tr>
                                    <td style={`padding:20px 8px 0;font-size:13px;line-height:1.5;color:${MUTED};text-align:center;`}>
                                        {p.footer}
                                        <br />
                                        {p.unsubscribe && (
                                            <>
                                                <a href={p.unsubscribe.href} style={`color:${MUTED};`}>{p.unsubscribe.label}</a>
                                                <br />
                                            </>
                                        )}
                                        <a href={SITE} style={`color:${MUTED};`}>berta.co</a> · {t.emails.tagline}
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                </table>
            </body>
        </html>
    )
}

const render = (node: unknown) => "<!doctype html>" + String(node)
const strong = (s: Child) => <strong style={`color:${FG};`}>{s}</strong>
const P = (p: { children: Child }) => <p style="margin:0 0 12px;">{p.children}</p>

/** `body` parts of a translation, with its bold values (isolated, since they may be in the other direction). */
const bold = (value: string) => (
    <strong style={`color:${FG};`}>
        <bdi>{value}</bdi>
    </strong>
)

const dash = (lang: Lang, hash = "", query = "") => `${SITE}/${lang}/dash${query}${hash}`

/** The credits are expected to run out in about `days` days at the recent pace. */
export function runwayEmail(lang: Lang, days: number, balance: number): Email {
    const t = langs[lang].emails.runway
    const href = dash(lang, "#usage")
    return {
        subject: t.subject(days),
        text: `${t.text(balance, days)}: ${href}\n`,
        html: render(
            <Shell lang={lang} tone="warn" preview={t.preview(balance, days)} title={t.title(days)} cta={{ label: t.cta, href }} footer={t.footer}>
                <P>{t.body(balance, days, bold)}</P>
                <P>{t.warning}</P>
            </Shell>,
        ),
    }
}

/** The balance hit zero: the schedules were paused. */
export function outOfCreditsEmail(lang: Lang): Email {
    const t = langs[lang].emails.outOfCredits
    const href = dash(lang, "#usage")
    return {
        subject: t.subject,
        text: `${t.text}: ${href}\n`,
        html: render(
            <Shell lang={lang} tone="alert" preview={t.preview} title={t.title} cta={{ label: t.cta, href }} footer={t.footer}>
                <P>{t.body(bold)}</P>
                <P>{t.resume}</P>
            </Shell>,
        ),
    }
}

/** WhatsApp logged the device out; it must be paired again. */
export function deviceLoggedOutEmail(lang: Lang, deviceName: string): Email {
    const t = langs[lang].emails.loggedOut
    const href = dash(lang, "#setup")
    return {
        subject: t.subject(deviceName),
        text: `${t.text(deviceName)}\n\n${t.link}: ${href}\n`,
        html: render(
            <Shell lang={lang} tone="alert" preview={t.preview(deviceName)} title={t.title} cta={{ label: t.cta, href }} footer={t.footer}>
                <P>{t.body(deviceName, bold)}</P>
                <P>{t.repair}</P>
            </Shell>,
        ),
    }
}

/** A spot is free: the button activates whoever confirms first (src/activate-page.tsx). */
export function inviteEmail(lang: Lang, url: string): Email {
    const t = langs[lang].emails.invite
    return {
        subject: t.subject,
        text: `${t.text}: ${url}\n`,
        html: render(
            <Shell lang={lang} tone="warn" preview={t.preview} title={t.title} cta={{ label: t.cta, href: url }} footer={t.footer}>
                <P>{t.body(bold)}</P>
                <P>{t.next}</P>
            </Shell>,
        ),
    }
}

export type Reminder = "phone" | "pair" | "contacts" | "schedule" | "app" | "referral" | "questionnaire" | "test"
const REMINDER_TABS: Record<Reminder, string> = { phone: "", pair: "#setup", contacts: "#contacts", schedule: "#scheduling", app: "#setup", referral: "#referral", questionnaire: "", test: "" }

/** An onboarding reminder (job/reminders.ts): promotional, so it ends with the opt-out link. */
export function reminderEmail(lang: Lang, step: Reminder, unsubscribeUrl: string): Email {
    const { reminders } = langs[lang].emails
    const t = reminders[step]
    // The tags let PostHog tell the click-through of each reminder from other visits (no tracker, only our own link).
    const href = dash(lang, REMINDER_TABS[step], `?utm_source=email&utm_medium=reminder&utm_campaign=${step}`)
    return {
        subject: t.subject,
        text: `${t.body}\n\n${t.cta}: ${href}\n\n${reminders.footer}\n${reminders.unsubscribe}: ${unsubscribeUrl}\n`,
        html: render(
            <Shell lang={lang} tone="hello" preview={t.body} title={t.title} cta={{ label: t.cta, href }} footer={reminders.footer} unsubscribe={{ label: reminders.unsubscribe, href: unsubscribeUrl }}>
                <P>{t.body}</P>
            </Shell>,
        ),
    }
}

/**
 * A survey invitation (job/surveys.ts): promotional, so it ends with the opt-out link. The survey's own title and language;
 * the tags let PostHog and the Resend dashboard tell the click-through of each survey apart.
 */
export function surveyInviteEmail(lang: Lang, survey: { survey_id: number; title: string; credits: number }, unsubscribeUrl: string): Email {
    const { reminders, surveyInvite: t } = langs[lang].emails
    const href = `${SITE}/${lang}/survey/${survey.survey_id}?utm_source=email&utm_medium=survey&utm_campaign=survey-${survey.survey_id}`
    const body = t.body(survey.title, survey.credits)
    return {
        subject: t.subject(survey.credits),
        text: `${body}\n\n${t.cta}: ${href}\n\n${t.footer}\n${reminders.unsubscribe}: ${unsubscribeUrl}\n`,
        html: render(
            <Shell lang={lang} tone="hello" preview={survey.title} title={t.title} cta={{ label: t.cta, href }} footer={t.footer} unsubscribe={{ label: reminders.unsubscribe, href: unsubscribeUrl }}>
                {body.split("\n\n").map((paragraph) => <P>{paragraph}</P>)}
            </Shell>,
        ),
    }
}

/** Sent once to every new account, in the language it signed up in; `active` is false for a waitlisted one. */
export function welcomeEmail(lang: Lang, active: boolean): Email {
    const { welcome } = langs[lang].emails
    const w = active ? welcome.active : welcome.waitlisted
    const href = `${SITE}/${lang}/${active ? "dash#setup" : "waitlist"}`
    return {
        subject: w.subject,
        text: `${w.body}\n\n${w.setup}\n\n${w.cta}: ${href}\n`,
        html: render(
            <Shell lang={lang} tone="hello" preview={w.body} title={w.title} cta={{ label: w.cta, href }} footer={welcome.footer}>
                <P>{w.body}</P>
                <P>{strong(w.setup)}</P>
            </Shell>,
        ),
    }
}
