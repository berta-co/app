// Every user-facing string of the app. Implemented by en.ts and he.ts, looked up through langs.ts.
// The interface is not only strings: it also carries the text direction, locale, formatting helpers (functions) and default content (the welcome template).
// Strings marked "HTML" are trusted, hand-written markup that the server renders with raw().
import type { FeedbackTypeName } from "../../db"

export type Lang = "en" | "he" | "es" | "pt"

export type TabId = "setup" | "connections" | "contacts" | "groups" | "templates" | "scheduling" | "queue" | "analytics" | "usage" | "referral"
/** The sections of the guide page: one per dashboard tab (same id), between the intro and the MCP setup. */
export type GuideSectionId = "start" | Exclude<TabId, "connections"> | "mcp" // the Connections tab is explained by the "mcp" section
export type RepeatId = "once" | "daily" | "weekly" | "monthly" | "yearly"
export type PatternId = "day" | "first" | "second" | "third" | "fourth" | "last"
export type Resource = "contacts" | "groups" | "templates" | "schedules" | "devices" | "daily_messages"

export type ReminderText = { subject: string; title: string; body: string; cta: string }

export interface Translation {
    lang: Lang
    /** Text direction of the whole page. */
    dir: "ltr" | "rtl"
    /** BCP 47 tag for Intl (dates, numbers). */
    locale: string
    /** The language's own name, shown in the switcher. */
    name: string
    /** Browser title: "<page> — berta.co". */
    pageTitle(page: string): string

    /** Emails to users, sent in their stored language (src/email-templates.tsx). `b` marks a value shown in bold. */
    emails: {
        /** After the site's name under every email. */
        tagline: string
        welcome: {
            footer: string
            /** The account got a spot. */
            active: { subject: string; title: string; body: string; setup: string; cta: string }
            waitlisted: { subject: string; title: string; body: string; setup: string; cta: string }
        }
        /** Credits are expected to run out in `days` days (below 1: less than a day). */
        runway: {
            subject: (days: number) => string
            title: (days: number) => string
            preview: (credits: number, days: number) => string
            text: (credits: number, days: number) => string
            body: <T>(credits: number, days: number, b: (value: string) => T) => (string | T)[]
            warning: string
            cta: string
            footer: string
        }
        outOfCredits: {
            subject: string
            title: string
            preview: string
            text: string
            body: <T>(b: (value: string) => T) => (string | T)[]
            resume: string
            cta: string
            footer: string
        }
        loggedOut: {
            subject: (device: string) => string
            title: string
            preview: (device: string) => string
            text: (device: string) => string
            body: <T>(device: string, b: (value: string) => T) => (string | T)[]
            repair: string
            /** Before the link in the plain-text version. */
            link: string
            cta: string
            footer: string
        }
        invite: {
            subject: string
            title: string
            preview: string
            text: string
            body: <T>(b: (value: string) => T) => (string | T)[]
            next: string
            cta: string
            footer: string
        }
        /** The onboarding reminders (job/reminders.ts): promotional, so they end with an opt-out link. */
        reminders: {
            footer: string
            unsubscribe: string
            /** Sent once (job/reminders.ts), to accounts that never paired while phones could not. */
            phone: ReminderText
            pair: ReminderText
            contacts: ReminderText
            schedule: ReminderText
            app: ReminderText
            /** After pairing, until the onboarding questionnaire is answered or skipped. */
            questionnaire: ReminderText
            /** After the questionnaire, until the test message is sent or skipped. */
            test: ReminderText
            /** Sent after the first message went out: invites the user to refer friends (job/reminders.ts). */
            referral: ReminderText
        }
        /** A survey invitation (job/surveys.ts): promotional, with the reminders' footer and opt-out label. */
        surveyInvite: {
            subject(credits: number): string
            title: string
            /** `title` is the survey's own, in the survey's language. */
            body(title: string, credits: number): string
            cta: string
            footer: string
        }
    }

    /** The page behind that opt-out link (src/unsubscribe-page.tsx). */
    unsubscribe: {
        title: string
        ask: string
        confirm: string
        done: string
        invalid: string
    }

