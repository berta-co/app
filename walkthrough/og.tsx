// bun walkthrough/og.tsx
// The picture a shared link shows (Open Graph, 1200x630), one per language: the logo, berta.co and the home page's
// headline. Written to public/og/<lang>.png (committed); run it again after changing the logo or the headline.
import { resolve } from "node:path"
import { chromium } from "playwright-core"
import sharp from "sharp"
import type { Lang } from "../src/i18n"
import { langs, LANGS } from "../src/i18n/langs"

// The text of a <style> is escaped: no quotes and no `>` in here.
const CSS = `
body { margin: 0; width: 1200px; height: 630px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; background: #efeae2; color: #0d0d0d; font-family: ui-sans-serif, Inter, system-ui, -apple-system, Segoe UI, sans-serif; text-align: center; }
img { width: 190px; height: 190px; }
.name { margin: 0; font-size: 92px; font-weight: 800; letter-spacing: -.02em; line-height: 1; }
.headline { margin: 0; max-width: 1040px; padding: 22px 40px; background: #d9fdd3; border-radius: 24px; font-size: 46px; font-weight: 700; line-height: 1.25; text-wrap: balance; }
`

const Page = ({ lang, logo }: { lang: Lang; logo: string }) => (
    <html lang={lang} dir={langs[lang].dir}>
        <head>
            <meta charset="utf-8" />
            <style>{CSS}</style>
        </head>
        <body>
            <img src={logo} alt="" />
            <p class="name" dir="ltr">berta.co</p>
            <p class="headline">{langs[lang].home.hero}</p>
        </body>
    </html>
)

const root = resolve(import.meta.dir, "..")
const logo = `data:image/svg+xml;base64,${Buffer.from(await Bun.file(`${root}/logo.svg`).bytes()).toString("base64")}`
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome" })
try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
    for (const lang of LANGS) {
        await page.setContent(String(<Page lang={lang} logo={logo} />), { waitUntil: "load" })
        // A palette keeps the file small: the picture has few colors.
        const png = await sharp(await page.screenshot()).png({ palette: true, compressionLevel: 9 }).toBuffer()
        await Bun.write(`${root}/public/og/${lang}.png`, png)
        console.log(`public/og/${lang}.png: ${png.length} bytes`)
    }
} finally {
    await browser.close()
}
