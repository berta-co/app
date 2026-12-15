import { recordEmailClick, recordVisit, saveAccountSource } from "./funnel";
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { ASSET_PATHS, serveAsset } from "./assets";
import { secureHeaders } from "hono/secure-headers";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { config } from "../config";
import { db } from "../db";
import { admin } from "./admin";
import { apiRoutes } from "./api-routes";
import { blogPages } from "./blog/pages";
import { blogPosts } from "./blog/store";
import { NotFoundError, setTemplateImageBytes, uploadMessageImage } from "./api";
import { MediaError } from "./media";
import { verifyMessageUpload, verifyUpload } from "./upload-token";
import { dash, dashPage } from "./dash";
import { InAppBrowserPage, isInAppBrowser, LoginDonePage } from "./login";
import { dummyOnboardingPage } from "./dummy-onboarding";
import { feedbackPage } from "./feedback-page";
import { surveyPage } from "./survey-page";
import { notifyDiscord, reportError } from "./discord";
import { grantFreeCredits } from "./credits";
import { recordReferral, REF_COOKIE, verifyReferralToken } from "./referrals";
import { health } from "./health";
import { githubStars } from "./github-stars";
import { activateNewUser } from "./waitlist";
import { waitlistPage } from "./waitlist-page";
import { createWelcomeTemplate, sendWelcomeEmail } from "./welcome";
import { mcp } from "./mcp";
import { oauth, wellKnown } from "./oauth";
import { pages, type LangEnv } from "./pages";
import { NotFoundPage } from "./not-found-page";
import { removalPage } from "./removal-page";
import { unsubscribePage } from "./unsubscribe-page";
import { activatePage } from "./activate-page";
import { isPublicPage, seo } from "./seo";
import { track } from "./posthog";
import { adClick, keepAdClick, keepForMeta, splitState, stateWithClick, trackMeta } from "./meta";
import { LANGS, LANG_COOKIE, isLang, pickLang, splitLangPath } from "./i18n/langs";
import type { Lang } from "./i18n";
import { handleDodoEvent, verifyWebhookAny } from "./billing";
import { finishContactsImport, importPage, isContactsImport, startContactsImport } from "./google-contacts";
import { hostRedirect, isSameOriginRequest, origin } from "./origin";
import { clearSession, getSession, setSession } from "./session";
import { IMAGE_MAX_BYTES, LOGIN_COOKIE_TTL_S, REFERRAL_COOKIE_DAYS } from "./limits";

const secure = process.env.NODE_ENV === "production";

const app = new Hono();

// Wrong host (www.berta.co): send browsers to https://berta.co.
app.use("*", async (c, next) => {
    const to = hostRedirect(new URL(c.req.url));
    return to ? c.redirect(to, 301) : next();
});

// Security headers on every response. No inline scripts exist; inline styles are used (progress bars). Dodo's checkout
// overlay is an iframe on *.dodopayments.com; Cross-origin resource policy stays off: the logos are loaded by email clients.
const dodo = "https://*.dodopayments.com";
// Session recording of the dashboard (src/client/record-options.ts): its settings come from PostHog's assets host.
const replay = [config.posthog.host, "https://eu-assets.i.posthog.com"];
// The FCM web SDK (live updates) registers the browser with these two Google endpoints.
const fcm = ["https://firebaseinstallations.googleapis.com", "https://fcmregistrations.googleapis.com"];
app.use(
    secureHeaders({
        contentSecurityPolicy: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", config.media.publicBaseUrl],
            connectSrc: ["'self'", dodo, ...fcm, ...replay, ...(secure ? [] : ["ws:"])],
            frameSrc: [dodo],
            frameAncestors: ["'none'"],
            baseUri: ["'self'"],
            objectSrc: ["'none'"],
        },
        crossOriginResourcePolicy: false,
        crossOriginOpenerPolicy: false,
        xFrameOptions: "DENY",
        strictTransportSecurity: "max-age=31536000; includeSubDomains",
        referrerPolicy: "strict-origin-when-cross-origin",
    }),
);

