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
import { GoogleIcon, LoggedOutPage, LoginScript } from "./login"
import { asset } from "./assets"
import { langs } from "./i18n/langs"
import type { Lang } from "./i18n"
import { reportError } from "./discord"
import { deleteGoogleToken, loadGoogleToken, saveGoogleToken } from "./google-token"
import { CONTACT_NAME_MAX, GOOGLE_IMPORT_MAX_PAGES, GOOGLE_IMPORT_PAGE_SIZE, LOGIN_COOKIE_TTL_S } from "./limits"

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

// The flow (the permission is given once, then every visit of /import-contacts reads the contacts):
//  /import-contacts without the permission -> its button opens a new tab at /login?contacts=1 -> Google (contacts scope, offline)
//  -> /login?code (Google's one registered redirect URI) -> finishContactsImport keeps the encrypted refresh token and answers with
//  a page that tells the other tabs (public/login.js) and closes itself -> the /import-contacts tab reloads and now reads the contacts.
// Its own state cookie (never the login's), and the flow is named by the state itself: a cookie left behind by an abandoned
// import must not take over the next normal login.
const STATE = "g_cstate";
const STATE_PREFIX = "contacts.";

/** /login?contacts=1 for a logged-in user: send them to Google's consent screen for the contacts scope (offline: we keep a refresh token). */
export const startContactsImport = (c: Context, redirectUri: string) => {
    const state = `${STATE_PREFIX}${crypto.randomUUID()}`;
    setCookie(c, STATE, state, { httpOnly: true, sameSite: "Lax" as const, secure, path: "/", maxAge: LOGIN_COOKIE_TTL_S });
    const params = new URLSearchParams({
        client_id: config.google.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: CONTACTS_SCOPE,
        include_granted_scopes: "true",
        access_type: "offline",
        prompt: "consent", // Google gives a refresh token only with the consent screen
        state,
    });
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
};

/** Is this /login callback the answer to an import (its state says so)? */
export const isContactsImport = (c: Context) => c.req.query("state")?.startsWith(STATE_PREFIX) === true;

const genderValue = (g: number | null) => (g === null ? "" : String(g));

export type GrantStatus = "ok" | "denied" | "failed";

const ContactsDonePage = ({ lang, status }: { lang: Lang; status: GrantStatus }) => {
    const t = langs[lang].dash.contacts;
    return (
        <Layout title={langs[lang].pageTitle(t.importGoogle)} path="/login" lang={lang}>
            <main class="doc" data-contacts-done data-status={status}>
                <article>
                    <h1>{t.importGoogle}</h1>
                    <p>{status === "denied" ? t.googleDenied : status === "failed" ? t.googleFailed : ""}</p>
                    <p class="muted">{langs[lang].login.closeTab}</p>
                    <p>
                        <a class="button" href="/import-contacts">{langs[lang].login.continue}</a>
                    </p>
                </article>
            </main>
            <LoginScript />
        </Layout>
    );
};

