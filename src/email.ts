/**
 * Transactional email via Resend (plain `fetch`, no SDK). `RESEND_API_KEY` comes from `.env` / app env.
 * The sending domain (berta.co) must be verified in Resend.
 */
import { EMAIL_BATCH_MAX, EMAIL_BATCH_PAUSE_MS } from "./limits";

export const EMAIL_FROM = "berta.co <noreply@berta.co>";

export type EmailInput = { to: string; subject: string; text: string; html?: string; headers?: Record<string, string> };

export class EmailError extends Error {}

export async function sendEmail(input: EmailInput): Promise<{ id: string }> {
    const key = process.env.RESEND_API_KEY;
    if (!key) throw new EmailError("RESEND_API_KEY is not set");
    const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: EMAIL_FROM, ...input }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) throw new EmailError(`Resend ${res.status}: ${body.message ?? "unknown error"}`);
    return { id: body.id };
}

/** What became of one email of a batch: Resend's id, or why it was not sent. */
export type SendResult = { id: string } | { error: string };

/**
 * Sends many emails with Resend's batch API: one call per `EMAIL_BATCH_MAX`, `pauseMs` apart. A batch is all or nothing on
 * Resend's side (one bad address rejects the call), so a rejected batch is sent again one email at a time: the bad one
 * fails alone. Never throws; the result of each email is at its own index.
 */
export async function sendEmails(inputs: EmailInput[], pauseMs = EMAIL_BATCH_PAUSE_MS): Promise<SendResult[]> {
    const results: SendResult[] = [];
    for (let i = 0; i < inputs.length; i += EMAIL_BATCH_MAX) {
        if (i > 0) await Bun.sleep(pauseMs);
        const chunk = inputs.slice(i, i + EMAIL_BATCH_MAX);
        const sent = await sendBatch(chunk);
        if (sent) {
            results.push(...sent);
            continue;
        }
        for (const [j, input] of chunk.entries()) {
            if (j > 0) await Bun.sleep(pauseMs);
            results.push(await sendEmail(input).catch((e) => ({ error: e instanceof Error ? e.message : String(e) })));
        }
    }
    return results;
}

/** One batch call: the result of each email in order, or null when Resend refused the batch as a whole (nothing was sent). */
async function sendBatch(chunk: EmailInput[]): Promise<SendResult[] | null> {
    const key = process.env.RESEND_API_KEY;
    const all = (error: string): SendResult[] => chunk.map(() => ({ error }));
    if (!key) return all("RESEND_API_KEY is not set");
    try {
        const res = await fetch("https://api.resend.com/emails/batch", {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify(chunk.map((e) => ({ from: EMAIL_FROM, ...e }))),
        });
        if (!res.ok) return null;
        const body = (await res.json().catch(() => ({}))) as { data?: { id?: string }[] };
        const ids = body.data?.map((d) => d.id);
        // Accepted but unreadable: it may have been sent, so nobody sends it again now.
        if (!ids || ids.length !== chunk.length || ids.some((id) => !id)) return all("Resend: unreadable answer to a batch");
        return ids.map((id) => ({ id: id! }));
    } catch (e) {
        // No answer: it may have been sent, so nobody sends it again now (the job retries later).
        return all(e instanceof Error ? e.message : String(e));
    }
}