// A link in one of our emails was opened (src/funnel.ts): before any redirect drops the request.
app.use("*", async (c, next) => {
    if (c.req.method === "GET" && c.req.query("em")) recordEmailClick(c);
    await next();
});

// A page address typed or linked with a trailing slash: the one without it.
app.use("*", async (c, next) => {
    const { pathname, search } = new URL(c.req.url);
    const bare = pathname.replace(/(?<=.)\/+$/, "");
    if (bare === pathname || !["GET", "HEAD"].includes(c.req.method) || !isPageAddress(bare)) return next();
    return c.redirect(`${bare}${search}`, 301);
});

// CSRF: cookie-authenticated endpoints reject cross-origin state changes. /mcp, /oauth/token, /oauth/register and the
// Dodo webhook are cross-origin by design and use bearer tokens or signatures instead of the cookie.
const cookieAuthed = ["/api/*", "/dash/*", "/admin/*", "/feedback", "/feedback/*", ...LANGS.flatMap((l) => [`/${l}/feedback`, `/${l}/feedback/*`, `/${l}/survey/*`]), "/oauth/authorize", "/logout"];
for (const path of cookieAuthed) {
    app.use(path, async (c, next) => {
        if (["GET", "HEAD", "OPTIONS"].includes(c.req.method) || isSameOriginRequest(c.req.raw.headers, origin(c))) return next();
        return c.json({ error: "cross-origin request rejected" }, 403);
    });
}

for (const path of ASSET_PATHS) app.use(path.endsWith("/") ? `${path}*` : path, serveAsset);

// Pages live under /<lang>/ (the URL says the language; see src/i18n). A page opened without a language goes to the visitor's:
// the `lang` cookie, else Accept-Language, else English. API, MCP, OAuth, webhooks and the JSON under /dash stay unprefixed.
const langOf = (c: Context): Lang => pickLang(getCookie(c, LANG_COOKIE), c.req.header("accept-language"));
const PAGES = ["/", "/about", "/guide", "/mcp-setup", "/pricing", "/privacy", "/terms", "/privacy.txt", "/terms.txt", "/feedback", "/dash", "/waitlist", "/dummy-onboarding", "/blog", "/blog/feed.xml"];
// A post's address: which ones exist is in the database, so any is redirected (an unknown one is then not found).
const POST_PATH = /^\/blog\/[a-z0-9-]+$/;
const isPage = (path: string) => PAGES.includes(path) || POST_PATH.test(path);
/** A page's address, with or without a language. */
const isPageAddress = (path: string) => {
    const { lang, rest } = splitLangPath(path);
    return isPage(lang ? rest : path);
};
app.use("*", async (c, next) => {
    const { pathname, search } = new URL(c.req.url);
    if (!["GET", "HEAD"].includes(c.req.method) || !isPage(pathname)) return next();
    c.header("Vary", "Accept-Language, Cookie");
    // A request with neither a language cookie nor Accept-Language is a crawler (every browser sends the header): a permanent
    // redirect, so Google keeps the English URL as canonical instead of the bare one. Browsers get a temporary one.
    const crawler = !getCookie(c, LANG_COOKIE) && !c.req.header("accept-language");
    return c.redirect(`/${langOf(c)}${pathname === "/" ? "" : pathname}${search}`, crawler ? 301 : 302);
});