/** /login?code (or ?error) of the contacts flow: keep the refresh token, then answer with the page that tells the other tabs and closes. */
export async function finishContactsImport(c: Context, redirectUri: string) {
    const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"));
    const page = (status: GrantStatus) => c.html(<ContactsDonePage lang={lang} status={status} />);
    const { code, state, error } = c.req.query();
    const expected = getCookie(c, STATE);
    deleteCookie(c, STATE, { path: "/" });
    if (!state || state !== expected) return page("failed");
    if (error || !code) return page("denied");
    const userId = getSession(c)?.user_id;
    const secret = process.env.GOOGLE_CLIENT_SECRET;
    if (!userId || !secret) return page("failed");
    try {
        const res = await http("https://oauth2.googleapis.com/token", {
            method: "POST",
            body: new URLSearchParams({ code, client_id: config.google.clientId, client_secret: secret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
        });
        if (!res.ok) throw new Error(`token ${res.status}`);
        const { refresh_token, scope } = (await res.json()) as { refresh_token?: string; scope?: string };
        // The user can untick the permission on Google's screen: then the token has no contacts access.
        if (!scope?.split(" ").includes(CONTACTS_SCOPE)) return page("denied");
        if (!refresh_token) throw new Error("no refresh token");
        await saveGoogleToken(userId, refresh_token);
        return page("ok");
    } catch (err) {
        reportError("google contacts import", err);
        return page("failed");
    }
}

/** A fresh access token for the stored refresh token; null (and the token is dropped) when Google no longer accepts it (access withdrawn). */
async function accessToken(userId: number, refresh: string): Promise<string | null> {
    const secret = process.env.GOOGLE_CLIENT_SECRET;
    if (!secret) throw new Error("GOOGLE_CLIENT_SECRET is not configured");
    const res = await http("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({ refresh_token: refresh, client_id: config.google.clientId, client_secret: secret, grant_type: "refresh_token" }),
    });
    if (!res.ok) {
        // Only "invalid_grant" means the user withdrew the access (or the token expired); any other error is ours or Google's.
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (body.error === "invalid_grant") {
            await deleteGoogleToken(userId);
            return null;
        }
        throw new Error(`token ${res.status} ${body.error ?? ""}`);
    }
    const { access_token } = (await res.json()) as { access_token?: string };
    if (!access_token) throw new Error("no access token");
    return access_token;
}

/**
 * GET /import-contacts. Never redirects. Logged out: a login button. Logged in without the permission: the button that asks for it
 * in a new tab (public/import-contacts.js reloads the page when that tab is done). With it: the contacts are read now and listed.
 */
export const importPage = async (c: Context) => {
    const lang = pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"));
    c.header("cache-control", "no-store");
    const t = langs[lang].dash.contacts;
    const userId = getSession(c)?.user_id;
    if (!userId)
        return c.html(
            <LoggedOutPage title={t.importGoogle} path="/import-contacts" lang={lang}>
                <p>{t.pickIntro}</p>
            </LoggedOutPage>,
        );
    const refresh = await loadGoogleToken(userId);
    if (!refresh) return c.html(<AllowPage lang={lang} />);
    try {
        const token = await accessToken(userId, refresh);
        if (!token) return c.html(<AllowPage lang={lang} />);
        const candidates = await candidatePeople(userId, await fetchPeople(token));
        return c.html(candidates.rows.length ? <PickPage lang={lang} c={candidates} /> : <MessagePage lang={lang} text={t.pickNothingNew} />);
    } catch (err) {
        reportError("google contacts import", err);
        return c.html(<MessagePage lang={lang} text={t.googleFailed} />);
    }
};

const MessagePage = ({ lang, text }: { lang: Lang; text: string }) => {
    const t = langs[lang].dash.contacts;
    return (
        <Layout title={langs[lang].pageTitle(t.importGoogle)} path="/import-contacts" lang={lang}>
            <main class="doc pick">
                <article>
                    <h1>{t.importGoogle}</h1>
                    <p>{text}</p>
                    <p>
                        <a class="button" href={`/${lang}/dash#contacts`}>{langs[lang].login.continue}</a>
                    </p>
                </article>
            </main>
        </Layout>
    );
};

/** The permission is missing: what the import asks Google for, and the button that asks for it in a new tab. */
const AllowPage = ({ lang }: { lang: Lang }) => {
    const t = langs[lang].dash.contacts;
    return (
        <Layout title={langs[lang].pageTitle(t.importGoogle)} path="/import-contacts" lang={lang}>
            <main class="doc pick" data-allow>
                <article>
                    <h1>{t.importGoogle}</h1>
                    <p>{t.pickIntro}</p>
                    <p>
                        <a class="button google" id="pick-google" href="/login?contacts=1" rel="nofollow"><GoogleIcon />{t.pickConnect}</a>
                    </p>
                </article>
            </main>
            <script src={asset("/import-contacts.js")} defer></script>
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

