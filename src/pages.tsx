import { REPO_URL } from "./github-stars";
import { Animation, type AnimationName } from "./animations";
import { Snippet } from "./snippet"
import { asset } from "./assets";
import { Hono, type Handler } from "hono";
import { raw } from "hono/html";
import { Layout } from "./layout";
import { PricingData, SiteData } from "./site-data";
import { PACKS } from "./billing";
import { ADDON, BASE } from "./limits";
import type { Child } from "hono/jsx";
import { Slideshow } from "./slideshow";
import { MOBILE_WALKTHROUGHS, WALKTHROUGHS, type WalkthroughId } from "./walkthroughs";
import { LINK_VIDEO_URL } from "./link-video";
import { LANGS, langs } from "./i18n/langs";
import type { GuideSectionId, Lang, TabId } from "./i18n";
import { Bot, CirclePlay, Rocket, type IconNode, Star } from "lucide";
import { Icon } from "./icons";
import { TAB_ICONS, TAB_IDS } from "./tabs";
import { CONNECT_APPS, claudeCodeCommand } from "./connect";

export type LangEnv = { Variables: { lang: Lang } };

const PRIVACY_UPDATED = "December 22, 2026";
const TERMS_UPDATED = "November 26, 2026"; // changed materially? bump TERMS_VERSION (src/terms.tsx) too

const Doc = ({ title, searchTitle, description, path, lang, updated, englishOnly, children }: { title: string; /** The `<title>`, when it says more than the heading. */ searchTitle?: string; description: string; path: string; lang: Lang; updated?: string; englishOnly?: boolean; children: Child }) => (
    <Layout title={langs[lang].pageTitle(searchTitle ?? title)} description={description} path={path} lang={lang}>
        <main class="doc">
            <article>
                <h1>{title}</h1>
                {updated && <p class="muted small">{langs.en.pages.lastUpdated(updated)}</p>}
                {englishOnly && lang !== "en" && <p class="muted small">{langs[lang].layout.englishOnly}</p>}
                {englishOnly ? <div lang="en" dir="ltr">{children}</div> : children}
            </article>
        </main>
    </Layout>
);

export const pages = new Hono<LangEnv>();

/** Static page: rendered once per language at startup, served from memory and cacheable. */
export const staticHtml = (render: (lang: Lang) => Child): Handler<LangEnv> => {
    const html = Object.fromEntries(LANGS.map((l) => [l, String(render(l))])) as Record<Lang, string>;
    return (c) => {
        c.header("Cache-Control", "public, max-age=3600");
        return c.html(html[c.get("lang")]);
    };
};

/** A trusted HTML string from the translations, with `{prefix}` replaced by the language prefix. */
const Html = ({ html, lang }: { html: string; lang: Lang }) => <>{raw(html.replaceAll("{prefix}", `/${lang}`))}</>;

const AiLogos = ({ lang }: { lang: Lang }) => (
    <div class="pic ai">
        <img src={asset("/icon/openai.svg")} alt="ChatGPT" width="48" height="48" />
        <img src={asset("/icon/claude.svg")} alt="Claude" width="48" height="48" />
        <img src={asset("/icon/gemini.svg")} alt="Gemini" width="48" height="48" />
    </div>
);

const PhoneArt = ({ lang }: { lang: Lang }) => (
    <svg class="pic art" viewBox="0 0 240 96" role="img" aria-label={langs[lang].home.ownNumberAlt}>
        <rect width="240" height="96" fill="#f1fdee" />
        <rect x="14" y="26" width="64" height="20" rx="10" fill="#fff" />
        <rect x="162" y="54" width="64" height="20" rx="10" fill="#bfe7b8" />
        <g transform="translate(120 48) scale(2) translate(-120 -24)">
        <rect x="105" y="5" width="30" height="40" rx="7" fill="#fff" stroke="#0d0d0d" stroke-width="2.5" />
        <rect x="111" y="13" width="18" height="6" rx="3" fill="#efeae2" />
        <rect x="115" y="23" width="14" height="6" rx="3" fill="#bfe7b8" />
        <circle cx="139" cy="12" r="9" fill="#25d366" />
        <path d="M135 12l3 3 6-7" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
        </g>
    </svg>
);