const localized = new Hono<LangEnv>();
const rememberLang: MiddlewareHandler<LangEnv> = async (c, next) => {
    const lang = c.req.param("lang");
    if (!isLang(lang)) return c.notFound();
    c.set("lang", lang);
    if (getCookie(c, LANG_COOKIE) !== lang) setCookie(c, LANG_COOKIE, lang, { sameSite: "Lax", secure, path: "/", maxAge: 365 * 86400 });
    await next();
};
localized.use("*", rememberLang);
// Analytics: a served public page is a page view (not a HEAD, a redirect or an error). Facebook ads: src/meta.ts.
localized.use("*", async (c, next) => {
    await next();
    if (c.req.method !== "GET" || c.res.status !== 200 || !c.res.headers.get("content-type")?.startsWith("text/html")) return;
    if (!(await isPublicPage(c.req.path.replace(/^\/[^/]+/, "")))) return;
    track(c, "$pageview");
    // The admin funnel counts visitors: someone who is logged in is not one (an email click is counted above).
    if (!getSession(c)) recordVisit(c);
    const fbc = adClick(c);
    trackMeta(c, "PageView", fbc ? { fbc } : null);
    keepAdClick(c);
});
localized.route("/dash", dashPage);
localized.route("/waitlist", waitlistPage);
localized.route("/dummy-onboarding", dummyOnboardingPage);
localized.route("/feedback", feedbackPage);
localized.route("/survey", surveyPage);
localized.route("/", pages);
localized.route("/", blogPages(blogPosts));

// Only the OAuth consent screen, the public feedback page and a survey may be returned to after login (never an open redirect).
const safeNext = (v: string | undefined) => (v && new RegExp(`^(\\/oauth\\/authorize\\?[\\x21-\\x7e]*|(\\/(${LANGS.join("|")}))?\\/feedback|\\/(${LANGS.join("|")})\\/survey\\/\\d{1,9})$`).test(v) ? v : undefined);

/** Logs the owner of `email` in (the caller has proven it), creating the account on the first visit. */
async function signIn(c: Context, email: string, lang: Lang, fbc: string | null) {
    const address = email.toLowerCase();
    const user = await db
        .insertInto("users")
        // Explicit NULL: the live column may still have the migration's temporary DEFAULT now(), meant for the old code.
        .values({ email: address, activated_at: null, lang })
        .onConflict((oc) => oc.column("email").doUpdateSet({ email: address }))
        .returning("user_id")
        .executeTakeFirstOrThrow();
    if (await grantFreeCredits(user.user_id)) {
        const active = await activateNewUser(user.user_id).catch((e) => (reportError("activation", e), false));
        notifyDiscord("signup", `new user #${user.user_id}${active ? "" : " (waitlisted)"}`);
        await recordReferral(user.user_id, getCookie(c, REF_COOKIE)).catch((e) => reportError("referral", e));
        track(c, "signup", { waitlisted: !active });
        await saveAccountSource(c, user.user_id, fbc !== null).catch((e) => reportError("account source", e));
        trackMeta(c, "CompleteRegistration", await keepForMeta(c, user.user_id, address, fbc));
        // Not awaited: the login does not wait for the mail service.
        void sendWelcomeEmail(user.user_id, address, lang, active).catch((e) => reportError("welcome email", e));
        await createWelcomeTemplate(user.user_id, lang).catch((e) => reportError("welcome template", e));
    }
    deleteCookie(c, REF_COOKIE, { path: "/" });
    setSession(c, user.user_id);
}

const GOOGLE_STATE = "g_state";
const redirectUri = (c: Context) => `${origin(c)}/login`;

// /login is both the entry point and Google's redirect URI.
app.get("/import-contacts", importPage);
app.get("/login", async (c) => (c.req.query("code") || c.req.query("error") ? await googleCallback(c) : googleStart(c)));

