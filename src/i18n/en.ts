import type { Translation } from "./index"
import { names, parseRule, splitStart } from "./rrule-text"
import { ADDON, BASE, CONTACT_NAME_MAX, DEVICE_NAME_MAX, FEEDBACK_MAX, FREE_CREDITS, GROUPS_FETCH_CREDITS, IMAGE_MAX_BYTES, IMAGE_MAX_SIDE, MESSAGE_MAX, PAIR_CODES_PER_NUMBER_PER_HOUR, PAIR_TIMEOUT_MS, REFERRAL_CREDITS, RUN_LATE_MS, TEMPLATE_NAME_MAX } from "../limits"

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

const lateHours = RUN_LATE_MS / 3600_000
/** How long after its time a message may still be sent. */
const late = `${lateHours} ${plural(lateHours, "hour", "hours")}`
const creditCount = (n: number) => `${n} credit${n === 1 ? "" : "s"}`
const eta = (days: number) => (days < 1 ? "less than a day" : `about ${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"}`)

export const en: Translation = {
    lang: "en",
    dir: "ltr",
    locale: "en",
    name: "English",
    pageTitle: (page) => `${page} — berta.co`,

    emails: {
        tagline: "Schedule WhatsApp messages",
        welcome: {
            footer: "You get this email because you signed up to berta.co.",
            active: {
                subject: "Welcome to berta.co",
                title: "Welcome to berta.co",
                body: "Your account is ready. Pair your WhatsApp number, add a contact and schedule your first message.",
                setup: "Set up from your phone or a computer: on a phone you type a code into WhatsApp, on a computer you scan a QR code.",
                cta: "Open the dashboard",
            },
            waitlisted: {
                subject: "berta.co: you're on the waitlist",
                title: "You're on the waitlist",
                body: "Thanks for signing up. We're letting people in gradually, and when a spot is free we'll email you a button that activates your account.",
                setup: "When it is, you can set it up from your phone or a computer.",
                cta: "See your status",
            },
        },
        runway: {
            subject: (days) => `berta.co: your credits will run out in ${eta(days)}`,
            title: (days) => `Your credits will run out in ${eta(days)}`,
            preview: (credits, days) => `Your ${creditCount(credits)} will last ${eta(days)} at your current pace.`,
            text: (credits, days) => `At the pace of the last 30 days, your ${creditCount(credits)} will run out in ${eta(days)}. Each sent message uses one credit.\n\nBuy more credits in the dashboard`,
            body: (credits, days, b) => ["You have ", b(creditCount(credits)), " left. At the pace of the last 30 days that lasts ", b(eta(days)), "."],
            warning: "When you run out, all your schedules are paused. Top up now so your birthdays and reminders keep going out on time. Credits never expire.",
            cta: "Buy more credits",
            footer: "We estimate this from the messages sent in the last 30 days and email you about 30, 7 and 2 days before you run out.",
        },
        outOfCredits: {
            subject: "berta.co: you're out of credits, your schedules are paused",
            title: "You're out of credits",
            preview: "You're out of credits: your schedules are paused.",
            text: "Your berta.co account is out of credits, so all your schedules were paused and no messages will be sent.\n\nAdd credits, then resume your schedules in the dashboard",
            body: (b) => ["Your account is out of credits, so ", b("all your schedules were paused"), " and nothing will be sent."],
            resume: "Add credits, then resume your schedules in the dashboard. They do not resume by themselves, and messages missed while paused are not sent later.",
            cta: "Buy more credits",
            footer: "We email you once when this happens, until you add credits.",
        },
        loggedOut: {
            subject: (device) => `berta.co: your device "${device}" needs to be paired again`,
            title: "Pair your device again",
            preview: (device) => `WhatsApp logged out "${device}". Pair it again from your phone or a computer.`,
            text: (device) => `WhatsApp logged out your device "${device}", so berta.co can no longer send messages from it. Messages scheduled on this device are not sent until you pair it again, and missed ones are not sent later.`,
            body: (device, b) => ["WhatsApp logged out your device ", b(device), ", so berta.co can no longer send messages from it."],
            repair: "Messages scheduled on this device are not sent until you pair it again, and missed ones are not sent later. Pairing takes a few seconds: open the dashboard on your phone or a computer.",
            link: "Pair it again in the dashboard",
            cta: "Pair device",
            footer: "You get this email when WhatsApp logs one of your devices out.",
        },
        invite: {
            subject: "berta.co: a spot is free",
            title: "A spot is free",
            preview: "Activate your account while there is room.",
            text: "A spot is free on berta.co. Spots go to whoever confirms first. Activate your account",
            body: (b) => ["A spot is free: you can ", b("activate your account"), " now."],
            next: "Spots go to whoever confirms first. If they are gone, you stay on the waitlist and we'll email you again.",
            cta: "Activate my account",
            footer: "You get this email because you signed up to berta.co and are on the waitlist.",
        },
        reminders: {
            footer: "You get setup tips because you signed up to berta.co.",
            unsubscribe: "Unsubscribe from these emails",
            phone: {
                subject: "Now you can set up berta.co from your phone",
                title: "Set up from your phone",
                body: "Until now, connecting WhatsApp to berta.co needed a computer. Now you can do it all on your phone: get a code, type it into WhatsApp, and schedule your first message.",
                cta: "Set up on my phone",
            },
            pair: {
                subject: "Pair your device to start sending on berta.co",
                title: "Pair your device",
                body: "Your account is ready, but no WhatsApp number is paired yet. Open the dashboard on your phone or a computer. It takes a minute.",
                cta: "Pair your device",
            },
            contacts: {
                subject: "Add your contacts to berta.co",
                title: "Add contacts",
                body: "Your device is paired. Now add the people you want to message: type them in or import them from Google Contacts.",
                cta: "Add contacts",
            },
            schedule: {
                subject: "Schedule your first message on berta.co",
                title: "Create a schedule",
                body: "Your contacts are in. Pick one, a template and a time, and berta.co sends the message for you, once or every year.",
                cta: "Create a schedule",
            },
            app: {
                subject: "Let your AI assistant schedule messages for you",
                title: "Connect an app",
                body: "Connect Claude, ChatGPT or another AI assistant to berta.co and ask it to add contacts and schedule messages. Start under Connections on the Setup tab.",
                cta: "Connect an app",
            },
            questionnaire: {
                subject: "Answer a few quick questions about berta.co",
                title: "A few quick questions",
                body: "Before you start, tell us what you plan to use berta.co for. Answering takes under a minute.",
                cta: "Answer the questions",
            },
            test: {
                subject: "Send yourself a test message on berta.co",
                title: "Send a test message",
                body: "Your device is paired. With one tap berta.co sends a test message to your own WhatsApp, so you can see how it works before you schedule anything.",
                cta: "Send a test message",
            },
            referral: {
                subject: `Get ${REFERRAL_CREDITS} free credits for every friend you bring to berta.co`,
                title: "Refer a friend",
                body: `Glad berta.co is sending your messages. Know someone who forgets birthdays too? Share your personal link from the Refer a friend tab: for each friend who signs up and pairs a WhatsApp number, you get ${REFERRAL_CREDITS} free credits. There is no limit on how many friends you can invite.`,
                cta: "Get my link",
            },
        },
        surveyInvite: {
            subject: (n) => (n > 0 ? `${n} free credits for a minute of your time` : "A minute of your time?"),
            title: "We'd like to hear from you",
            body: (title, n) => `${title}\n\nIt takes under a minute.${n > 0 ? ` As a thank-you, we add ${n} free credits to your account when you answer.` : ""}`,
            cta: "Answer the survey",
            footer: "You get this because you signed up to berta.co.",
        },
    },

    unsubscribe: {
        title: "Email preferences",
        ask: "Stop receiving tips and product emails from berta.co? Emails about your account, such as low credits or a logged-out device, are still sent.",
        confirm: "Unsubscribe",
        done: "Done. You will not get tips and product emails from berta.co any more.",
        invalid: "This link is not valid. Please open it again from the email you received.",
    },

    animations: {
        series: "Become the favorite child",
        part: (n) => `Part ${["I", "II", "III"][n - 1]}`,
        outro: "Schedule once. Always remember.",
        continued: "To be continued",
        titles: { connect: "Connect Claude Code to berta", schedule: "Schedule Mom's birthday message from Claude Code", "pair-code": "Link WhatsApp to Claude Code with a pairing code", "pair-qr": "Link WhatsApp to Claude Code with a QR code" },
        captions: {
            install: "Introduce Claude to berta",
            mcp: "Type /mcp and authenticate",
            signIn: "Sign in. One button. You've got this.",
            allow: "Click Allow",
            connected: "Connected 🎉",
            askQr: "Ask for a QR code",
            openQr: "Open the link: a fresh QR code",
            askCode: "Ask for a pairing code",
            gotCode: "8 characters, for your phone only 🤫",
            menu: "In WhatsApp: menu, Linked devices, Link a device",
            scan: "Point. Scan. Done.",
            withNumber: "Choose “Link with phone number instead”",
            typeCode: "Type the code",
            linked: "Claude Code, meet WhatsApp 🤝",
            schedule: "Now become the favorite child",
            delivered: "July 6, 9:00. You're asleep.",
        },
        prompts: {
            qr: "Connect my WhatsApp to berta with a QR code",
            code: (phone) => `Connect my WhatsApp ${phone} to berta with a pairing code`,
            schedule: (message) => `Mom's birthday is on 6.7. Every year at 9:00 send her: “${message}”`,
        },
        replies: {
            connected: "berta is connected.",
            qr: "Open this link and scan the QR code with your phone:",
            code: "Enter this code in WhatsApp:",
            linked: "Your WhatsApp is connected.",
            scheduled: "Done. Every year on July 6 at 9:00, to Mom.",
        },
        codeWarning: "Never send it to anyone.",
        phoneNumber: "+1 555 010 4477",
        mom: "Mom",
        message: "As always Mom, I never forget you... 🎂💐❤️",
        momReply: "Aww, you remembered!! 🥹❤️",
        date: "July 6",
        phone: {
            menu: "Menu",
            linkedDevices: "Linked devices",
            linkDevice: "Link a device",
            scanQr: "Scan QR code",
            withNumber: "Link with phone number instead",
            enterCode: "Enter code",
            linked: "Device linked",
            today: "Today",
        },
        scanWithPhone: "Scan with WhatsApp",
    },
    slideshow: {
        replay: "Replay",
        previous: "Previous step",
        next: "Next step",
        step: (n) => `Step ${n}`,
        position: (n, of) => `${n} of ${of}`,
    },
    common: {
        linkVideo: "Video: how to link a device",
        add: "Add",
        adding: "Adding…",
        added: "Added",
        save: "Save",
        saving: "Saving…",
        saved: "Saved",
        cancel: "Cancel",
        delete: "Delete",
        deleted: "Deleted",
        edit: "Edit",
        close: "Close",
        loading: "Loading…",
        copy: "Copy",
        copied: "Copied ✓",
        copyFailed: "Copy failed",
        connectApp: (name) => `Connect ${name}`,
        pause: "Pause",
        resume: "Resume",
        paused: "Paused",
        resumed: "Resumed",
        enable: "Enable",
        somethingWrong: "Something went wrong. Try again.",
        sessionExpired: "Your session expired. Please log in again.",
        dash: "Dashboard",
    },

    layout: {
        description: "Schedule WhatsApp messages: birthdays and other recurring messages, sent automatically.",
        product: "Product",
        company: "Company",
        social: "Social",
        githubStars: "Stars",
        legal: "Legal",
        dashboard: "Dashboard",
        pricing: "Pricing",
        guide: "Guide",
        blog: "Blog",
        about: "About",
        feedback: "Feedback",
        privacy: "Privacy",
        terms: "Terms",
        language: "Language",
        englishOnly: "This page is available in English only.",
    },

    notFound: {
        title: "Page not found",
        body: "There is nothing at this address. It may have been mistyped, or the page has moved.",
        home: "Home page",
    },

    home: {
        title: "Schedule recurring WhatsApp messages — berta.co",
        today: "Today",
        hero: "The best way to schedule WhatsApp messages",
        heroSub: "Birthdays 🎂, events 🎉, reminders ⏰ and more…",
        worksWith: "Works with ",
        and: " and ",
        ownNumber: "Sent from your own number 📱",
        freeStart: `Start free today, ${FREE_CREDITS} messages on us.`,
        start: "Start for free",
        ownNumberAlt: "Your own phone number",
        giftAlt: "A gift",
        openSourceAlt: "The berta.co logo shaped as the open source keyhole",
        openSourceTitle: "We're open source 🎉",
        openSource: "Every line of berta.co is public. Read how your messages are handled, suggest a fix, or run your own copy.",
        starOnGithub: "Star on GitHub",
        repeatTitle: "Repeating messages 🔁",
        repeat: "Wish a happy birthday every year, send a reminder every week, or schedule a message once. Each goes out on time, in your time zone.",
        reachTitle: "Contacts and groups 👥",
        reach: "Write a template once and every contact gets it with their name. WhatsApp groups work too.",
        guideLink: "Read the guide",
        priceTitle: "No subscription 💳",
        price: "One credit sends one message, and credits never expire.",
        pricingLink: "See pricing",
        compareLink: "Compare ways to schedule WhatsApp messages",
        howTitle: "How it works 🛠️",
        how: [
            "Link your WhatsApp by scanning a QR code, like WhatsApp Web.",
            "Add your contacts, or import them from Google.",
            "Write a message, pick a time and how often it repeats.",
        ],
        faqTitle: "Common questions ❓",
        faq: [
            ["Which messages can repeat?", "Send once, or every few days, weeks, months or years: a birthday wish every year, a reminder every week."],
            ["Does my phone need to be on?", "No, berta.co sends from its servers. Just connect your phone to the internet now and then, so WhatsApp keeps the link."],
            ["What if a message can't go out on time?", `We keep trying for ${late}. After that it is marked as missed, not sent later, and costs nothing.`],
            ["Is this an official WhatsApp product?", "No. berta.co is not affiliated with WhatsApp. It links to your number as another device, so send only to people who expect to hear from you."],
        ],
    },

    removal: {
        line: (url) => `To stop receiving these messages: ${url}`,
        title: "Stop these messages",
        ask: "Do you want to stop receiving messages sent through berta.co by this sender? This cannot be undone.",
        confirm: "Yes, stop the messages",
        done: "Done. This sender can no longer send you messages through berta.co.",
        invalid: "This link is not valid. Please open it again from the message you received.",
    },

    login: {
        withGoogle: "Login with Google",
        loggedInTitle: "You're logged in",
        closeTab: "You can close this tab.",
        continue: "Continue to berta.co",
        dashboardPrompt: "Log in to manage your devices, contacts and scheduled WhatsApp messages.",
        loggedInPageTitle: "Logged in",
        inAppTitle: "Open berta.co in your browser",
        inAppBody: "Google does not allow signing in from inside the Facebook or Instagram app. Choose “Open in browser” from this app’s menu, or copy the address below into Safari or Chrome.",
    },

    terms: {
        title: "Before you start",
        agree: "By using this dashboard you agree to the",
        link: "Terms of Service",
        unofficial: "berta.co is not an official WhatsApp product and does not use an official WhatsApp API. It is not affiliated with or endorsed by WhatsApp or Meta.",
        accept: "Accept",
        reject: "Reject",
    },

    waitlist: {
        title: "You're on the waitlist",
        body: "Thanks for signing up. We're letting people in gradually. When a spot is free, we'll email you a button that activates your account; spots go to whoever confirms first.",
        logout: "Log out",
    },

    activate: {
        title: "Activate your account",
        ask: "Press the button to take a free spot. Spots go to whoever confirms first.",
        confirm: "Activate my account",
        done: "Your account is active. Open the dashboard and pair your WhatsApp number.",
        full: "All spots are taken. You stay on the waitlist, and we'll email you again when one is free.",
        invalid: "This link is not valid. Please open it again from the email you received.",
        dash: "Open the dashboard",
    },

    feedback: {
        title: "Feedback",
        description: "What people want from berta.co. Read the public, anonymous feedback and vote for what matters to you.",
        intro: "What people want from berta.co. Vote for what matters to you. Feedback is public and anonymous.",
        loginPlaceholder: "Log in to send feedback",
        send: "Send feedback",
        loginToVote: "Log in to vote",
        bodyPlaceholder: "Your feedback (plain text, can't be edited later, you can delete it)",
        type: "Type",
        types: { bug: "Bug", feature: "Feature", question: "Question", other: "Other" },
        filter: "Filter by type",
        all: "All",
        noneOfType: "No feedback of this type yet.",
        left: (n, max) => `${n} of ${max} left`,
        none: "No feedback yet.",
        yours: "yours",
        limit: (max) => `You already have ${max} feedbacks. Delete one to send another.`,
        invalid: `Please write something (up to ${FEEDBACK_MAX} characters).`,
    },

    survey: {
        login: "Sign in to answer",
        privacy: "Your answers are linked to your account, so we can follow up if you want us to. We read them to improve Berta.",
        required: "required",
        optional: "optional",
        otherPlaceholder: "Tell us more",
        send: "Send",
        reward: (n) => `As a thank-you, you get ${n} free credits when you send your answers.`,
        invalid: "Please answer the required questions (and keep answers short), then send again.",
        closed: "This survey is closed. Thank you for your interest!",
        full: "This survey has all the answers it needs. Thank you for your interest!",
        answered: "You already answered this survey. Thank you!",
        thanks: "Thank you for your answers!",
        thanksCredits: (n) => `Thank you for your answers! ${n} free credits were added to your account.`,
        dashboard: "Go to the dashboard",
    },

    pages: {
        lastUpdated: (date) => `Last updated ${date}`,
        blog: { title: "Blog", searchTitle: "WhatsApp scheduling guides", description: "Guides on scheduling WhatsApp messages and using berta.co with AI assistants.", feed: "RSS feed", more: "More posts" },
        about: {
            searchTitle: "About our WhatsApp message scheduler",
            title: "About",
            description: "What berta.co is and how it works: pair your own WhatsApp number, add contacts and templates, and schedule one-time or repeating messages.",
            html: `<p>berta.co schedules WhatsApp messages, so birthdays, events and reminders go out on time without you having to remember them.</p>
<h2>How it works</h2>
<ol>
<li>Log in with Google.</li>
<li>Pair your own WhatsApp number by scanning a QR code, the same way you link WhatsApp Web.</li>
<li>Add contacts and message templates, then schedule them: once, or repeating (every year on a birthday, every week, and so on).</li>
</ol>
<p>Messages are sent from your own number, in your own time zone, as if you had typed them yourself.</p>
<p>The <a href="{prefix}/guide">guide</a> walks through each step with screenshots. There is no subscription: see <a href="{prefix}/pricing">pricing</a>, or <a href="{prefix}/blog">read the blog</a> for how to schedule WhatsApp messages.</p>
<h2>Use it from your AI assistant</h2>
<p>berta.co has an MCP server, so ChatGPT, Claude and Gemini can manage your contacts, templates and schedules for you. Connect it with Google login, no keys to copy. <a href="{prefix}/guide#mcp">Setup guide</a>.</p>
<h2>Contact</h2>
<p>Questions or feedback: <a href="mailto:gilad@berta.co">gilad@berta.co</a></p>`,
        },
        guide: {
            searchTitle: "Guide: schedule and repeat WhatsApp messages",
            title: "Guide",
            description: "How to use berta.co: pair WhatsApp, add contacts and templates, schedule recurring messages, and connect ChatGPT, Claude or Gemini.",
            copyLabel: "MCP server URL",
            intro: "Everything you need to know to use berta.co, from pairing your WhatsApp number to letting an AI assistant manage it for you.",
            toc: "Contents",
            sections: {
                start: {
                    title: "Getting started",
                    html: `<ol>
<li>Log in with Google. Every account starts with ${FREE_CREDITS} free credits.</li>
<li>In the <b>Setup</b> tab add a device and pair your WhatsApp number.</li>
<li>Add a few <b>Contacts</b> and a message <b>Template</b>.</li>
<li>Create a <b>Schedule</b> that connects a contact, a template and a time.</li>
</ol>
<p>Messages are sent from your own number, in your own timezone, as if you had typed them yourself.</p>
<p><a href="{prefix}/blog/best-ways-to-schedule-whatsapp-messages">Compare ways to schedule WhatsApp messages</a></p>`,
                },
                setup: {
                    title: "Setup",
                    html: `<p>The first tab. Pair a WhatsApp device here to unlock the rest of the dashboard.</p>
<h3>Timezone</h3>
<p>Choose your timezone (schedules use it). If you change it, a message that is already planned keeps its time, and each schedule follows the new timezone from the message after it.</p>
<h3>Devices</h3>
<p>A device is a WhatsApp number that sends your messages. Add one, then scan the QR code from WhatsApp on your phone (Settings → Linked devices → Link a device), exactly like WhatsApp Web. You can pair several numbers (2 are included, and each add-on in the Usage tab allows one more) and choose one for each schedule. If WhatsApp logs the device out, berta.co emails you and you pair it again. Its schedules are not paused, but their messages are not sent until you do, and missed ones are not sent later. <b>Send test message</b> sends a short message from the device to its own number, to check that it works. It is free.</p>
{video}
{walkthrough:pair-device}
<h3>AI assistants</h3>
<p>Connect an <a href="#mcp">AI assistant</a> and disconnect the apps you connected. The language switcher at the top of every page switches between English, Hebrew, Spanish and Portuguese.</p>`,
                },
                contacts: {
                    title: "Contacts",
                    html: `<p>A contact has a first name, a last name and a phone number with the country code. Add contacts one by one, or press <b>Import from Google</b> to bring in the ones that have a name and a phone number. berta.co asks Google for read-only access to your contacts and saves only the ones you choose. You can withdraw the access at any time in your Google account.</p>
{walkthrough:add-contact}`,
                },
                groups: {
                    title: "Groups",
                    html: `<p>To send to a WhatsApp group, add it first. In the <b>Groups</b> tab press <b>Import groups</b> (with several paired numbers, choose one): berta.co asks WhatsApp for the groups that number is in and lists them. Press <b>Add</b> next to each group you want, then <b>Done</b> to hide the list. Each import costs ${GROUPS_FETCH_CREDITS} credit. Only the groups you add are saved, with their name and picture. Importing again brings their names up to date, and <b>Update</b> also refreshes the picture. Groups where only admins can send, and you are not one, cannot be added. ${BASE.groups} groups are included, and each add-on in the Usage tab allows ${ADDON.groups} more. Removing a group deletes its scheduled messages; the WhatsApp group itself is not touched.</p>`,
                },
                templates: {
                    title: "Templates",
                    html: `<p>A template is the text of a message. It can contain placeholders that are filled in for each contact: <code>{{first_name}}</code> and <code>{{full_name}}</code>. For example, <code>Happy birthday {{first_name}}!</code>. A template can also have one image (JPEG, PNG, WebP or AVIF; the dashboard shrinks a large picture to ${IMAGE_MAX_SIDE} px per side before uploading it), which is sent with the text as its caption. A message can be up to ${MESSAGE_MAX} characters, counting each placeholder as the longest possible name (${CONTACT_NAME_MAX} characters for <code>{{first_name}}</code>, ${2 * CONTACT_NAME_MAX + 1} for <code>{{full_name}}</code>). New accounts get a Welcome template you can edit or delete.</p>
{walkthrough:add-template}`,
                },
                scheduling: {
                    title: "Scheduling",
                    html: `<p>In the <b>Scheduling</b> tab fill in the new schedule form: a title, a template, who receives it (use the <b>Contact</b> / <b>Group</b> switch) and, for a contact, a paired device (a group's messages go out from the device that is in it), then how often to send (once, or every few days, weeks, months or years, for example yearly for birthdays) and when: a day and time, such as the 15th, the last day of the month or the second Tuesday. Set a count to stop after that many messages, or leave it empty to keep going. The form shows when the first message will go out. Each schedule appears as a card with a preview of its message, when it repeats and when it goes out next, colored by how often it repeats. You can edit a schedule that has not finished, pause a repeating one and resume it later, and delete any schedule, which also cancels a one-time message. A timing the form cannot express (set by an AI assistant, for example every few hours) stays as it is when you edit. Changing the timing of a schedule with a count starts the count over. Finished schedules are marked Done. Times are in your timezone.</p>
<p>If your number cannot connect when a message is due, berta.co keeps trying for up to ${late} after its time. Later than that the message is not sent and is marked <b>Missed</b>. A message is marked <b>Failed</b> if WhatsApp refuses it or does not confirm it, or if it cannot be sent at all, for example because it is empty or the device was logged out. A message that was handed to WhatsApp is never sent again. Failed and missed messages are free and do not pause the schedule, which carries on with its next occurrence (running out of credits does pause your schedules).</p>
<p>In a message to a group, <code>{{first_name}}</code> and <code>{{full_name}}</code> are both filled with the group's name, and there is no removal link.</p>
<p>You can add a <b>removal link</b> at the bottom of a schedule's messages (it is off by default). A recipient who opens it and confirms is never sent to again, by you or from that WhatsApp number: their schedules are paused for good.</p>
{walkthrough:schedule}`,
                },
                queue: {
                    title: "Queue",
                    html: `<p>The <b>Queue</b> tab shows a preview of the messages that will go out next, in order, with the final text for each contact. Scroll down to see more.</p>`,
                },
                analytics: {
                    title: "Analytics",
                    html: `<p>The <b>Analytics</b> tab shows how many messages were sent and failed in the last 30 days (missed ones count as failed), the recipients who opted out through the removal link, and the latest messages with their status: sent, failed or missed.</p>`,
                },
                usage: {
                    title: "Usage, credits and limits",
                    html: `<p>Sending a message costs <b>one credit</b>. Credits never expire. The bar at the top of the dashboard shows the messages you have sent out of your credits, and how much of each limit you use (messages in the last 24 hours, contacts, groups, templates, schedules, devices). When the bar turns yellow or red you are close to a limit.</p>
<p>You can send up to <b>${BASE.daily_messages} messages in any 24 hours</b>, from all your devices together. A message over the limit is not sent, then or later: it is listed as failed, it costs no credit, and its schedule carries on with the next occurrence.</p>
<p>The <b>Usage</b> tab lets you buy credit packs and lifetime upgrades. The upgrades are one-time payments, not subscriptions: each adds more room for contacts, groups, templates, schedules, devices or messages per 24 hours. It also shows how long your credits should last, based on your last 30 days, and your purchases. We email you 30, 7 and 2 days before you run out. When the credits run out, all your schedules are paused; add credits, then resume them in the Scheduling tab (messages missed in the meantime are not sent). See <a href="{prefix}/pricing">pricing</a>.</p>
<p>Until your first purchase, every message you send ends with <b>berta.co</b> on its own line. Any purchase (credits or an upgrade) removes it for good. Free and gifted credits do not count, and neither does a refunded payment.</p>`,
                },
                referral: {
                    title: "Refer a friend",
                    html: `<p>Once you have sent a message, the <b>Refer a friend</b> tab gives you a personal link. For every friend who signs up through it and pairs a WhatsApp number you get <b>${REFERRAL_CREDITS} free credits</b>, and there is no limit on how many friends you can invite. The tab lists your friends and where each one is: signed up, or paired (the credits are added when they pair). Friends are shown with a partly hidden email address.</p>
<p>The link remembers your friend for 30 days in a small cookie, so they can look around first. Your AI assistant can read your link and your friends too.</p>`,
                },
                mcp: {
                    title: "AI assistant (MCP)",
                    html: `<p>berta.co runs an <b>MCP server</b>, so an AI assistant such as ChatGPT, Claude or Gemini can manage your contacts, templates and schedules, and send a message right now, on your behalf. You sign in with your Google account and approve each app; there are no keys to copy.</p>
{connect}
<h3>Server URL</h3>
{box:url}
<p>The URL is public. Access is only granted after you sign in and approve the app. Authentication is OAuth, which apps usually discover on their own.</p>
<h3>ChatGPT</h3>
{slideshow}
<ol>
<li>In ChatGPT open <b>Plugins</b>, click <b>Add</b> and choose <b>Add custom MCP server</b>.</li>
<li>Name it: {box:app-name}</li>
<li>Paste the server URL into <b>Connection</b>: {box:url}</li>
<li>Leave Authentication on <b>OAuth</b>, tick <b>I understand and want to continue</b> and click <b>Create as a plugin</b>.</li>
<li>Click <b>Continue to berta</b>, sign in with Google and approve the connection when berta.co asks.</li>
<li>In a new chat, type this and then write your message: {box:mention}</li>
</ol>
<p>Step by step: <a href="{prefix}/blog/send-schedule-whatsapp-messages-chatgpt">How to send and schedule WhatsApp messages from ChatGPT</a>.</p>
<h3>Claude</h3>
<ol>
<li>Open Settings → Connectors → Add custom connector.</li>
<li>Paste the server URL and confirm: {box:url}</li>
<li>Sign in with Google and approve the connection when berta.co asks.</li>
</ol>
<h3>Claude Code</h3>
<p>Everything happens in your terminal, except signing in and a few taps on your phone. You need Claude Code, a Google account and your phone with WhatsApp.</p>
<h4>1. Add berta and sign in</h4>
<p>Run this command in your terminal, not inside Claude Code:</p>
{box:claude-code}
<p>Then start <code>claude</code>, type this, choose <b>berta</b> and authenticate:</p>
{box:mcp-command}
<p>Your browser opens. Sign in with Google and click <b>Allow</b>, which also accepts the <a href="{prefix}/terms">terms</a>.</p>
{animation:connect}
<h4>2. Link your WhatsApp</h4>
<p>Do this once. Claude adds a device and starts pairing it in one of two ways, so say which you want. An attempt ends after ${PAIR_TIMEOUT_MS / 60_000} minutes: just ask again.</p>
<p><b>With a pairing code</b>, everything stays in the conversation. Give your own number with the country code: <i>“Connect my WhatsApp +1 555 010 4477 to berta with a pairing code”</i>. In WhatsApp open <b>Linked devices</b>, tap <b>Link a device</b>, choose <b>Link with phone number instead</b> and type the code. Enter it only on your own phone and never send it to anyone. A number can get ${PAIR_CODES_PER_NUMBER_PER_HOUR} codes an hour.</p>
{animation:pair-code}
<p><b>With a QR code</b>: <i>“Connect my WhatsApp to berta with a QR code”</i>. Open the link Claude gives you on a computer, signed in to berta.co. In WhatsApp open <b>Linked devices</b>, tap <b>Link a device</b> and scan the code.</p>
{animation:pair-qr}
<h4>3. Schedule a message</h4>
<p>Say who, when and what. For example: <i>“Mom's birthday is on July 6. Every year at 9:00 send her: As always Mom, I never forget you... 🎂”</i></p>
<ul>
<li>The person must be one of your contacts: if they are not yet, give Claude their number.</li>
<li>Times are in your timezone. Ask Claude which one is set, and to change it if needed.</li>
<li>berta.co sends the message, so your computer can be off. Connect your phone to the internet now and then, so WhatsApp keeps the device linked.</li>
<li>Each sent message costs one credit (see <a href="{prefix}/pricing">pricing</a>).</li>
</ul>
{animation:schedule}
<h3>Other apps</h3>
<p>Any MCP client that supports remote (streamable HTTP) servers with OAuth works: add the server URL and follow its sign-in prompt.</p>
{box:url}
<h3>What it can do</h3>
<ul>
<li>List, add, edit and delete contacts, templates and schedules.</li>
<li>List your WhatsApp devices and send a message immediately.</li>
<li>Show or change your timezone, and show your credits and usage.</li>
</ul>
<p>The assistant can add a WhatsApp device and start pairing it: it shows a code to enter on your phone, or a link to the QR code. Purchases are made in the web app. Sending still costs credits, as everywhere else. To disconnect an app, open Setup in the dashboard.</p>
<p>Menu names may differ slightly as these apps change. Questions: <a href="mailto:gilad@berta.co">gilad@berta.co</a></p>`,
                },
            },
        },
        pricing: {
            searchTitle: "WhatsApp scheduler pricing, no subscription",
            title: "Pricing",
            description: `One credit sends one WhatsApp message. Start with ${FREE_CREDITS} free credits. No subscription, and credits never expire.`,
            intro: "Sending a message costs <b>one credit</b>, so one birthday wish is one credit. Every account starts with <b>" + FREE_CREDITS + " free credits</b>. There are no subscriptions: credits never expire, and failed messages are free. Until your first purchase, sent messages end with <b>berta.co</b>; any purchase removes it for good.",
            packs: "Credit packs",
            credits: "Credits",
            price: "Price",
            birthdays: "Birthday wishes for 50 friends",
            years: (n) => `${n} ${plural(n, "year", "years")}`,
            limits: "Limits",
            limitsText: (b, price) => `Each account can have up to ${b.contacts} contacts, ${b.groups} WhatsApp groups, ${b.templates} templates, ${b.schedules} active schedules and ${b.devices} devices (WhatsApp numbers), and can send up to ${b.daily_messages} messages in any 24 hours (a message over that is not sent). Need more? Each add-on is a <b>one-time</b> $${price} payment (not a subscription) and can be bought as many times as you like:`,
            addon: (r, n) => (r === "daily_messages" ? `+${n} messages per 24 hours` : `+${n} ${n === 1 ? r.replace(/s$/, "") : r}`),
            footnote: "Prices are in USD. Payments are processed by Dodo Payments.",
            start: "Start free",
        },
        privacy: { title: "Privacy Policy", description: "What berta.co collects, how it is used, who else handles it, how long it is kept and how to delete it." },
        terms: { title: "Terms of Service", description: "The berta.co terms of service: the service, your responsibilities, credits and payments, suspension and liability." },
    },

    dash: {
        onboarding: {
            deviceName: "My phone",
            progress: (n, total) => `Step ${n} of ${total}`,
            dummyNotice: "Preview: nothing is saved and no message is sent.",
            dummyTitle: "Berta setup",
            dummyDoneTitle: "End of the preview",
            dummyDoneBody: "That was the whole onboarding. Nothing was saved and no message was sent.",
            dummyRestart: "Restart",
            pair: {
                title: "Connect your WhatsApp",
                lead: "berta.co sends your messages from your own WhatsApp number, the way WhatsApp Web does.",
                trust: ["Your WhatsApp chats are never saved", "Only what you set up gets sent", "Disconnect any time, here or in WhatsApp under Linked devices"],
                trustTitle: "Before you connect",
                recurring: "Recurring messages are easy: set it once",
                recurringExamples: ["🎂 Mom's birthday, every year", "⏰ A reminder, every week"],
                worksWith: "Works with your AI assistant",
                continue: "Continue",
                phoneLabel: "Your WhatsApp number, with the country code",
                phonePlaceholder: "+1 555 010 4477",
                getCode: "Get a link code",
                gettingCode: "Getting your code…",
                codeTitle: "Enter this code in WhatsApp",
                codeStep: "Tap **Link with phone number instead** and type the code",
                codeWarning: "Enter it only on your own phone. Never send it to anyone.",
                waiting: "Waiting for WhatsApp…",
                newCode: "Get a new code",
                expired: "This code is no longer valid. Get a new one.",
                qrTitle: "Scan this QR code from WhatsApp",
                useQr: "Scan a QR code instead",
                useCode: "Use a link code instead",
                skip: "Skip for now",
                required: "Berta can only send your messages through your own WhatsApp, so setup is finished only once it is connected. It takes a minute, and you can disconnect at any time.",
                retry: "Try again",
                errors: {
                    invalid: "Enter your number with the country code, e.g. +1 555 010 4477.",
                    rate: "Too many codes were asked for this number. Try again in an hour.",
                    busy: "Another pairing is in progress. Try again in a minute.",
                    full: "Too many people are pairing right now. Try again in a minute.",
                    limit: "Too many pairings in progress. Try again in a minute.",
                    already_paired: "This device is already paired.",
                    terms: "Accept the terms of service first, then try again.",
                    pairing_failed: "WhatsApp did not give a code. Check the number and try again.",
                    unavailable: "WhatsApp can't be reached right now. Try again in a minute.",
                    not_found: "Something went wrong. Reload the page.",
                    duplicate: "This WhatsApp number is already paired to another device of yours.",
                    timeout: "Pairing timed out. Try again.",
                    logged_out: "WhatsApp rejected the pairing. Try again.",
                    internal: "Something went wrong. Try again.",
                    no_start: "Could not start pairing. Try again in a minute.",
                },
            },
            skipReason: {
                title: "Why skip?",
                lead: "Berta can't work without a connected WhatsApp, so you will connect it next. Tell us what held you back, it helps us.",
                reasons: {
                    no_phone: "My phone is not with me",
                    not_sure: "I'm not sure it's safe, or what it does",
                    later: "I just want to look around first",
                    privacy: "I don't want to connect my WhatsApp",
                    other: "Something else",
                },
                otherPlaceholder: "Tell us more (optional)",
                continue: "Continue",
                failed: "Could not save your answer. Try again.",
            },
            questionnaire: {
                title: "A few quick questions",
                lead: "They help us make berta.co better for you.",
                chooseAll: "Choose all that apply.",
                back: "Back",
                position: (n, of) => `Question ${n} of ${of}`,
                continue: "Continue",
                invalid: "Answer all the questions.",
                failed: "Could not save your answers. Try again.",
                computerTip: "Tip: connecting WhatsApp is easier on a computer. Open berta.co there, sign in with the same Google account and scan a code with your phone. You can also continue here.",
            },
            greeting: {
                title: "Your first greeting",
                message: "Message",
                skip: "Skip to dashboard",
                occasionTitle: "What would you like to send?",
                suggested: "Suggested for you",
                templateTitle: "Choose a greeting",
                contactTitle: "Who is it for?",
                addContact: "Add a contact",
                google: "Import from Google",
                pickContact: "Choose a contact",
                firstName: "First name",
                lastName: "Last name (optional)",
                phone: "Phone, with country code",
                add: "Add",
                whenTitle: "When should it be sent?",
                birthday: "Their birthday",
                month: "Month",
                day: "Day",
                time: "Time",
                yearly: "It is sent every year from your own WhatsApp. You can change or cancel it any time.",
                schedule: "Schedule greeting",
                scheduled: "Scheduled!",
                continue: "Continue",
                next: "Next",
                back: "Back",
                toGroup: "A WhatsApp group",
                toPerson: "Contacts",
                pickGroup: "Choose your groups",
                pickSeveral: "Tick one or more.",
                loadingGroups: "Loading your groups…",
                groupLimit: (n) => `You can pick up to ${n} groups.`,
                noGroups: "You have no groups you can write to. Choose one person instead.",
                allImported: (n) => `All ${n} imported contacts will get it, each with their own name.`,
                scheduledCount: (n, group) => `${n} greetings, one for each ${group ? "group" : "person"}.`,
                fewCredits: (n) => `You have ${n} free messages left, fewer than this needs.`,
                goesOut: (date, time) => `It goes out on ${date} at ${time}, and every year after.`,
                occasions: { christmas: "Christmas", newyear: "New Year", birthday: "Birthday" },
                errors: { too_soon: "Your groups were just fetched. Wait a moment and try again.", whatsapp_unavailable: "WhatsApp can't be reached right now. Try again in a minute.", invalid: "Check the details and try again.", duplicate: "This number is already in your contacts: choose it above.", limit: "You've reached your limit of contacts or schedules.", unavailable: "Something went wrong. Try again." },
                templates: {
                    christmas_tree: { name: "Christmas tree", body: "Merry Christmas, {{first_name}}! 🎄 Wishing you a warm and happy holiday.", groupBody: "Merry Christmas, everyone! 🎄 Wishing you all a warm and happy holiday." },
                    christmas_snow: { name: "Christmas snow", body: "{{first_name}}, Merry Christmas! ⛄ May your day be full of joy and the people you love.", groupBody: "Merry Christmas! ⛄ May your day be full of joy and the people you love." },
                    newyear_fireworks: { name: "New Year fireworks", body: "Happy New Year, {{first_name}}! 🎆 May it be your best one yet.", groupBody: "Happy New Year, everyone! 🎆 May it be the best one yet." },
                    newyear_toast: { name: "New Year toast", body: "Cheers to a new year, {{first_name}}! 🥂 Wishing you health, happiness and good surprises.", groupBody: "Cheers to a new year! 🥂 Wishing you all health, happiness and good surprises." },
                    birthday_cake: { name: "Birthday cake", body: "Happy birthday, {{first_name}}! 🎂 Have a wonderful day and an even better year.", groupBody: "Whose birthday is it today? 🎂 Hint: someone in this group." },
                    birthday_balloons: { name: "Birthday balloons", body: "{{first_name}}, happy birthday! 🎈 Thinking of you and wishing you all the best.", groupBody: "Guess who has a birthday today! 🎈" },
                },
            },
            test: {
                title: "Send a test message",
                lead: (phone) => (phone ? `We'll send a short message from your WhatsApp to yourself (+${phone}). Nobody else sees it.` : "We'll send a short message from your WhatsApp to yourself. Nobody else sees it."),
                send: "Send test message",
                sending: "Sending…",
                sent: "Sent! Check WhatsApp",
                continue: "Go to the dashboard",
                retry: "Try again",
                skip: "Skip for now",
                skipHint: "You can send a test message later, from the list of your devices.",
                errors: {
                    too_soon: "Please wait half a minute before sending another one.",
                    device_not_paired: "Your WhatsApp is not paired any more. Pair it again.",
                    send_failed: "Could not send. Make sure your phone is online, then try again.",
                    unavailable: "Could not send. Try again in a minute.",
                    not_failed: "Send a test message first.",
                },
            },
        },
        tabs: { connections: "Connections", setup: "Setup", contacts: "Contacts", groups: "Groups", templates: "Templates", scheduling: "Scheduling", queue: "Queue", analytics: "Analytics", usage: "Usage", referral: "Refer a friend" },
        signOut: "Sign out",
        lowCredits: "Low on credits",
        status: {
            aria: "Usage",
            messages: "Messages",
            daily_messages: "last 24 hours",
            contacts: "contacts",
            groups: "groups",
            templates: "templates",
            schedules: "schedules",
            devices: "devices",
            messagesTitle: (s, a) => `${s} of ${a} messages sent`,
            usedTitle: (u, m) => `${u} of ${m} used`,
        },
        confirm: { title: "Are you sure?" },
        footerNotice: { text: "Messages you send end with \"berta.co\". Any purchase, credits or an upgrade, removes it for good.", buy: "See options" },
        live: {
            prompt: "Want this page to update by itself? Live updates need your browser's permission to receive notifications. Click Enable and your browser will ask.",
            blocked: "Notifications are blocked for this site, so live updates are off and you need to reload to see changes. Allow notifications for berta.co in your browser's site settings, then reload.",
            enable: "Enable live updates",
            toggleTitle: "Keep this dashboard up to date without reloading",
            on: "Live updates: on",
            off: "Turn on live updates",
            notSupported: "Live updates: not supported",
            blockedInBrowser: "Live updates: blocked in browser",
            notSetUp: "Live updates: not set up yet",
            failed: "Live updates: failed, retry",
        },
        contacts: {
            empty: "No contacts yet.",
            male: "Male",
            female: "Female",
            gender: "Gender",
            firstName: "First name",
            lastName: "Last name",
            phone: "Phone",
            phonePlaceholder: "Phone, e.g. +14155550123",
            newTitle: "New contact",
            duplicate: "A contact with this phone number already exists.",
            limit: "You reached the contacts limit.",
            invalid: "Check the first name and phone number (international format, e.g. +14155550123).",
            deleteConfirm: (name) => `Delete "${name}"? This will also delete their birthday and scheduled messages. This cannot be undone.`,
            importGoogle: "Import from Google",
            importGoogleTitle: "Add the contacts that have a phone number from your Google Contacts (read-only, only the contacts you choose are saved)",
            googleImported: (created, skipped) => `Imported ${created} ${created === 1 ? "contact" : "contacts"} from Google.${skipped ? ` Skipped ${skipped} (no phone number, invalid number or already added).` : ""}`,
            googleTooMany: (found, room) => `Nothing was imported: your Google contacts include ${found} new ${found === 1 ? "contact" : "contacts"} with a phone number, but only ${room} more ${room === 1 ? "fits" : "fit"} in your contacts limit. Delete some contacts or buy more contact slots, then try again.`,
            googleDenied: "Access to your Google contacts was not granted.",
            googleFailed: "The Google import failed. Please try again later.",
            pickTitle: "Choose contacts to import",
            pickIntro: "Give berta.co read-only access to your Google contacts, then choose which to import.",
            pickConnect: "Continue with Google",
            pickNothingNew: "No new contacts with a phone number were found in your Google Contacts.",
            pickLead: n => `${n} new ${n === 1 ? "contact" : "contacts"} with a phone number found in your Google Contacts. Choose the ones to add.`,
            pickFilter: "Filter by name or phone",
            pickCount: "{n} selected, room for {room} more",
            pickOver: "Too many: only {room} more fit in your contacts limit. Unselect {over}.",
            pickImport: "Import selected",
            pickNoMatch: "No contact matches.",
            pickDone: "Done. You can close this tab.",
        },
        groups: {
            empty: "No groups imported yet.",
            import: "Import groups",
            importNote: (n) => `Fetches the groups of your WhatsApp number so you can choose which to add. Each fetch costs ${n} credit${n === 1 ? "" : "s"}.`,
            device: "Device",
            fetching: "Fetching your groups from WhatsApp...",
            foundTitle: (d) => `Groups of ${d}`,
            done: "Done",
            noneFound: "This number is not in any group.",
            adminsOnly: "Only admins can send",
            added: "Added",
            update: "Update",
            limit: "You reached the groups limit.",
            noCredits: "You're out of credits.",
            tooSoon: "The groups of this device were fetched a moment ago. Wait half a minute and try again.",
            unavailable: "WhatsApp could not be reached from this device. No credit was used. Try again later.",
            notPaired: "This device is not paired. Pair it in the Setup tab and try again.",
            expired: "This list is out of date. Press Done and import again.",
            deleteConfirm: (name) => `Remove "${name}"? The scheduled messages to this group will be deleted. The WhatsApp group itself is not touched. This cannot be undone.`,
        },
        templates: {
            language: "Message language",
            empty: "No templates yet.",
            limit: "You reached the templates limit.",
            invalid: `Enter a label (max ${TEMPLATE_NAME_MAX}) and a message of up to ${MESSAGE_MAX} characters, counting each name placeholder as the longest possible name.`,
            label: "Label",
            message: "Message",
            labelPlaceholder: "Label, e.g. Birthday wishes",
            bodyPlaceholder: "Message text. Placeholders: {{first_name}}, {{full_name}}.",
            newTitle: "New template",
            addImage: "Add Image",
            replaceImage: "Replace Image",
            removeImage: "Remove Image",
            uploading: "Uploading…",
            imageSaved: "Image saved",
            imageRemoved: "Image removed",
            imageErrors: {
                too_big: `The picture file is too big. Use one of up to ${IMAGE_MAX_BYTES / 1_000_000} MB.`,
                format: "Only JPEG, PNG, WebP and AVIF pictures can be used.",
                dimensions: `The picture is too large: up to ${IMAGE_MAX_SIDE} × ${IMAGE_MAX_SIDE} pixels. Make it smaller and try again.`,
                invalid: "This file could not be read as a picture. Try another one.",
                upload: "Could not upload the picture. Check your connection and try again.",
            },
            counterNote: (nameMax) => `Characters used. {{first_name}} counts as ${nameMax} (the longest possible name), {{full_name}} as twice that plus a space.`,
            deleteConfirm: (name) => `Delete "${name}"? This will also delete the scheduled messages that use it. This cannot be undone.`,
            placeholders: "Placeholders",
            fullName: "Full name, e.g. Dana Levi",
            firstName: "First name, e.g. Dana",
            unknownPlaceholder: "Only {{first_name}} and {{full_name}} can be used as placeholders.",
            placeholdersNote: "Replaced with the contact's name when the message is sent. In a group message, both are the group's name.",
            sendTest: "Test",
            testTitle: (name) => `Test: "${name}"`,
            testDevice: "From device",
            testFirstName: "First name",
            testLastName: "Last name",
            testSubmit: "Send to myself",
            testEmpty: "The message is empty. Add a last name or edit the template.",
        },
        scheduling: {
            newTitle: "New schedule",
            needMore: "To schedule a message you need a paired device, a template, and a contact or a group first.",
            sendTo: "Send to",
            group: "Group",
            needContact: "Add a contact in the Contacts tab first.",
            needGroup: "Import a group in the Groups tab first.",
            notPaired: "This device is not paired. Pair it in the Setup tab and try again.",
            titlePlaceholder: "Title, e.g. Dana's birthday",
            title: "Title",
            template: "Template",
            contact: "Contact",
            device: "Device",
            date: "Date",
            time: "Time",
            repeat: "Repeat",
            every: "Every",
            unit: (r, n) => (r === "once" ? "Once" : `${{ daily: "day", weekly: "week", monthly: "month", yearly: "year" }[r]}${n === 1 ? "" : "s"}`),
            when: "When",
            count: "Count",
            month: "Month",
            weekday: "Weekday",
            dayOfMonth: "Day of month",
            which: "Which day",
            patterns: { day: "Day", first: "First", second: "Second", third: "Third", fourth: "Fourth", last: "Last" },
            ordinalAfterWeekday: false,
            lastDay: "Last day",
            skipsMonths: (d) => `Months without day ${d} are skipped.`,
            leapOnly: "Sends only in leap years.",
            firstMessage: "First message",
            previewErrors: { incomplete: "Choose a date and a time.", numbers: "Interval and count must be whole numbers, 1 or more.", past: "This time has already passed. Pick a later one." },
            legend: "Card color shows how often it repeats",
            repeats: { once: "Does not repeat", hourly: "Every hour", daily: "Every day", weekly: "Every week", monthly: "Every month", yearly: "Every year" },
            empty: "No schedules yet.",
            limit: "You reached the schedules limit.",
            invalid: "Check the fields. The start must have an occurrence in the future.",
            notFound: "The device, contact or template no longer exists.",
            done: "Done",
            removalLink: "Add a removal link at the bottom of the message",
            removalLinkNote: "The recipient can use it to stop your messages for good: after they confirm, you cannot send to that number again.",
            optedOut: "The recipient asked to stop receiving your messages, so this schedule cannot be resumed.",
            recipientOptedOut: "This recipient asked to stop receiving your messages.",
            timingLocked: "This timing can't be changed here and stays as it is. You can change everything else.",
            countRestarts: "Saving the new timing starts the count over.",
            describe: (rrule, dtstart, fallback) => {
                const r = parseRule(rrule)
                const { date, time } = splitStart(dtstart)
                if (r.count === 1) return `Once on ${date} at ${time}`
                if (!r.simple) return fallback
                const n = names("en")
                const every = (unit: string, units: string) => (r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${units}`)
                const of = r.freq === "YEARLY" ? ` of ${r.bymonth.map(n.month).join("")}` : ""
                const nth = r.nth && `${({ 1: "first", 2: "second", 3: "third", 4: "fourth", [-1]: "last" } as Record<number, string>)[r.nth.ordinal]} ${n.weekday(r.nth.day)}`
                const end = `${r.until ? `, until ${r.until}` : ""}${r.count ? `, ${r.count} times` : ""}`
                if (r.freq === "HOURLY") return `${every("hour", "hours")}, starting ${date} at ${time}${end}`
                let what: string
                if (nth || r.lastDay) what = `${r.freq === "YEARLY" ? every("year", "years") : every("month", "months")} on the ${nth ?? "last day"}${of}`
                else if (r.freq === "DAILY") what = every("day", "days")
                else if (r.freq === "WEEKLY") what = `${every("week", "weeks")}${r.byday.length ? ` on ${r.byday.map(n.weekday).join(", ")}` : ""}`
                else if (r.freq === "MONTHLY") what = `${every("month", "months")}${r.bymonthday.length ? ` on day ${r.bymonthday.join(", ")}` : ""}`
                else what = `${every("year", "years")}${r.bymonth.length ? ` on ${r.bymonth.map(n.month).join(", ")}${r.bymonthday.length ? ` ${r.bymonthday.join(", ")}` : ""}` : ""}`
                return `${what} at ${time}, starting ${date}${end}`
            },
        },
        queue: { nothing: "Nothing is planned.", loadingMore: "Loading more…", today: "Today", week: "This week", month: "This month", later: "Later" },
        analytics: {
            lastDays: (n) => `Last ${n} days`,
            sent: "Messages sent",
            failed: "Messages failed",
            countNote: "Each message counts once, and a missed one counts as failed. Messages of deleted schedules, contacts, templates and devices are not counted.",
            optOuts: "Opt-outs",
            optOutsTotal: "Recipients who opted out",
            noOptOuts: "Nobody opted out. Recipients can do so only from messages that carry the removal link (an option in the new schedule form).",
            phone: "Phone",
            recent: "Recent messages",
            nothingSent: "Nothing was sent yet.",
            time: "Time",
            title: "Title",
            contact: "Contact",
            status: "Status",
            statuses: { sent: "Sent", failed: "Failed", missed: "Missed" },
        },
        referral: {
            intro: (n) => `Invite friends to berta.co. For every friend who signs up through your link and pairs a WhatsApp number, you get ${n} free credits. There is no limit on how many friends you can invite.`,
            locked: "Referring friends opens once you have sent a message. Send one, then come back for your link.",
            link: "Your referral link",
            friends: "Your friends",
            none: "No friends yet. Share your link to get started.",
            summary: (signedUp, paired, credits) => `${signedUp} signed up · ${paired} paired · ${credits} credits earned`,
            friend: "Friend",
            status: "Status",
            signedUp: "Signed up",
            statuses: { signed_up: "Signed up", paired: "Paired a device" },
            latest: (n) => `Showing the latest ${n}.`,
        },
        usage: {
            credits: "Credits",
            creditsLeft: (n) => `credit${n === 1 ? "" : "s"} left`,
            sentSoFar: (n) => `${n} message${n === 1 ? "" : "s"} sent so far`,
            runwayHeadline: (d) => (d < 1 ? "You have enough credits for less than a day." : `You have enough credits for about ${Math.round(d)} more day${Math.round(d) === 1 ? "" : "s"}.`),
            runwayNote: (sent) => `An estimate based on the ${sent} message${sent === 1 ? "" : "s"} you sent in the last 30 days. Your actual usage may differ.`,
            noRunway: "Send some messages and we'll estimate how long your credits last.",
            outOfCredits: "You're out of credits: your schedules are paused. Add credits, then resume them in the Scheduling tab.",
            runningLow: (n) => `Running low (${n} or fewer).`,
            pack: (n) => `${n} credits`,
            buy: "Buy",
            purchaseHistory: "Purchase history",
            noPurchases: "No purchases yet.",
            date: "Date",
            details: "Details",
            addon: (r, n) => (r === "daily_messages" ? `+${n} messages per 24 hours` : `+${n} ${n === 1 ? r.replace(/s$/, "") : r}`),
            buyCredits: "Credits",
            lifetime: "Lifetime upgrades (one-time purchase)",
            oneTime: "A one-time payment, not a subscription: you pay once and it is yours for good. Each purchase raises that limit permanently and you can buy as many as you need. You are never charged again.",
            payOk: "Payment received, thank you! Paused schedules stay paused until you resume them in the Scheduling tab.",
            payUnconfirmed: "We couldn't confirm the payment yet. If you were charged, your purchase will appear shortly.",
            checkoutFailed: "Something went wrong with the checkout. Please try again.",
            openingCheckout: "Opening checkout…",
            checkoutUnavailable: "Couldn't start the checkout. Please try again later.",
            sources: { free: "free", purchase: "purchase", gift: "gift", refund: "refund", groups: "group import", referral: "referral" },
        },
        devices: {
            paired: "Paired",
            unpaired: "Unpaired",
            listTitle: "Devices",
            none: "No devices yet.",
            notPairedYet: "Not paired yet",
            name: "Device name",
            clickToRename: "Click to rename",
            pair: "Pair",
            pairAgain: "Pair again",
            testButton: "Send test message",
            testSending: "Sending…",
            testSent: "Sent! Check WhatsApp",
            testTooSoon: "Please wait a moment before sending another one.",
            testNotPaired: "This device is not paired any more. Pair it again.",
            testFailed: "Could not send. Is the worker running, and is the phone online?",
            testMessage: (deviceName) =>
                [
                    `✅ Your device "${deviceName}" works! This message went from your number to you, so nobody else saw it.`,
                    "",
                    "Here's how to get going:",
                    "👥 Add contacts: https://berta.co/dash",
                    "✍️ Write a template: use {{first_name}} to make it personal",
                    "📅 Schedule it: repeat every year for birthdays, then forget about it",
                    "",
                    "Stuck? The guide is short: https://berta.co/en/guide",
                    "Keep your phone online now and then so WhatsApp keeps this device linked 🎉",
                ].join("\n"),
            namePlaceholder: "Device name, e.g. My phone",
            limit: "You reached the devices limit.",
            invalid: `Enter a device name (max ${DEVICE_NAME_MAX} characters).`,
            deleteConfirm: (name, n) => `Delete "${name}"? This will also delete ${n} scheduled message${n === 1 ? "" : "s"} for this device. This cannot be undone.`,
        },
        crash: {
            title: "Something went wrong",
            text: "Tell us what you were doing, so we can fix it. Feedback is public and anonymous: leave out names, numbers and other personal details.",
            placeholder: "What were you doing?",
            sent: "Thank you. You can see it, or delete it, on the feedback page.",
            failed: "Could not send. Try again later.",
        },
        pairing: {
            title: (name) => (name ? `Pair “${name}”` : "Pair device"),
            connecting: "Connecting…",
            waiting: "Waiting for scan…",
            paired: "Paired!",
            noStart: "Could not start pairing. Is the worker running?",
            noCamera: "Scan from inside WhatsApp, not with the Camera app.",
            steps: [
                "Open WhatsApp on your phone",
                "Tap **Menu** {menu} on Android, or **Settings** {settings} on iPhone",
                "Tap **Linked devices** and then **Link a device**",
                "Point your phone at this screen to capture the QR code",
            ],
            errors: {
                timeout: "Pairing timed out. Close this and try again.",
                logged_out: "WhatsApp rejected the pairing. Try again.",
                limit: "Too many pairings in progress. Try again in a minute.",
                duplicate: "This WhatsApp number is already paired to another device of yours.",
                internal: "Something went wrong. Try again.",
            },
        },
        settings: {
            timezone: "Timezone",
            couldNotSave: "Could not save",
            mcp: "Connections",
            claudeCodeRun: "Run this command in your terminal:",
            claudeCodeAuth: "Then, in Claude Code, type /mcp, choose berta and authenticate. Your browser opens: sign in with Google and approve.",
            otherApps: "Other apps",
            mcpLead: "Use this URL to connect to ChatGPT or Gemini:",
            guideLink: "See instructions",
            apps: "Connected apps",
            noApps: "No apps connected.",
            disconnect: "Disconnect",
            disconnectConfirm: (name) => `Disconnect ${name}? It will lose access immediately.`,
            language: "Language",
        },
    },

    sampleName: { first_name: "Dana", last_name: "Cohen" },

    welcome: {
        name: "Welcome",
        body: ["Hi {{first_name}}! 👋", "", "This message was scheduled with berta.co.", "{{first_name}} and {{full_name}} are filled in for every contact, so one template works for everyone."].join("\n"),
    },
}