const GiftArt = ({ lang }: { lang: Lang }) => (
    <svg class="pic art" viewBox="0 0 240 96" role="img" aria-label={langs[lang].home.giftAlt}>
        <rect width="240" height="96" fill="#fdf1f4" />
        <circle cx="40" cy="30" r="6" fill="#f6c5d2" /><circle cx="205" cy="26" r="4" fill="#f6c5d2" /><circle cx="196" cy="86" r="7" fill="#f6c5d2" /><circle cx="34" cy="84" r="4" fill="#f6c5d2" />
        <g transform="translate(120 52) scale(2.1)">
            <rect x="-17" y="-2" width="34" height="19" rx="3" fill="#c9305c" />
            <rect x="-20" y="-11" width="40" height="10" rx="3" fill="#a8244a" />
            <rect x="-3.5" y="-11" width="7" height="28" fill="#fff" opacity=".85" />
            <path d="M0-11C-4-22-16-19-11-13M0-11C4-22 16-19 11-13" fill="none" stroke="#a8244a" stroke-width="3" stroke-linecap="round" />
        </g>
    </svg>
);

/** Our logo's bubble with the open source keyhole. */
const OpenSourceArt = ({ lang }: { lang: Lang }) => (
    <svg class="pic art" viewBox="0 0 240 96" role="img" aria-label={langs[lang].home.openSourceAlt}>
        <rect width="240" height="96" fill="#f1fdee" />
        <g transform="translate(76 4) scale(.88)">
            <circle cx="52" cy="48" r="42" fill="#25d366" />
            <path fill="#25d366" d="m12.5 62.4 25.1 25.1L8 92z" />
            <path fill="#fff" d="M42.5 60.5 32 88.5a42 42 0 0 0 40 0L61.5 60.5a16 16 0 1 0-19 0Z" />
        </g>
    </svg>
);

/** The post the home page sends people comparing schedulers to (blog/<slug>/). */
const COMPARISON_POST = "best-ways-to-schedule-whatsapp-messages";

pages.get("/", staticHtml((lang) => {
    const t = langs[lang].home;
    return (
        <Layout title={t.title} description={langs[lang].layout.description} path="/" lang={lang}>
            <main class="chat" id="chat">
                <span class="day">{t.today}</span>

                <section class="row in">
                    <div class="msg hero">
                        <div class="pic banner">
                            <img class="logo" src={asset("/logo.svg")} alt="berta.co" width="160" height="160" />
                            <h1>{t.hero}</h1>
                        </div>
                        <p>{t.heroSub}</p>
                        <span class="meta">9:00</span>
                    </div>
                </section>

                <section class="row out">
                    <div class="msg w-ai">
                        <AiLogos lang={lang} />
                        <p>{t.worksWith}<b>ChatGPT</b>, <b>Claude</b>{t.and}<b>Gemini</b></p>
                        <span class="meta ticks">9:00</span>
                    </div>
                </section>

                <section class="row in">
                    <div class="msg w-phone">
                        <PhoneArt lang={lang} />
                        <p class="big">{t.ownNumber}</p>
                        <span class="meta">9:01</span>
                    </div>
                </section>

                <section class="row out">
                    <div class="msg w-go">
                        <GiftArt lang={lang} />
                        <p>{t.freeStart}</p>
                        <a class="button cta" href={`/${lang}/dash`}>
                            {t.start}
                        </a>
                        <span class="meta ticks">9:01</span>
                    </div>
                </section>

                <section class="row in">
                    <div class="msg w-info">
                        <OpenSourceArt lang={lang} />
                        <h2>{t.openSourceTitle}</h2>
                        <p>{t.openSource}</p>
                        <a class="button" href={REPO_URL} target="_blank" rel="noopener">
                            <Icon icon={Star} size={18} />
                            {t.starOnGithub}
                        </a>
                        <span class="meta">9:02</span>
                    </div>
                </section>

                {/* Below the first screen: more about what it does, with the ways further in. */}
                <section class="row out">
                    <div class="msg w-info">
                        <h2>{t.repeatTitle}</h2>
                        <p>{t.repeat}</p>
                        <span class="meta ticks">9:02</span>
                    </div>
                </section>

                <section class="row in">
                    <div class="msg w-info">
                        <h2>{t.reachTitle}</h2>
                        <p>{t.reach}</p>
                        <p><a href={`/${lang}/guide`}>{t.guideLink}</a></p>
                        <span class="meta">9:02</span>
                    </div>
                </section>

                <section class="row out">
                    <div class="msg w-info">
                        <h2>{t.howTitle}</h2>
                        <ol>{t.how.map((step) => <li>{step}</li>)}</ol>
                        <span class="meta ticks">9:03</span>
                    </div>
                </section>

                <section class="row in">
                    <div class="msg w-info">
                        <h2>{t.faqTitle}</h2>
                        {t.faq.map(([question, answer]) => (
                            <>
                                <h3>{question}</h3>
                                <p>{answer}</p>
                            </>
                        ))}
                        <span class="meta">9:03</span>
                    </div>
                </section>

                <section class="row out">
                    <div class="msg w-info">
                        <h2>{t.priceTitle}</h2>
                        <p>{t.price}</p>
                        <p><a href={`/${lang}/pricing`}>{t.pricingLink}</a></p>
                        <p><a href={`/${lang}/blog/${COMPARISON_POST}`}>{t.compareLink}</a></p>
                        <span class="meta ticks">9:03</span>
                    </div>
                </section>
            </main>
            <SiteData />
        </Layout>
    );
}));