    /** The screen-reader labels of the walkthrough player (src/slideshow.tsx). */
    /** The animated mock-ups of using berta from Claude Code (src/animations). */
    animations: {
        /** The tag line of the card that closes every video (walkthrough/outro.tsx). */
        /** The slide every part's video opens with: the story's name and the part's number (1 to 3). */
        series: string
        part: (n: number) => string
        outro: string
        /** The slide before the outro of every part's video but the last; three dots follow it. */
        continued: string
        titles: { connect: string; "pair-code": string; "pair-qr": string; schedule: string }
        captions: {
            install: string
            mcp: string
            signIn: string
            allow: string
            connected: string
            askQr: string
            openQr: string
            askCode: string
            gotCode: string
            menu: string
            scan: string
            withNumber: string
            typeCode: string
            linked: string
            schedule: string
            delivered: string
        }
        /** What the user types to Claude. */
        prompts: { qr: string; code: (phone: string) => string; schedule: (message: string) => string }
        /** What Claude answers. */
        replies: { connected: string; qr: string; code: string; linked: string; scheduled: string }
        codeWarning: string
        /** A made-up phone number of the language's market. */
        phoneNumber: string
        mom: string
        message: string
        momReply: string
        date: string
        /** WhatsApp's own words, as the pairing steps name them. */
        phone: { menu: string; linkedDevices: string; linkDevice: string; scanQr: string; withNumber: string; enterCode: string; linked: string; today: string }
        scanWithPhone: string
    }
    slideshow: {
        replay: string
        previous: string
        next: string
        step(n: number): string
        position(n: number, of: number): string
    }

    common: {
        linkVideo: string
        add: string
        adding: string
        added: string
        save: string
        saving: string
        saved: string
        cancel: string
        delete: string
        deleted: string
        edit: string
        close: string
        loading: string
        copy: string
        copied: string
        copyFailed: string
        connectApp: (name: string) => string
        pause: string
        resume: string
        paused: string
        resumed: string
        enable: string
        somethingWrong: string
        sessionExpired: string
        dash: string
    }

    layout: {
        /** The home page's, and the default for pages that are not for search results. */
        description: string
        product: string
        company: string
        social: string
        githubStars: string
        legal: string
        dashboard: string
        pricing: string
        guide: string
        blog: string
        about: string
        feedback: string
        privacy: string
        terms: string
        language: string
        englishOnly: string
    }

    /** The page of an address that leads nowhere; `home`: the link to the home page. */
    notFound: { title: string; body: string; home: string }

    home: {
        title: string
        today: string
        hero: string
        heroSub: string
        worksWith: string
        and: string
        ownNumber: string
        freeStart: string
        start: string
        ownNumberAlt: string
        giftAlt: string
        openSourceAlt: string
        openSourceTitle: string
        openSource: string
        starOnGithub: string
        /** Below the first screen: three short messages about what the service does, and their links. */
        repeatTitle: string
        repeat: string
        reachTitle: string
        reach: string
        guideLink: string
        priceTitle: string
        price: string
        pricingLink: string
        compareLink: string
        /** The steps, and then the common questions as [question, answer]. */
        howTitle: string
        how: string[]
        faqTitle: string
        faq: [question: string, answer: string][]
    }

    /** The removal link (src/removals.ts): the line that ends a message, and the page it opens (src/removal-page.tsx). */
    removal: {
        line(url: string): string
        title: string
        /** Under the sender's number. */
        ask: string
        confirm: string
        done: string
        invalid: string
    }

    login: {
        withGoogle: string
        loggedInTitle: string
        closeTab: string
        continue: string
        dashboardPrompt: string
        loggedInPageTitle: string
        /** Shown instead of Google inside an app's own browser (Facebook, Instagram), which Google refuses. */
        inAppTitle: string
        inAppBody: string
    }

    /** The dialog that asks a user to accept the terms before the dashboard opens (src/terms.tsx). */
    terms: {
        title: string
        /** Followed by `link` and a full stop. */
        agree: string
        link: string
        unofficial: string
        accept: string
        reject: string
    }

    /** The page of a user who is not active yet (src/waitlist-page.tsx). */
    waitlist: {
        title: string
        body: string
        logout: string
    }

    /** The page of an invitation's button (src/activate-page.tsx). */
    activate: {
        title: string
        ask: string
        confirm: string
        done: string
        full: string
        invalid: string
        dash: string
    }

    feedback: {
        title: string
        description: string
        intro: string
        loginPlaceholder: string
        send: string
        loginToVote: string
        bodyPlaceholder: string
        /** The type select of the form, and its accessible name. */
        type: string
        types: Record<FeedbackTypeName, string>
        /** The filter above the list: its accessible name, its "everything" choice and the text when a type has nothing. */
        filter: string
        all: string
        noneOfType: string
        left(remaining: number, max: number): string
        none: string
        yours: string
        limit(max: number): string
        invalid: string
    }

