// Reusable pieces of the popup login (see public/login.js): the button, the script tag for logged-out pages,
// the logged-out page shell, and the page /login renders when the popup login has finished.
import { asset } from "./assets"
import type { Child } from "hono/jsx";
import { Layout } from "./layout";
import { Snippet } from "./snippet";
import { langs } from "./i18n/langs";
import type { Lang } from "./i18n";

export const GoogleIcon = () => (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.2 5.4-4.7 7.1l7.6 5.9c4.4-4.1 6.9-10.1 6.9-17.5z"/>
        <path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z"/>
        <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/>
    </svg>
);

/** "Login with Google". With `/login.js` on the page it opens the login in a new tab; without it (or if popups are blocked) it is a normal link. */
export const LoginButton = ({ href = "/login", popup = false, lang = "en" }: { href?: string; popup?: boolean; lang?: Lang }) => (
    <a class="button google" href={href} rel="nofollow" data-login={popup ? "" : undefined}>
        <GoogleIcon />
        {langs[lang].login.withGoogle}
    </a>
);

/** Put on every logged-out gated page: wires LoginButtons and reloads the page when another tab logs in. */
export const LoginScript = () => <script src={asset("/login.js")} defer></script>;

/** The logged-out version of a page that has nothing public to show. */
export const LoggedOutPage = ({ title, path, lang, children }: { title: string; path: string; lang: Lang; children?: Child }) => (
    <Layout title={title} path={path} lang={lang}>
        <main class="doc">
            <article>
                <h1>{title}</h1>
                {children}
                <p>
                    <LoginButton popup lang={lang} />
                </p>
            </article>
        </main>
        <LoginScript />
    </Layout>
);

/** Facebook's, Messenger's and Instagram's in-app browsers: Google's sign-in refuses them (disallowed_useragent). */
export const isInAppBrowser = (agent: string): boolean => /FBAN|FBAV|FB_IAB|Instagram/.test(agent)

/** What /login renders in such a browser instead of sending the visitor to Google: how to continue in a real one. */
export const InAppBrowserPage = ({ url, lang }: { url: string; lang: Lang }) => (
    <Layout title={langs[lang].pageTitle(langs[lang].login.inAppTitle)} path="/login" lang={lang}>
        <main class="doc">
            <article>
                <h1>{langs[lang].login.inAppTitle}</h1>
                <p>{langs[lang].login.inAppBody}</p>
                <Snippet text={url} lang={lang} />
            </article>
        </main>
        <script src={asset("/copy.js")} defer></script>
    </Layout>
)

/** What /login renders after a popup login: announces it to the other tabs and closes this one. */
export const LoginDonePage = ({ lang }: { lang: Lang }) => (
    <Layout title={langs[lang].pageTitle(langs[lang].login.loggedInPageTitle)} path="/login" lang={lang}>
        <main class="doc" data-login-done>
            <article>
                <h1>{langs[lang].login.loggedInTitle}</h1>
                <p class="muted">{langs[lang].login.closeTab}</p>
                <p>
                    <a class="button" href={`/${lang}/dash`}>{langs[lang].login.continue}</a>
                </p>
            </article>
        </main>
        <LoginScript />
    </Layout>
);
