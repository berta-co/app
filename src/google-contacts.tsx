import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { config } from "../config"
import { GENDERS, addContactInput } from "./api"
import { db } from "../db"
import { LANG_COOKIE, pickLang } from "./i18n/langs"
import { getUsage } from "./quota"
import { origin } from "./origin"
import { getSession } from "./session"
import { Layout } from "./layout"
import { LoginScript } from "./login"
import { asset } from "./assets"
import { langs } from "./i18n/langs"
import type { Lang } from "./i18n"
import { reportError } from "./discord"
import { CONTACT_NAME_MAX, GOOGLE_IMPORT_MAX_PAGES, GOOGLE_IMPORT_PAGE_SIZE, GOOGLE_IMPORT_PICK_TTL_S, LOGIN_COOKIE_TTL_S } from "./limits"

// One-off "Import from Google" flow. Login only asks for `openid email`; this separate, user-initiated consent asks for the
// sensitive contacts scope. The access token is used once during the callback and never stored (no offline access).
export const CONTACTS_SCOPE = "https://www.googleapis.com/auth/contacts.readonly"
const secure = process.env.NODE_ENV === "production"

type Http = (url: string, init?: RequestInit) => Promise<Response>
const realFetch: Http = (url, init) => fetch(url, init)
let http: Http = realFetch
/** Tests inject the fetch used for Google's token and People endpoints. */
export const setGoogleContactsFetch = (f: Http | null) => {
    http = f ?? realFetch
}

type Person = {
    names?: { givenName?: string; familyName?: string; displayName?: string }[]
    phoneNumbers?: { value?: string; canonicalForm?: string }[]
    genders?: { value?: string }[]
}

/** A People API person as a row for `addContacts` (validated there): null when there is no name or no phone number. */
export const toContactRow = (p: Person) => {
    const phone = p.phoneNumbers?.[0]
    const raw = phone?.canonicalForm ?? phone?.value
    const name = p.names?.[0]
    const first = (name?.givenName ?? name?.displayName ?? "").trim()
    if (!raw || !first) return null
    const g = p.genders?.[0]?.value
    return {
        first_name: first.slice(0, CONTACT_NAME_MAX),
        last_name: (name?.givenName ? (name.familyName ?? "") : "").trim().slice(0, CONTACT_NAME_MAX),
        phone: raw,
        gender: g === "male" ? GENDERS.male : g === "female" ? GENDERS.female : null,
    }
}

const fetchPeople = async (accessToken: string): Promise<Person[]> => {
    const people: Person[] = []
    let pageToken = ""
    for (let page = 0; page < GOOGLE_IMPORT_MAX_PAGES; page++) {
        const q = new URLSearchParams({ personFields: "names,phoneNumbers,genders", pageSize: String(GOOGLE_IMPORT_PAGE_SIZE), sortOrder: "FIRST_NAME_ASCENDING" })
        if (pageToken) q.set("pageToken", pageToken)
        const res = await http(`https://people.googleapis.com/v1/people/me/connections?${q}`, { headers: { authorization: `Bearer ${accessToken}` } })
        if (!res.ok) throw new Error(`People API ${res.status}`)
        const body = (await res.json()) as { connections?: Person[]; nextPageToken?: string }
        people.push(...(body.connections ?? []))
        if (!body.nextPageToken) break
        pageToken = body.nextPageToken
    }
    return people
}

export type Candidates = { rows: NonNullable<ReturnType<typeof toContactRow>>[]; room: number }

/**
 * The Google contacts the user can choose from: those with a name and a valid phone that are not stored yet (duplicates and
 * invalid numbers are left out), and how many more contacts fit under the limit. Nothing is imported here: the user picks.
 */