// Step 1: send the user to Google's consent screen.
const LOGIN_NEXT = "login_next";
// Set when the login was opened in a new tab by a gated page: it ends on a page that tells the other tabs (public/login.js).
const LOGIN_POPUP = "login_popup";
const googleStart = async (c: Context) => {
    // "Import from Google" on the Contacts tab: opened in a new tab by a logged-in user, reuses /login as the redirect URI.
    const session = getSession(c);
    if (c.req.query("contacts") === "1" && session) return startContactsImport(c, redirectUri(c));
    const next = safeNext(c.req.query("next"));
    const popup = c.req.query("popup") === "1";
    const lang = langOf(c);
    if (getSession(c)) return popup && !next ? c.html(<LoginDonePage lang={lang} />) : c.redirect(next ?? `/${lang}/dash`);
    if (popup) setCookie(c, LOGIN_POPUP, "1", { httpOnly: true, sameSite: "Lax", secure, path: "/", maxAge: LOGIN_COOKIE_TTL_S });
    if (next) setCookie(c, LOGIN_NEXT, next, { httpOnly: true, sameSite: "Lax", secure, path: "/", maxAge: LOGIN_COOKIE_TTL_S });
    track(c, "signin_click");
    recordVisit(c, true);
    if (isInAppBrowser(c.req.header("user-agent") ?? "")) {
        const click = adClick(c)?.split(".")[3];
        return c.html(<InAppBrowserPage url={`${origin(c)}/${lang}${click ? `?fbclid=${click}` : ""}`} lang={lang} />);
    }
    const nonce = crypto.randomUUID();
    setCookie(c, GOOGLE_STATE, nonce, { httpOnly: true, sameSite: "Lax", secure, path: "/", maxAge: LOGIN_COOKIE_TTL_S });
    const params = new URLSearchParams({
        client_id: config.google.clientId,
        redirect_uri: redirectUri(c),
        response_type: "code",
        scope: "openid email",
        state: stateWithClick(nonce, adClick(c)),
        prompt: "select_account",
    });
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
};

// Step 2: Google redirects back with ?code&state; exchange the code for an ID token.
const googleCallback = async (c: Context) => {
    if (isContactsImport(c)) return finishContactsImport(c, redirectUri(c));
    const { code, state, error } = c.req.query();
    const expected = getCookie(c, GOOGLE_STATE);
    deleteCookie(c, GOOGLE_STATE, { path: "/" });
    const { nonce, fbc } = splitState(state ?? "");
    if (error || !code || !nonce || nonce !== expected) return c.redirect(`/${langOf(c)}`);

    const secret = process.env.GOOGLE_CLIENT_SECRET;
    if (!secret) return c.text("GOOGLE_CLIENT_SECRET is not configured", 500);

    const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({
            code,
            client_id: config.google.clientId,
            client_secret: secret,
            redirect_uri: redirectUri(c),
            grant_type: "authorization_code",
        }),
    });
    if (!res.ok) return c.redirect(`/${langOf(c)}`);
    const { id_token } = (await res.json()) as { id_token?: string };
    if (!id_token) return c.redirect(`/${langOf(c)}`);

    // The token came straight from Google's token endpoint over TLS, so no signature check is needed.
    const claims = JSON.parse(Buffer.from(id_token.split(".")[1]!, "base64url").toString()) as {
        iss?: string;
        aud?: string;
        exp?: number;
        email?: string;
        email_verified?: boolean;
    };
    if (
        !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss ?? "") ||
        claims.aud !== config.google.clientId ||
        (claims.exp ?? 0) * 1000 < Date.now() ||
        !claims.email ||
        claims.email_verified !== true
    ) {
        return c.redirect(`/${langOf(c)}`);
    }

    const lang = langOf(c);
    await signIn(c, claims.email, lang, fbc);
    const next = safeNext(getCookie(c, LOGIN_NEXT));
    deleteCookie(c, LOGIN_NEXT, { path: "/" });
    const popup = getCookie(c, LOGIN_POPUP) === "1";
    deleteCookie(c, LOGIN_POPUP, { path: "/" });
    return popup && !next ? c.html(<LoginDonePage lang={lang} />) : c.redirect(next ?? `/${lang}/dash`);
};

app.post("/logout", (c) => {
    clearSession(c);
    return c.redirect(`/${langOf(c)}`);
});

