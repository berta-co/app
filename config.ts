// https://www.svgrepo.com/collection/social-media-filled-border-radius-logos/
// https://www.svgrepo.com/collection/monochrome-general-icons/
// cspell:disable
export const config = {
    pg: {
        username: process.env.PG_USER,
        host: process.env.PG_HOST,
        port: 25060,
        database: 'defaultdb',
        /**
         * Per-process connection pool. The managed cluster has 22 slots shared by every process (the worker also
         * holds one outside its pool, worker/leader.ts), so dev and tests stay small; production
         * (NODE_ENV=production) gets more headroom, and a scheduled job less (PG_POOL_MAX in app.yml). Times are in
         * seconds.
         */
        pool: process.env.NODE_ENV === 'production'
            ? { max: Number(process.env.PG_POOL_MAX) || 8, idleTimeout: 300, maxLifetime: 3600 }
            : { max: 2, idleTimeout: 30, maxLifetime: 600 },
    },
    /** Server-side analytics (src/posthog.ts). The project token is public, so it lives here; empty = analytics off. */
    posthog: {
        // cspell:disable-next-line
        token: 'phc_Dazo9fNFFA4QMxiCUUQX3yuqxFZczTC5Z5LYjftgFmiz',
        host: 'https://eu.i.posthog.com',
    },
    /**
     * Facebook ads (src/meta.ts, docs/facebook-ads.md). The dataset id (Events Manager) is public; the Conversions API token is
     * the secret META_CAPI_TOKEN. Empty = nothing is sent to Meta.
     */
    meta: {
        // cspell:disable-next-line
        datasetId: '990971250327941',
    },
    google: {
        // cspell:disable-next-line
        clientId: '526595388455-1pgdihb3hbasnd29rrpg7l5sm7h102cj.apps.googleusercontent.com'
    },
    dodo: {
        /** Dodo product ids per mode (DODO_ENV=live uses `live`; anything else the test-mode catalog). */
        products: {
            test: {
                credits_100: 'pdt_0NsiTXV7eUOFsFBOOhigc',
                credits_350: 'pdt_0NsiTXZDWEzaen3HLFAda',
                credits_1000: 'pdt_0NsiTXaz38UXzBwwMhrKn',
                contacts_50: 'pdt_0NsiTXclLuS39Wpt9uzYh',
                groups_5: 'pdt_0Nt00dgX2nPKqmmBh5VNO',
                templates_5: 'pdt_0NsiTXecvKfGxfRx7im1j',
                schedules_50: 'pdt_0NsiTXgqPNc9f2clu6iu0',
                devices_1: 'pdt_0NsmxGTwQHX2qi4QKiYPr',
                daily_messages_20: 'pdt_0NsrKHchFcVmoVNWFbYRB',
            } as Record<string, string>,
            live: {
                credits_100: 'pdt_0NsmzNwFjBZIVmwulO81y',
                credits_350: 'pdt_0NsmzOcyPVOkKrXeLzHAH',
                credits_1000: 'pdt_0NsmzOoLGpJPZVgdFIPzP',
                contacts_50: 'pdt_0NsmzOxUc97Ymleh2Qzdz',
                groups_5: 'pdt_0Nt00dSkc04YQvBcojGQl',
                templates_5: 'pdt_0NsmzP8myV8iQXClIZy5d',
                schedules_50: 'pdt_0NsmzPKyPQYAVBWNK34FM',
                devices_1: 'pdt_0NsmzPTfqEetOFZHyFdx2',
                daily_messages_20: 'pdt_0NsrKHtsSu6icFqQpKa4j',
            } as Record<string, string>,
        },
        /**
         * Product ids of the previous Dodo business (wacron). Payments and refunds made there keep being recognised by the
         * webhook, but checkouts only use `products` (the Berta business). Remove after the old business has no open refunds.
         */
        legacyProducts: {
            test: {
                credits_100: 'pdt_0Nsb1KrQtJ67gN74exEtY',
                credits_350: 'pdt_0Nsb1KwpWq5NOezZkCk0s',
                credits_1000: 'pdt_0Nsb1L0WSVb5pDrCNnWAs',
                contacts_50: 'pdt_0Nsb1jfsMq5bcRLzWXG6E',
                templates_5: 'pdt_0Nsb1jlyqN0Lul84M3c1S',
                schedules_50: 'pdt_0Nsb1jt6oX96kUkKbaFnO',
            } as Record<string, string>,
            live: {
                credits_100: 'pdt_0Nsb1wOBXWdHPJc6FRDDq',
                credits_350: 'pdt_0Nsb1wTpKLRsgV0g8dxSu',
                credits_1000: 'pdt_0Nsb1wZ19GisYZNx8imMJ',
                contacts_50: 'pdt_0Nsb1wdupwp8eP5Ee3HUc',
                templates_5: 'pdt_0Nsb1wiWQH1CMb4SxEoqG',
                schedules_50: 'pdt_0Nsb1wofAaFOvFZXtIlja',
            } as Record<string, string>,
        },
    },
    media: {
        /** Cloudflare R2 bucket for template images, through its S3 API (R2_ACCESS_KEY_ID / R2_SECRET in .env). */
        endpoint: 'https://116e3d516cf48b5412a5e405382286a9.r2.cloudflarestorage.com',
        bucket: 'berta-media',
        region: 'auto',
        /** The bucket's custom domain (R2 settings → Custom Domains); it makes the objects publicly readable. */
        publicBaseUrl: 'https://media.berta.co',
        /** AVIF encodes running at once in a process: each takes much CPU and memory, so uploads wait for their turn. */
        encodeConcurrency: 1,
        /** The one image shared by every new user's welcome template (assets/welcome.png, a screenshot of assets/welcome.html; `bun scripts/welcome-image.ts` uploads it and checks this hash). */
        welcome: { hash: 'n7d0ltiUxgDV2rI1', type: 'avif' as const },
    },
    firebase: {
        /** Public web config for FCM live dashboard updates (service-account key: FCM_SERVICE_ACCOUNT in .env). */
        apiKey: 'AIzaSyBlCVXTPs06MWVnzh36yiubvOaXP5A3zrU',
        authDomain: 'wacron-app-f06bc.firebaseapp.com',
        projectId: 'wacron-app-f06bc',
        messagingSenderId: '552023893854',
        appId: '1:552023893854:web:af8f68fe01a537ee2dd1cf',
        /** Web Push certificate (public key). TODO: paste from Firebase console > Cloud Messaging > Web Push certificates. */
        vapidKey: 'BCKtT-uJdrcucY5qy-AIfWbmNwW3mgYzgj8njjKrCW0tZqXNzbUOtr7tNQQpQ9_rJmhq7x6sFl5hLKE5ayAMrqI',
    },
    wa: {
        /** Public listener: pairing WebSocket only (routed from berta.co/wa/pair). */
        wsPort: 3000,
        /** Private listener: send API, reachable only over the internal network (never routed publicly). */
        apiPort: 3001,
    },
    /** The onboarding questionnaire (surveys/onboarding-<lang>.json) per language: its survey id once created on production with `bun scripts/survey.ts`; null = none, the step is skipped. */
    onboardingSurveys: { en: 8, he: 9, es: 10, pt: 11 } as Record<'en' | 'he' | 'es' | 'pt', number | null>,
}