    /** The page of a survey (src/surveys.ts): the questions are the survey's own, in its language. */
    survey: {
        login: string
        /** Under the button: answers are tied to the account. */
        privacy: string
        required: string
        optional: string
        otherPlaceholder: string
        send: string
        /** The reward line above the button. */
        reward(credits: number): string
        invalid: string
        closed: string
        full: string
        answered: string
        thanks: string
        thanksCredits(credits: number): string
        dashboard: string
    }

    pages: {
        blog: { title: string; searchTitle: string; description: string; feed: string; more: string }
        about: { title: string; searchTitle: string; description: string; html: string }
        guide: { title: string; searchTitle: string; description: string; intro: string; toc: string; sections: Record<GuideSectionId, { title: string; html: string }>; copyLabel: string }
        pricing: {
            title: string
            /** The `<title>`, when it says more than the heading (also `about` and `guide`). */
            searchTitle: string
            description: string
            intro: string
            packs: string
            credits: string
            price: string
            birthdays: string
            years(n: number): string
            limits: string
            limitsText(base: { contacts: number; groups: number; templates: number; schedules: number; devices: number; daily_messages: number }, price: string): string
            addon(resource: Resource, amount: number): string
            footnote: string
            start: string
        }
        privacy: { title: string; description: string }
        terms: { title: string; description: string }
        lastUpdated(date: string): string
    }