// Image uploads for MCP clients: raw bytes PUT to a short-lived signed URL (see createTemplateImageUpload and
// createMessageImageUpload). The token is the auth.
const MB = IMAGE_MAX_BYTES / 1_000_000;
async function upload<T>(c: Context, claims: T | null, store: (claims: T, bytes: Buffer) => Promise<object>) {
    if (!claims) return c.json({ error: "invalid_or_expired_token" }, 401);
    if (Number(c.req.header("content-length") ?? 0) > IMAGE_MAX_BYTES) return c.json({ error: "invalid_image", message: `The image must be at most ${MB} MB.` }, 413);
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (bytes.length === 0 || bytes.length > IMAGE_MAX_BYTES) return c.json({ error: "invalid_image", message: `The image must be between 1 byte and ${MB} MB.` }, bytes.length === 0 ? 400 : 413);
    try {
        return c.json(await store(claims, bytes));
    } catch (e) {
        if (e instanceof MediaError) return c.json({ error: "invalid_image", message: e.message }, 400);
        if (e instanceof NotFoundError) return c.json({ error: "not_found" }, 404);
        throw e;
    }
}
app.put("/upload/template-image/:token", (c) => upload(c, verifyUpload(c.req.param("token")), (t, bytes) => setTemplateImageBytes(t.user_id, t.template_id, bytes)));
app.put("/upload/message-image/:token", (c) => upload(c, verifyMessageUpload(c.req.param("token")), (t, bytes) => uploadMessageImage(t.user_id, bytes)));

// Dodo Payments webhook: public, authenticated by its Standard Webhooks signature (never by cookie).
app.post("/webhooks/dodo", async (c) => {
    const secret = process.env.DODO_WEBHOOK_SECRET;
    if (!secret) return c.json({ error: "webhook not configured" }, 503);
    const body = await c.req.text();
    const ok = verifyWebhookAny({ id: c.req.header("webhook-id"), timestamp: c.req.header("webhook-timestamp"), signature: c.req.header("webhook-signature") }, body, secret);
    if (!ok) return c.json({ error: "bad signature" }, 401);
    let event: unknown;
    try {
        event = JSON.parse(body);
    } catch {
        return c.json({ error: "invalid" }, 400);
    }
    return c.json({ result: await handleDodoEvent(event as Parameters<typeof handleDodoEvent>[0]) });
});

// A browser that opened a page that is not there gets one to continue from; anything else, the bare text.
app.notFound((c) => {
    if (!c.req.header("accept")?.includes("text/html")) return c.text("404 Not Found", 404);
    c.header("X-Robots-Tag", "noindex");
    return c.html(<NotFoundPage lang={splitLangPath(c.req.path).lang ?? langOf(c)} />, 404);
});

// Unexpected errors in the web app (the API router has its own handler): log, alert the owner, answer 500.
app.onError((err, c) => {
    console.error(err);
    reportError("web", err);
    return c.text("Internal Server Error", 500);
});

app.route("/", seo); // robots.txt and sitemap.xml
app.route("/healthz", health);
app.route("/github", githubStars); // the star count of the footer badge
app.route("/stop", removalPage); // a message's removal link
// A referral link (src/referrals.ts): remembers who sent the visitor (cookie `ref`, docs/cookies.md), then shows the home page.
app.get("/r/:token", (c) => {
    const token = c.req.param("token");
    if (verifyReferralToken(token) !== null) setCookie(c, REF_COOKIE, token, { httpOnly: true, sameSite: "Lax", secure, path: "/", maxAge: REFERRAL_COOKIE_DAYS * 86400 });
    c.header("X-Robots-Tag", "noindex");
    return c.redirect(`/${langOf(c)}`);
});
app.route("/unsubscribe", unsubscribePage); // the opt-out link of promotional emails
app.route("/activate", activatePage); // the button of a waitlist invitation
app.route("/dash", dash);
app.route("/admin", admin);
app.route("/api", apiRoutes);
app.route("/mcp", mcp);
app.route("/oauth", oauth);
app.route("/.well-known", wellKnown);
// Last, so the unprefixed routes above win. A plain `:lang` (the middleware 404s unknown ones): Hono's router mixes up a regex-constrained param with static sibling routes.
app.route("/:lang", localized);

export default app;