pages.get("/about", staticHtml((lang) => (
    <Doc title={langs[lang].pages.about.title} searchTitle={langs[lang].pages.about.searchTitle} description={langs[lang].pages.about.description} path="/about" lang={lang}>
        <Html html={langs[lang].pages.about.html} lang={lang} />
    </Doc>
)));

const MCP_URL = "https://berta.co/mcp";

/** The things a guide reader copies, referenced from the guide text as {box:<id>} (the same in every language). */
const SNIPPETS: Record<string, string> = {
    url: MCP_URL,
    "claude-code": claudeCodeCommand(MCP_URL),
    "mcp-command": "/mcp",
    "app-name": "berta",
    mention: "@berta",
};

/** A button per assistant that opens its "add connector" screen with this server filled in. */
const ConnectRow = ({ lang }: { lang: Lang }) => (
    <div class="connect-row">
        {CONNECT_APPS.map((a) => (
            <a class="button connect" href={a.url(MCP_URL)} target="_blank" rel="noopener">
                <img src={asset(`/icon/${a.id}.svg`)} alt="" width="20" height="20" />
                {langs[lang].common.connectApp(a.name)}
            </a>
        ))}
    </div>
);

/**
 * A walkthrough in the page's language; the guide text refers to it as {walkthrough:<id>} ({slideshow}: ChatGPT's). With a
 * recording made on a phone, both are in the page and the stylesheet shows the one for the device (the phone's query of
 * `public/style.css`): the page is cached, so the server cannot choose, and the one hidden loads nothing.
 */
const Guided = ({ id, lang }: { id: WalkthroughId; lang: Lang }) => {
    const { data, base } = WALKTHROUGHS[lang][id];
    const phone = id === "chatgpt" ? undefined : MOBILE_WALKTHROUGHS[lang][id];
    if (!phone) return <Slideshow data={data} base={base} lang={lang} />;
    return (
        <>
            <div class="for-computer"><Slideshow data={data} base={base} lang={lang} /></div>
            <div class="for-phone"><Slideshow data={phone.data} base={phone.base} lang={lang} /></div>
        </>
    );
};

/** A guide text with its placeholders ({box:<id>}, {connect}, {slideshow}, {walkthrough:<id>}, {video}, {animation:<name>}) replaced by the components. */
const GuideBody = ({ html, lang }: { html: string; lang: Lang }) => (
    <>
        {html.split(/(\{box:[a-z-]+\}|\{slideshow\}|\{walkthrough:[a-z-]+\}|\{video\}|\{connect\}|\{animation:[a-z-]+\})/).map((part) =>
            part.startsWith("{box:") ? (
                <Snippet text={SNIPPETS[part.slice(5, -1)]!} lang={lang} />
            ) : part === "{connect}" ? (
                <ConnectRow lang={lang} />
            ) : part === "{video}" ? (
                <p>
                    <a class="video-link" href={LINK_VIDEO_URL} target="_blank" rel="noopener"><Icon icon={CirclePlay} size={18} />{langs[lang].common.linkVideo}</a>
                </p>
            ) : part.startsWith("{animation:") ? (
                <Animation name={part.slice(11, -1) as AnimationName} lang={lang} />
            ) : part === "{slideshow}" ? (
                <Guided id="chatgpt" lang={lang} />
            ) : part.startsWith("{walkthrough:") ? (
                <Guided id={part.slice(13, -1) as WalkthroughId} lang={lang} />
            ) : (
                <Html html={part} lang={lang} />
            ),
        )}
    </>
);