export async function candidatePeople(userId: number, people: Person[]): Promise<Candidates> {
    const seen = new Set<string>()
    const usable: NonNullable<ReturnType<typeof toContactRow>>[] = []
    for (const row of people.map(toContactRow)) {
        const r = row && addContactInput.safeParse(row)
        if (!r?.success || seen.has(r.data.phone)) continue
        seen.add(r.data.phone)
        usable.push(row!)
    }
    const stored = usable.length ? new Set((await db.selectFrom("contacts").select("phone").where("user_id", "=", userId).execute()).map((r) => r.phone)) : new Set<string>()
    const rows = usable.filter((row) => !stored.has(addContactInput.parse(row).phone))
    const { contacts } = await getUsage(userId)
    return { rows, room: Math.max(0, contacts.limit - contacts.used) }
}

// The flow runs through /login (Google's one registered redirect URI), opened in a new tab by the Contacts tab:
//  /login?contacts=1 -> Google (contacts scope) -> /login?code -> finishContactsImport -> a page that tells the dashboard tab (public/login.js).
const STATE = "g_state";
const CONTACTS_FLAG = "login_contacts";

/** /login?contacts=1 for a logged-in user: send them to Google's consent screen for the contacts scope. */
export const startContactsImport = (c: Context, redirectUri: string) => {
    const state = crypto.randomUUID();
    const opts = { httpOnly: true, sameSite: "Lax" as const, secure, path: "/", maxAge: LOGIN_COOKIE_TTL_S };
    setCookie(c, STATE, state, opts);
    setCookie(c, CONTACTS_FLAG, "1", opts);
    const params = new URLSearchParams({
        client_id: config.google.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: CONTACTS_SCOPE,
        include_granted_scopes: "true",
        state,
        prompt: "consent",
    });
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
};

export const isContactsImport = (c: Context) => getCookie(c, CONTACTS_FLAG) === "1";

export type ImportOutcome = { status: "ok" | "toomany" | "denied" | "failed"; created: number; skipped: number; found: number; room: number };

const genderValue = (g: number | null) => (g === null ? "" : String(g));

const ContactsDonePage = ({ lang, r }: { lang: Lang; r: ImportOutcome }) => {
    const t = langs[lang].dash.contacts;
    const text = r.status === "ok" ? t.googleImported(r.created, r.skipped) : r.status === "toomany" ? t.googleTooMany(r.found, r.room) : r.status === "denied" ? t.googleDenied : t.googleFailed;
    return (
        <Layout title={langs[lang].pageTitle(t.importGoogle)} path="/login" lang={lang}>
            <main class="doc" data-contacts-done data-status={r.status} data-created={r.created} data-skipped={r.skipped} data-found={r.found} data-room={r.room}>
                <article>
                    <h1>{t.importGoogle}</h1>
                    <p>{text}</p>
                    <p class="muted">{langs[lang].login.closeTab}</p>
                    <p>
                        <a class="button" href={`/${lang}/dash#contacts`}>{langs[lang].login.continue}</a>
                    </p>
                </article>
            </main>
            <LoginScript />
        </Layout>
    );
};

const pending = new Map<number, { people: Person[]; expires: number }>();

/** GET /import-contacts: the picker for the list the Google callback fetched (the Import button opens it); no list (expired, restarted, all imported) shows a page with a Continue with Google button. */
export const importPage = async (c: Context) => {
    const userId = getSession(c)?.user_id;
    if (!userId) return c.redirect("/login");
    const entry = pending.get(userId);
    const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"));
    c.header("cache-control", "no-store");
    // Worked out again on every visit: what was imported meanwhile drops out, and the room is current.
    const candidates = entry && entry.expires >= Date.now() ? await candidatePeople(userId, entry.people) : null;
    if (!candidates?.rows.length) {
        pending.delete(userId);
        return c.html(<ConnectPage lang={lang} />);
    }
    return c.html(<PickPage lang={lang} c={candidates} />);
};

/** No list to pick from yet: what the import asks Google for, and the button that goes to Google's consent. */
const ConnectPage = ({ lang }: { lang: Lang }) => {
    const t = langs[lang].dash.contacts;
    return (
        <Layout title={langs[lang].pageTitle(t.importGoogle)} path="/import-contacts" lang={lang}>
            <main class="doc pick">
                <article>
                    <h1>{t.importGoogle}</h1>
                    <p>{t.pickIntro}</p>
                    <p>
                        <a class="button" href="/login?contacts=1">{t.pickConnect}</a>
                    </p>
                </article>
            </main>
        </Layout>
    );
};