    dash: {
        onboarding: {
            /** The name of the device created when a new user starts pairing. */
            deviceName: string
            /** Above each step: sign-in counts as step 1. */
            progress(n: number, total: number): string
            /** The preview page (/dummy-onboarding): a banner, and the screen after the last step. */
            dummyNotice: string
            dummyTitle: string
            dummyDoneTitle: string
            dummyDoneBody: string
            dummyRestart: string
            pair: {
                trust: string[]
                trustTitle: string
                recurring: string
                recurringExamples: string[]
                worksWith: string
                continue: string
                title: string
                lead: string
                phoneLabel: string
                /** An example number, with the country code. */
                phonePlaceholder: string
                getCode: string
                gettingCode: string
                codeTitle: string
                /** The last pairing step after `dash.pairing.steps` 1 to 3 (same format). */
                codeStep: string
                /** Under the code: never share it. */
                codeWarning: string
                waiting: string
                newCode: string
                /** The code is no longer pending (expired, or the worker restarted). */
                expired: string
                qrTitle: string
                useQr: string
                useCode: string
                /** Skips pairing, once. */
                skip: string
                /** Shown once pairing was skipped: why it is a must. */
                required: string
                retry: string
                /** The codes of the pairing routes and of the QR WebSocket and the link-code status. */
                errors: Record<string, string>
            }
            /** The question after skipping pairing: why. `reasons` has one text per `PAIR_SKIP_REASONS` id (src/onboarding.ts). */
            skipReason: { title: string; lead: string; reasons: Record<string, string>; otherPlaceholder: string; continue: string; failed: string }
            questionnaire: {
                title: string
                lead: string
                /** Under a multiple-choice question. */
                chooseAll: string
                /** A phone user ticked a computer among their devices. */
                computerTip: string
                back: string
                /** "Question 1 of 2". */
                position: (n: number, of: number) => string
                continue: string
                invalid: string
                failed: string
            }
            /** After pairing, for who wants birthday or holiday greetings: one scheduled (src/greetings.ts). */
            greeting: {
                message: string
                skip: string
                title: string
                occasionTitle: string
                suggested: string
                templateTitle: string
                contactTitle: string
                addContact: string
                google: string
                pickContact: string
                firstName: string
                lastName: string
                phone: string
                add: string
                whenTitle: string
                birthday: string
                month: string
                day: string
                time: string
                yearly: string
                schedule: string
                scheduled: string
                continue: string
                next: string
                back: string
                /** Who it goes to: a group (suggested) or contacts. */
                toGroup: string
                toPerson: string
                pickGroup: string
                pickSeveral: string
                loadingGroups: string
                /** The account's room for groups is used up. */
                groupLimit(count: number): string
                noGroups: string
                goesOut(date: string, time: string): string
                /** Who the Google import brought: all get it. */
                allImported(count: number): string
                scheduledCount(count: number, group: boolean): string
                /** The credits don't cover them all. */
                fewCredits(balance: number): string
                /** One per `GREETING_OCCASIONS`. */
                occasions: Record<string, string>
                errors: Record<string, string>
                /** One per design of `GREETING_DESIGNS`: the template the user gets, `groupBody` (no placeholder) for a group. */
                templates: Record<string, { name: string; body: string; groupBody: string }>
            }
            test: {
                title: string
                lead(phone: string | null): string
                send: string
                sending: string
                sent: string
                continue: string
                retry: string
                skip: string
                /** Offered with Skip after a failure. */
                skipHint: string
                errors: Record<string, string>
            }
        }
        tabs: Record<TabId, string>
        /** On the Setup tab (and the locked menu items) until a device is paired. */
        signOut: string
        lowCredits: string
        /** Shown on phones, on the tabs that only display there (src/client/read-only.ts). */
        status: {
            aria: string
            messages: string
            daily_messages: string
            contacts: string
            groups: string
            templates: string
            schedules: string
            devices: string
            messagesTitle(sent: number, available: number): string
            usedTitle(used: number, max: number): string
        }
        confirm: { title: string }
        /** The permanent notice while sent messages end with the footer (src/footer.ts). */
        footerNotice: { text: string; buy: string }
        live: {
            prompt: string
            blocked: string
            enable: string
            toggleTitle: string
            on: string
            off: string
            notSupported: string
            blockedInBrowser: string
            notSetUp: string
            failed: string
        }
        contacts: {
            empty: string
            male: string
            female: string
            gender: string
            firstName: string
            lastName: string
            phone: string
            phonePlaceholder: string
            newTitle: string
            duplicate: string
            limit: string
            invalid: string
            deleteConfirm(name: string): string
            importGoogle: string
            importGoogleTitle: string
            googleImported(created: number, skipped: number): string
            googleTooMany(found: number, room: number): string
            googleDenied: string
            googleFailed: string
            pickTitle: string
            pickIntro: string
            pickConnect: string
            pickNothingNew: string
            pickLead: (n: number) => string
            pickFilter: string
            pickCount: string
            pickOver: string
            pickImport: string
            pickNoMatch: string
            pickDone: string
        }
        groups: {
            empty: string
            /** The button that fetches the groups from WhatsApp. */
            import: string
            importNote(credits: number): string
            /** Label of the choice of the device whose groups are fetched. */
            device: string
            fetching: string
            foundTitle(device: string): string
            done: string
            noneFound: string
            adminsOnly: string
            added: string
            /** Brings an imported group's name and picture up to date. */
            update: string
            limit: string
            noCredits: string
            tooSoon: string
            unavailable: string
            notPaired: string
            expired: string
            deleteConfirm(name: string): string
        }
        templates: {
            /** Label of the choice of the language a template is written in. */
            language: string
            empty: string
            limit: string
            invalid: string
            label: string
            message: string
            labelPlaceholder: string
            bodyPlaceholder: string
            newTitle: string
            addImage: string
            replaceImage: string
            removeImage: string
            uploading: string
            imageSaved: string
            imageRemoved: string
            imageErrors: { too_big: string; format: string; dimensions: string; invalid: string; upload: string }
            counterNote(nameMax: number): string
            deleteConfirm(name: string): string
            placeholders: string
            fullName: string
            firstName: string
            unknownPlaceholder: string
            placeholdersNote: string
            /** The card's button that opens the dialog sending the template to the user's own phone. */
            sendTest: string
            testTitle(name: string): string
            testDevice: string
            testFirstName: string
            testLastName: string
            testSubmit: string
            /** The template renders blank with the given name. */
            testEmpty: string
        }
        scheduling: {
            newTitle: string
            /** Above the grid of preview messages under the list. */
            needMore: string
            /** The switch above the destination: its accessible name, and the two kinds (also the icons' names). */
            sendTo: string
            group: string
            needContact: string
            needGroup: string
            /** Resuming (or adding) a schedule on an unpaired device. */
            notPaired: string
            titlePlaceholder: string
            title: string
            template: string
            contact: string
            device: string
            date: string
            time: string
            repeat: string
            /** Label of the interval field ("every 2 weeks"). */
            every: string
            /** The unit after the interval, as a choice of the frequency select. */
            unit(repeat: RepeatId, n: number): string
            when: string
            count: string
            month: string
            weekday: string
            dayOfMonth: string
            /** Accessible name of the "day / first ... last" select. */
            which: string
            patterns: Record<PatternId, string>
            /** True when "second" reads after the weekday ("Tuesday the second", as in Hebrew). */
            ordinalAfterWeekday: boolean
            lastDay: string
            skipsMonths(day: number): string
            leapOnly: string
            firstMessage: string
            previewErrors: Record<"incomplete" | "numbers" | "past", string>
            /** Accessible name of the color legend above the schedule list. */
            legend: string
            /** The repeat choices of the new-schedule form, plus the legend label for hourly schedules (made over the API / MCP). */
            repeats: Record<RepeatId | "hourly", string>
            empty: string
            limit: string
            invalid: string
            notFound: string
            /** Marks a schedule that will not run again. */
            done: string
            /** The new-schedule checkbox and the note under it (src/removals.ts). */
            removalLink: string
            removalLinkNote: string
            /** On a schedule whose recipient asked to stop through the removal link. */
            optedOut: string
            /** The error when scheduling to such a number. */
            recipientOptedOut: string
            /** In the edit form instead of the timing fields, for a rule they cannot express. */
            timingLocked: string
            /** Shown when an edit changes the timing of a schedule with a count. */
            countRestarts: string
            /** Plain-language description of a schedule row ("Every year on March 3 at 09:00"). */
            describe(rrule: string, dtstart: string, fallback: string): string
        }
        queue: {
            nothing: string
            loadingMore: string
            today: string
            week: string
            month: string
            later: string
        }
        analytics: {
            lastDays(days: number): string
            sent: string
            failed: string
            /** What the two counts include. */
            countNote: string
            optOuts: string
            optOutsTotal: string
            noOptOuts: string
            phone: string
            recent: string
            nothingSent: string
            time: string
            title: string
            contact: string
            status: string
            /** A message's result; "missed" = not sent in time. */
            statuses: Record<"sent" | "failed" | "missed", string>
        }
        /** The Referral tab (src/client/components/Referral.tsx). */
        referral: {
            intro(credits: number): string
            /** Until the user has sent a message. */
            locked: string
            link: string
            friends: string
            none: string
            summary(signedUp: number, paired: number, credits: number): string
            friend: string
            status: string
            signedUp: string
            statuses: Record<"signed_up" | "paired", string>
            latest(n: number): string
        }
        usage: {
            credits: string
            creditsLeft(n: number): string
            sentSoFar(n: number): string
            runwayHeadline(days: number): string
            runwayNote(sent30: number): string
            noRunway: string
            outOfCredits: string
            runningLow(n: number): string
            pack(credits: number): string
            buy: string
            purchaseHistory: string
            noPurchases: string
            date: string
            details: string
            addon(resource: Resource, amount: number): string
            /** Subsection headings of the buy section. */
            buyCredits: string
            lifetime: string
            oneTime: string
            payOk: string
            payUnconfirmed: string
            checkoutFailed: string
            openingCheckout: string
            checkoutUnavailable: string
            sources: Record<string, string>
        }
        devices: {
            paired: string
            unpaired: string
            listTitle: string
            none: string
            notPairedYet: string
            name: string
            clickToRename: string
            pair: string
            pairAgain: string
            testButton: string
            testSending: string
            testSent: string
            testTooSoon: string
            testNotPaired: string
            testFailed: string
            /** On a phone, while no device is paired: pairing needs another screen to show the QR code. */
            /** The WhatsApp message the test button sends to the device's own number: confirms the pairing and says what to do next. */
            testMessage(deviceName: string): string
            namePlaceholder: string
            limit: string
            invalid: string
            deleteConfirm(name: string, schedules: number): string
        }
        /** The feedback dialog after an unknown error. */
        crash: { title: string; text: string; placeholder: string; sent: string; failed: string }
        pairing: {
            title(name: string | null): string
            connecting: string
            waiting: string
            paired: string
            noStart: string
            noCamera: string
            /** The numbered steps: `**bold**`, and `{menu}` / `{settings}` for the icons of those WhatsApp buttons. */
            steps: string[]
            errors: Record<string, string>
        }
        settings: {
            timezone: string
            couldNotSave: string
            /** The heading of the AI assistant connection. */
            mcp: string
            /** Above the Claude Code command. */
            claudeCodeRun: string
            /** Under it: how to sign in. */
            claudeCodeAuth: string
            /** The heading above the URL. */
            otherApps: string
            /** Above the URL. */
            mcpLead: string
            guideLink: string
            apps: string
            noApps: string
            disconnect: string
            disconnectConfirm(name: string): string
            language: string
        }
    }

    /** The name filled into a template written in this language when its author sends it to themselves as a test. */
    sampleName: { first_name: string; last_name: string }

    /** Default content: the template every new account starts with. */
    welcome: { name: string; body: string }
}