/** Intro first, then the dashboard tabs in their menu order, then the AI assistant setup. */
const GUIDE_SECTIONS: [GuideSectionId, IconNode][] = [["start", Rocket], ...TAB_IDS.filter((id): id is Exclude<TabId, "connections"> => id !== "connections").map((id): [GuideSectionId, IconNode] => [id, TAB_ICONS[id]]), ["mcp", Bot]];

pages.get("/guide", staticHtml((lang) => {
    const t = langs[lang].pages.guide;
    return (
        <Layout title={langs[lang].pageTitle(t.searchTitle)} description={t.description} path="/guide" lang={lang} styles={["/animation.css"]}>
            <main class="doc guide">
                <nav class="guide-toc" aria-label={t.toc}>
                    <ul>
                        {GUIDE_SECTIONS.map(([id, icon]) => (
                            <li>
                                <a href={`#${id}`}>
                                    <Icon icon={icon} size={18} />
                                    {t.sections[id].title}
                                </a>
                            </li>
                        ))}
                    </ul>
                </nav>
                <article>
                    <h1>{t.title}</h1>
                    <p>{t.intro}</p>
                    {GUIDE_SECTIONS.map(([id, icon]) => (
                        <>
                            <h2 id={id}>
                                <Icon icon={icon} />
                                {t.sections[id].title}
                            </h2>
                            <GuideBody html={t.sections[id].html} lang={lang} />
                        </>
                    ))}
                </article>
            </main>
            <script src={asset("/slideshow.js")} defer></script>
            <script src={asset("/copy.js")} defer></script>
            <script src={asset("/guide-hash.js")} defer></script>
            <script src={asset("/animation.js")} defer></script>
        </Layout>
    );
}));

pages.get("/mcp-setup", (c) => c.redirect(`/${c.get("lang")}/guide#mcp`, 301)); // the old MCP page

