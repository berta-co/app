// Who the site is, for search engines (schema.org JSON-LD on the home pages): the name results show it by, its logo and
// its social pages.
import { raw } from "hono/html"
import { PACKS } from "./billing"
import { SITE_ORIGIN } from "./origin"
import { SOCIALS } from "./social-icons"

const identity = { name: "berta.co", alternateName: "Berta", url: `${SITE_ORIGIN}/` }

// Fixed values only; "<" is escaped, so nothing can end the script element they are put in.
const json = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
        { "@type": "WebSite", ...identity },
        { "@type": "Organization", ...identity, logo: `${SITE_ORIGIN}/logo.png`, sameAs: SOCIALS.map((s) => s.url) },
    ],
}).replaceAll("<", "\\u003c")

export const SiteData = () => <script type="application/ld+json">{raw(json)}</script>

// The pricing page: the credit packs as offers of the service, with the prices of the table on the page. "<" is escaped as above.
const pricing = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: identity.name,
    applicationCategory: "CommunicationApplication",
    operatingSystem: "Web",
    url: identity.url,
    offers: PACKS.map((p) => ({ "@type": "Offer", name: `${p.credits} credits`, price: p.priceUsd, priceCurrency: "USD" })),
}).replaceAll("<", "\\u003c")

export const PricingData = () => <script type="application/ld+json">{raw(pricing)}</script>