const PickPage = ({ lang, c }: { lang: Lang; c: Candidates }) => {
    const t = langs[lang].dash.contacts;
    return (
        <Layout title={langs[lang].pageTitle(t.pickTitle)} path="/import-contacts" lang={lang}>
            <main class="doc pick" data-pick data-room={c.room} data-count={t.pickCount} data-over={t.pickOver} data-failed={t.googleFailed}>
                <article>
                    <h1>{t.pickTitle}</h1>
                    <p>{t.pickLead(c.rows.length)}</p>
                    <div class="pick-bar">
                        <input type="search" id="pick-filter" placeholder={t.pickFilter} aria-label={t.pickFilter} autocomplete="off" />
                    </div>
                    <ul id="pick-list" class="pick-list">
                        {c.rows.map((r) => (
                            <li data-first={r.first_name} data-last={r.last_name} data-phone={r.phone} data-gender={genderValue(r.gender)}>
                                <label>
                                    <input type="checkbox" />
                                    <span class="pick-name">{`${r.first_name} ${r.last_name}`.trim()}</span>
                                    <span class="pick-phone" dir="ltr">{r.phone}</span>
                                </label>
                            </li>
                        ))}
                    </ul>
                    <p class="muted" id="pick-empty" hidden>{t.pickNoMatch}</p>
                    <div class="pick-foot">
                        <span id="pick-status" class="muted" role="status" aria-live="polite"></span>
                        <button type="button" id="pick-submit" disabled>{t.pickImport}</button>
                    </div>
                    <p id="pick-done" hidden>
                        {t.pickDone} <a class="button" href={`/${lang}/dash#contacts`}>{langs[lang].login.continue}</a>
                    </p>
                </article>
            </main>
            <script src={asset("/import-contacts.js")} defer></script>
        </Layout>
    );
};

/** /login?code (or ?error) of the contacts flow: import, then render the page that closes this tab and tells the dashboard. */
export async function finishContactsImport(c: Context, redirectUri: string) {
    const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"));
    const page = (r: Partial<ImportOutcome> & Pick<ImportOutcome, "status">) => c.html(<ContactsDonePage lang={lang} r={{ created: 0, skipped: 0, found: 0, room: 0, ...r }} />);
    const { code, state, error } = c.req.query();
    const expected = getCookie(c, STATE);
    deleteCookie(c, STATE, { path: "/" });
    deleteCookie(c, CONTACTS_FLAG, { path: "/" });
    if (!state || state !== expected) return page({ status: "failed" });
    if (error || !code) return page({ status: "denied" });
    const userId = getSession(c)?.user_id;
    const secret = process.env.GOOGLE_CLIENT_SECRET;
    if (!userId || !secret) return page({ status: "failed" });
    try {
        const res = await http("https://oauth2.googleapis.com/token", {
            method: "POST",
            body: new URLSearchParams({ code, client_id: config.google.clientId, client_secret: secret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
        });
        if (!res.ok) throw new Error(`token ${res.status}`);
        const { access_token, scope } = (await res.json()) as { access_token?: string; scope?: string };
        if (!access_token) throw new Error("no access token");
        // The user can untick the permission on Google's screen: then the token has no contacts access.
        if (!scope?.split(" ").includes(CONTACTS_SCOPE)) return page({ status: "denied" });
        const people = await fetchPeople(access_token);
        const candidates = await candidatePeople(userId, people);
        // Nothing new to choose from: say so like a finished import. Otherwise the user picks (public/import-contacts.js).
        if (!candidates.rows.length) return page({ status: "ok", skipped: people.length });
        // The token is gone after this request: the list waits in memory (one web instance) for the picker page.
        const now = Date.now();
        for (const [id, p] of pending) if (p.expires < now) pending.delete(id);
        pending.set(userId, { people, expires: now + GOOGLE_IMPORT_PICK_TTL_S * 1000 });
        return c.redirect("/import-contacts", 303);
    } catch (err) {
        reportError("google contacts import", err);
        return page({ status: "failed" });
    }
}