pages.get("/pricing", staticHtml((lang) => {
    const t = langs[lang].pages.pricing;
    return (
        <Doc title={t.title} searchTitle={t.searchTitle} description={t.description} path="/pricing" lang={lang}>
            <p><Html html={t.intro} lang={lang} /></p>
            <h2>{t.packs}</h2>
            <table>
                <thead>
                    <tr>
                        <th>{t.credits}</th>
                        <th>{t.price}</th>
                        <th>{t.birthdays}</th>
                    </tr>
                </thead>
                <tbody>
                    {PACKS.map((p) => (
                        <tr>
                            <td>{p.credits}</td>
                            <td>${p.priceUsd}</td>
                            <td>{t.years(Math.floor(p.credits / 50))}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <h2>{t.limits}</h2>
            <p><Html html={t.limitsText(BASE, ADDON.priceUsd.toFixed(2))} lang={lang} /></p>
            <ul>
                <li>{t.addon("contacts", ADDON.contacts)}</li>
                <li>{t.addon("groups", ADDON.groups)}</li>
                <li>{t.addon("templates", ADDON.templates)}</li>
                <li>{t.addon("schedules", ADDON.schedules)}</li>
                <li>{t.addon("devices", ADDON.devices)}</li>
                <li>{t.addon("daily_messages", ADDON.daily_messages)}</li>
            </ul>
            <p class="muted small">{t.footnote}</p>
            <p>
                <a class="button google" href={`/${lang}/dash`}>{t.start}</a>
            </p>
            <p><a href={`/${lang}/guide`}>{langs[lang].home.guideLink}</a></p>
            <p><a href={`/${lang}/blog/${COMPARISON_POST}`}>{langs[lang].home.compareLink}</a></p>
            <PricingData />
        </Doc>
    );
}));

pages.get("/privacy", staticHtml((lang) => (
        <Doc title={langs[lang].pages.privacy.title} description={langs[lang].pages.privacy.description} path="/privacy" lang={lang} updated={PRIVACY_UPDATED} englishOnly>
            <p>This policy explains what berta.co collects and how it is used. We keep it short because we collect little.</p>
            <h2>What we store</h2>
            <ul>
                <li>
                    Your Google account email, used to log you in, to contact you about your account (for example low credits) and to send you tips on
                    setting it up (every such email has an unsubscribe link), your language, and your time zone.
                </li>
                <li>Your contacts (names, phone numbers and optional gender), message templates and images, and schedules.</li>
                <li>
                    If you import WhatsApp groups, we ask WhatsApp which groups your number is in. We store only the groups you add: their id,
                    name and picture. We do not store their members or messages.
                </li>
                <li>
                    If you click "Import from Google" on the Contacts tab, we ask Google for read-only access to your contacts (names, phone numbers and
                    gender). We keep an encrypted Google refresh token, so that the import page can read your contacts each time you open it. We show you
                    the list and save only the contacts you choose. The token stays until you withdraw the access in your Google account or delete your
                    berta.co account. We never change your Google contacts.
                </li>
                <li>Your devices: the name you give them, their phone number, and the WhatsApp session data needed to send messages from the number you paired.</li>
                <li>A history of your messages: when each was due, whether it was sent, failed or missed, any error, and the recipient and text as sent.</li>
                <li>
                    Opt-outs: when a recipient confirms the removal link in a message, we store their phone number, the number that sent the message, the
                    sender's account and the time. We use this to block further messages to them, and the sender can see who opted out and when.
                </li>
                <li>Where you first came from (for example a search engine, an ad, one of our emails or another site), and which of our emails to you had a link clicked.</li>
                <li>
                    Visit statistics for every visitor, without cookies: once a day, a scrambled code made from your IP address and browser type with a random
                    key that is deleted after two days, where the visit came from and whether you clicked sign in. It is kept for 90 days and does not
                    name you.
                </li>
                <li>Payment records (a payment id and what was bought) and your credit history. Card details go to our payment processor and never reach us.</li>
                <li>Feedback you post, which is public and shown without your name, and your votes.</li>
                <li>Answers to surveys you choose to answer. Unlike feedback they are not public, but they are linked to your account, so we can see who gave them and follow up.</li>
                <li>Referrals: if you signed up through a friend's link, who referred you and whether you paired a device (the friend gets credits for it); if you refer friends, the accounts that signed up through your link. You see them with part of their email address hidden, and they never see yours.</li>
                <li>Which version of the terms of service you accepted, and when.</li>
                <li>A record of the emails we sent you, whether each was opened or a link in it clicked (kept by Resend), whether you unsubscribed from tips, and when you first paired a device, added each contact, made each template, created each schedule and finished each step of the first-use setup.</li>
                <li>For reports to Meta (below), for accounts they apply to: the click identifier of the ad that brought you, your browser type at signup, and which reports were sent.</li>
                <li>If you turn on live updates, a browser notification token. If you connect an app or AI assistant, its access tokens (stored hashed).</li>
                <li>Technical logs of requests and errors.</li>
            </ul>
            <h2>How we use it</h2>
            <p>Only to run the service: to send the messages you schedule, bill you, and keep the service working. We do not sell your data, show ads in the service, or share what you put in your account for marketing. We do measure our own ads on Facebook and Instagram and tell Meta how far new accounts get in setting up, as described under "Who else handles it".</p>
            <p>
                Berta's use and transfer of information received from Google APIs adheres to the{" "}
                <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited
                Use requirements. Google contacts are used only to import them into your account, and are not used for advertising or shared with others.
                Contacts imported from Google are never shown to AI assistants you connect, and we do not use Google data to train AI or
                machine learning models.
            </p>
            <h2>How we protect it</h2>
            <p>These protect your data, including sensitive data such as what we receive from Google:</p>
            <ul>
                <li>Encryption in transit: the site is served only over HTTPS, and our calls to Google's APIs use HTTPS.</li>
                <li>Encryption at rest: our database and its backups are encrypted by our hosting provider.</li>
                <li>
                    The Google refresh token is also encrypted by us (AES-256-GCM) with a key that is not kept in the database, so a copy of the
                    database alone gives no access to your Google contacts.
                </li>
                <li>
                    Least data: Google access is read-only. We read your Google contacts only to show you the import list, do not store that list,
                    and save only the contacts you choose.
                </li>
                <li>Access control: each account can reach only its own data, and access to our servers and database is limited to the people who run the service.</li>
            </ul>
            <h2>Who else handles it</h2>
            <ul>
                <li>WhatsApp, which receives your messages and images and delivers them to the recipients you choose.</li>
                <li>Google, for login and, if you ask for it, the contacts import.</li>
                <li>DigitalOcean, which hosts the service and its database.</li>
                <li>
                    Cloudflare, which carries the traffic to our site and stores template images. An image is reachable by anyone who has its
                    address, which is derived from the image's content and not listed anywhere public.
                </li>
                <li>Firebase (Google), which delivers live updates to your browser if you turn them on.</li>
                <li>Dodo Payments, as our merchant of record, for payments.</li>
                <li>Resend, for our emails to you. Our emails contain a tiny image and their links go through our tracking address (links.berta.co), so Resend can tell us whether an email was opened and a link clicked. We use it to see which emails help, for example how many people answered a survey. Image blockers and some mail apps hide or fake opens.</li>
                <li>
                    PostHog (in the EU), for visit statistics of our public pages and signups: the page address, the referring site, campaign
                    tags, the page language, the type of device, whether you are signed in, whether a new account is waitlisted, how far a new account gets in the first-use setup (which step, which of the offered options were picked there, and the language), and your IP
                    address and browser type, which it uses to count visitors without cookies and does not store.
                </li>
                <li>
                    Meta (Facebook and Instagram), to measure and improve our own ads. If you reached us through a link there that carries
                    its click identifier (our ads do): that identifier (from the page address), the pages you visited, and your IP address
                    and browser type. The identifier passes through Google's sign-in so that it reaches us back. When a new account is
                    created, and when it has first paired a device, added a contact, made a template, created a schedule, answered or skipped each setup question, took each step of scheduling a first greeting (occasion, template, recipient and time, whether it went to a group, and whether the Google import or the group list was opened; never which occasion, template or recipient), sent or skipped the setup test message and finished the setup: which of
                    these happened and when, your browser type (and, for the signup, your IP address), a hash of our number for your
                    account, and the click identifier, or, if there is none, a hash of your email address, which Meta can match to a
                    Meta account that uses the same address. Never your name, your contacts, your messages or anything else in your
                    account, and without cookies or Meta code in your browser. We send nothing for visitors from the European Economic
                    Area, the United Kingdom or Switzerland, or from a browser with Global Privacy Control turned on; opening the
                    dashboard from there or with it turns the account's reports off for good, and so does asking us by email to stop
                    these reports.
                </li>
                <li>
                    PostHog (in the EU), for a recording of how you use the dashboard: the layout of the pages, clicks, scrolling, the page
                    address, the type of browser and device, and your IP address. Text, anything you type, pictures and the pairing code are
                    hidden in your browser before anything is sent, so your contacts and messages are not in it. The recording is not linked to
                    your account, uses no cookies or browser storage, and is deleted by PostHog after at most 30 days. We do not record visitors
                    from the European Economic Area, the United Kingdom or Switzerland, or a browser with Global Privacy Control turned on.
                </li>
                <li>Discord, where we receive alerts about new accounts, new feedback (its text) and errors (technical details).</li>
                <li>If you connect an AI assistant over MCP, that assistant can read and change your data on your behalf, under its own privacy policy.</li>
            </ul>
            <h2>How long we keep it</h2>
            <ul>
                <li>Account data (email, language, time zone, email preference, accepted terms, payment records, credit history and the record of emails): as long as your account exists.</li>
                <li>
                    Contacts, groups, templates, images, schedules and devices: until you delete them or your account. Deleting a contact, group,
                    template or device also deletes its schedules. An unused image is removed from storage within hours; cached copies can last longer.
                </li>
                <li>The recipient and text of past messages: until you delete the schedule, contact, template or device they belong to, or your account.</li>
                <li>The result of each message (time, status and any error), from which your credits are counted: as long as your account exists.</li>
                <li>
                    Opt-outs: with no time limit, also after the contact or the sender's account is deleted (the record then no longer names the account), so
                    that the recipient's choice stays respected.
                </li>
                <li>WhatsApp session data: until you delete the device or pair it again. Unlinking it on your phone stops it working but does not delete it.</li>
                <li>Feedback and votes: until you delete them or your account.</li>
                <li>Survey answers: until you delete your account.</li>
                <li>Referrals: until either account is deleted.</li>
                <li>Connected apps: access tokens expire after an hour and refresh tokens after 30 days without use. Their records stay until you disconnect the app or delete your account.</li>
                <li>Browser notification tokens: until you turn live updates off, the token stops working, or you delete your account.</li>
                <li>What reports to Meta use (the ad's click identifier, your browser type at signup and which reports were sent): until the reports are turned off or you delete your account.</li>
                <li>The login cookie: up to 400 days, or until you log out.</li>
                <li>Database backups: 7 days, so deleted data can remain in them for that long.</li>
                <li>Logs, alerts in Discord, and the records held by the providers above: according to each provider's retention.</li>
            </ul>
            <h2>Your choices</h2>
            <p>
                You can delete contacts, templates, schedules and devices, and disconnect apps, at any time in the dashboard. To delete your whole
                account and the data linked to it, email <a href="mailto:gilad@berta.co">gilad@berta.co</a>; we do it within 30 days (opt-outs are kept, as described above). Tips
                by email stop with the unsubscribe link in any of them.
            </p>
            <h2>Cookies</h2>
            <p>We use a signed session cookie to keep you logged in, a signed cookie that remembers that you accepted the terms, a cookie that remembers your language, a cookie that remembers for 30 days which friend's referral link you followed (only if you followed one), and short-lived cookies during sign-in. Cloudflare sets a short-lived security cookie to tell people from bots. If you turn on live
                updates, your browser also stores the notification token, and the payment window of Dodo Payments may set its own cookies when
                you buy. No analytics or advertising cookies, which is why we show no cookie banner.</p>
            <h2>Contact</h2>
            <p>
                <a href="mailto:gilad@berta.co">gilad@berta.co</a>
            </p>
        </Doc>
    )),
);

pages.get("/terms", staticHtml((lang) => (
        <Doc title={langs[lang].pages.terms.title} description={langs[lang].pages.terms.description} path="/terms" lang={lang} updated={TERMS_UPDATED} englishOnly>
            <p>By using berta.co you agree to these terms.</p>
            <h2>The service</h2>
            <p>
                berta.co sends WhatsApp messages that you schedule, from a number you pair. It is not an official WhatsApp product and does not use
                an official WhatsApp API, and it is not affiliated with or endorsed by WhatsApp or Meta. The service is provided as is, without warranty, and delivery is not guaranteed: messages can be delayed or fail, for example
                when WhatsApp or your phone is unavailable.
            </p>
            <h2>Your responsibilities</h2>
            <ul>
                <li>You are responsible for the messages you schedule and for having the right to message your contacts.</li>
                <li>Follow WhatsApp's terms and applicable law. No spam, bulk unsolicited messaging, harassment or illegal content.</li>
                <li>WhatsApp may restrict numbers that it considers abusive. That risk is yours.</li>
                <li>Keep your account secure.</li>
            </ul>
            <h2>Credits and payments</h2>
            <p>
                Sending a message costs one credit; failed messages are free. Credits do not expire. Limit add-ons are one-time payments, not
                subscriptions. Payments are processed by Dodo Payments. Refunds are handled case by case and remove the credits or limits they
                granted. Until your first purchase, "berta.co" is added at the end of every message you send; any purchase removes it,
                and it returns if all your payments are refunded.
            </p>
            <h2>Suspension</h2>
            <p>We may suspend or remove accounts that abuse the service or break these terms.</p>
            <h2>Liability</h2>
            <p>To the extent the law allows, berta.co is not liable for indirect or consequential losses, or for losses from missed or failed messages.</p>
            <h2>Changes</h2>
            <p>We may update these terms; continued use means you accept the changes.</p>
            <h2>Contact</h2>
            <p>
                <a href="mailto:gilad@berta.co">gilad@berta.co</a>
            </p>
        </Doc>
    )),
);

pages.get("/privacy.txt", (c) => c.redirect(`/${c.get("lang")}/privacy`, 301));
pages.get("/terms.txt", (c) => c.redirect(`/${c.get("lang")}/terms`, 301));
