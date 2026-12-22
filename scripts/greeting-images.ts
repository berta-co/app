// The pictures of the onboarding's greeting templates, drawn here (nothing to license, no text, so one serves every language).
// Writes public/greetings/<design>.svg (what the onboarding shows) and prints the hash of each encoded AVIF (GREETING_IMAGE_HASHES
// in src/greeting-options.ts). `--upload` also puts them in the Space, where the templates' `media` rows point: do that before
// deploying a change. `bun scripts/greeting-images.ts [--upload]`
import { mkdir } from "node:fs/promises"
import sharp from "sharp"
import { GREETING_DESIGNS, GREETING_IMAGE_HASHES, type GreetingDesign } from "../src/greeting-options"
import { encodeImage, mediaHash, mediaKey, space } from "../src/media"

/** A fixed scatter (no randomness: every run draws the same picture). */
const at = (i: number, seed: number) => {
    const x = Math.sin((i + 1) * seed) * 43758.5453
    return x - Math.floor(x)
}
const many = (n: number, draw: (i: number) => string) => Array.from({ length: n }, (_, i) => draw(i)).join("")
const dots = (n: number, colors: string[], size: number, opacity = 1) =>
    many(n, (i) => `<circle cx="${(at(i, 383) * 1024).toFixed(1)}" cy="${(at(i, 619) * 1024).toFixed(1)}" r="${(size / 3 + at(i, 137) * size).toFixed(1)}" fill="${colors[i % colors.length]}" opacity="${opacity}"/>`)
const sky = (inner: string, outer: string) => `<defs><radialGradient id="g" cx="50%" cy="20%" r="100%"><stop offset="0" stop-color="${inner}"/><stop offset="1" stop-color="${outer}"/></radialGradient></defs><rect width="1024" height="1024" fill="url(#g)"/>`
const star = (x: number, y: number, r: number, fill: string) =>
    `<polygon fill="${fill}" points="${Array.from({ length: 10 }, (_, i) => {
        const a = (i * Math.PI) / 5 - Math.PI / 2
        const d = i % 2 ? r * 0.45 : r
        return `${(x + Math.cos(a) * d).toFixed(1)},${(y + Math.sin(a) * d).toFixed(1)}`
    }).join(" ")}"/>`
const burst = (x: number, y: number, r: number, color: string) =>
    `<g stroke="${color}" stroke-width="10" stroke-linecap="round">${many(20, (i) => {
        const a = (i * Math.PI) / 10
        const [from, to] = i % 2 ? [0.45, 0.72] : [0.3, 1]
        return `<line x1="${(x + Math.cos(a) * r * from).toFixed(1)}" y1="${(y + Math.sin(a) * r * from).toFixed(1)}" x2="${(x + Math.cos(a) * r * to).toFixed(1)}" y2="${(y + Math.sin(a) * r * to).toFixed(1)}"/>`
    })}</g>`

const ART: Record<GreetingDesign, string> = {
    christmas_tree:
        sky("#1f7a53", "#06241a") + dots(90, ["#fff"], 7, 0.5) +
        `<rect x="472" y="800" width="80" height="100" rx="10" fill="#7a4a2b"/>` +
        `<path fill="#2fa35f" d="M512 190 L660 400 H600 L730 590 H660 L800 820 H224 L364 590 H294 L424 400 H364 Z"/>` +
        `<g stroke="#ffd166" stroke-width="10" fill="none" stroke-linecap="round"><path d="M405 405 Q520 470 625 395"/><path d="M340 590 Q520 690 690 580"/><path d="M270 790 Q510 890 760 780"/></g>` +
        [[470, 330, "#e5383b"], [575, 470, "#f7f7f7"], [430, 520, "#ffd166"], [610, 650, "#e5383b"], [390, 700, "#f7f7f7"], [520, 750, "#ffd166"], [690, 760, "#e5383b"], [505, 590, "#e5383b"]].map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="24" fill="${c}"/>`).join("") +
        star(512, 170, 70, "#ffd166") +
        [[170, 800, "#e5383b", "#ffd166"], [760, 830, "#3a86ff", "#f7f7f7"]].map(([x, y, box, ribbon]) => `<rect x="${x}" y="${y}" width="130" height="110" rx="12" fill="${box}"/><rect x="${Number(x) + 52}" y="${y}" width="26" height="110" fill="${ribbon}"/>`).join(""),
    christmas_snow:
        sky("#d8344a", "#6d0f1f") + dots(120, ["#fff"], 9, 0.75) +
        `<ellipse cx="512" cy="1010" rx="760" ry="210" fill="#f4f8ff"/>` +
        `<circle cx="512" cy="720" r="175" fill="#fff"/><circle cx="512" cy="485" r="125" fill="#fff"/><circle cx="512" cy="315" r="88" fill="#fff"/>` +
        `<rect x="442" y="168" width="140" height="92" rx="10" fill="#1d1d28"/><rect x="405" y="240" width="214" height="28" rx="12" fill="#1d1d28"/>` +
        `<circle cx="482" cy="300" r="11" fill="#1d1d28"/><circle cx="542" cy="300" r="11" fill="#1d1d28"/><path fill="#ff8c2b" d="M512 322 L610 345 L512 355 Z"/>` +
        `<path fill="#2fa35f" d="M420 370 Q512 420 604 370 L614 412 Q512 462 410 412 Z"/><path fill="#2fa35f" d="M560 415 L610 560 L552 572 L520 430 Z"/>` +
        [460, 520, 580].map((y) => `<circle cx="512" cy="${y}" r="16" fill="#1d1d28"/>`).join("") +
        `<g stroke="#7a4a2b" stroke-width="16" stroke-linecap="round"><path d="M400 470 L250 380 M290 404 L268 340"/><path d="M624 470 L774 380 M734 404 L756 340"/></g>`,
    newyear_fireworks:
        sky("#3b3f8f", "#090a1f") + dots(80, ["#fff"], 4, 0.6) +
        burst(330, 320, 220, "#ffd166") + burst(720, 250, 170, "#ff6b9a") + burst(690, 590, 210, "#7ae0d0") + burst(270, 650, 120, "#a9b8ff") +
        `<g fill="#05060f"><path d="M0 1024 V860 H110 V790 H200 V890 H300 V820 H380 V900 H470 V760 H560 V880 H650 V830 H740 V900 H830 V800 H930 V870 H1024 V1024 Z"/></g>` +
        many(36, (i) => `<rect x="${30 + at(i, 211) * 960}" y="${905 + at(i, 433) * 90}" width="14" height="18" fill="#ffd166" opacity=".8"/>`),
    newyear_toast:
        sky("#2a2a44", "#0b0b14") + dots(130, ["#ffd166", "#f7e7b4", "#fff"], 8, 0.8) +
        [[-16, 372], [16, 652]].map(([turn, x]) => `<g transform="rotate(${-turn!} ${x} 560)"><path fill="#f7e7b4" opacity=".35" d="M${x! - 90} 230 H${x! + 90} L${x! + 62} 540 Q${x} 620 ${x! - 62} 540 Z"/><path fill="#ffc53d" d="M${x! - 82} 310 H${x! + 82} L${x! + 62} 530 Q${x} 604 ${x! - 62} 530 Z"/><rect x="${x! - 9}" y="575" width="18" height="230" fill="#f7e7b4"/><ellipse cx="${x}" cy="815" rx="90" ry="20" fill="#f7e7b4"/><g fill="#fff"><circle cx="${x! - 25}" cy="420" r="9"/><circle cx="${x! + 20}" cy="370" r="7"/><circle cx="${x! + 5}" cy="480" r="11"/></g></g>`).join("") +
        star(512, 185, 62, "#ffd166") + star(410, 130, 28, "#fff") + star(622, 120, 34, "#fff"),
    birthday_cake:
        sky("#ffe3ec", "#f7a9c4") + dots(70, ["#ff6b9a", "#3a86ff", "#ffd166", "#2fa35f"], 12, 0.8) +
        `<ellipse cx="512" cy="855" rx="380" ry="55" fill="#fff"/>` +
        `<rect x="212" y="610" width="600" height="240" rx="36" fill="#8d5a3b"/><path fill="#fff4f7" d="M212 646 Q212 610 248 610 H776 Q812 610 812 646 V680 Q762 740 712 680 Q662 730 612 680 Q562 750 512 680 Q462 730 412 680 Q362 740 312 680 Q262 730 212 680 Z"/>` +
        `<rect x="312" y="420" width="400" height="195" rx="32" fill="#ff8fb3"/><path fill="#fff4f7" d="M312 452 Q312 420 344 420 H680 Q712 420 712 452 V480 Q672 525 632 480 Q592 520 552 480 Q512 535 472 480 Q432 520 392 480 Q352 525 312 480 Z"/>` +
        [392, 512, 632].map((x, i) => `<rect x="${x - 14}" y="300" width="28" height="122" rx="8" fill="${["#3a86ff", "#ffd166", "#2fa35f"][i]}"/><path fill="#ff9f1c" d="M${x} 210 Q${x + 34} 262 ${x} 292 Q${x - 34} 262 ${x} 210 Z"/>`).join(""),
    birthday_balloons:
        sky("#d9f0ff", "#8ecbff") + dots(90, ["#ff6b9a", "#fff", "#ffd166", "#7b5cff"], 11, 0.85) +
        `<g stroke="#555" stroke-width="5" fill="none"><path d="M330 470 Q300 700 512 900"/><path d="M512 390 Q560 640 512 900"/><path d="M700 480 Q720 700 512 900"/></g>` +
        [[330, 320, "#ff5c8a"], [700, 330, "#ffb703"], [512, 240, "#7b5cff"]].map(([x, y, c]) => `<ellipse cx="${x}" cy="${y}" rx="130" ry="160" fill="${c}"/><path fill="${c}" d="M${x} ${Number(y) + 150} l-22 34 h44 Z"/><ellipse cx="${Number(x) - 48}" cy="${Number(y) - 62}" rx="24" ry="42" fill="#fff" opacity=".45" transform="rotate(30 ${Number(x) - 48} ${Number(y) - 62})"/>`).join("") +
        `<path fill="#e5383b" d="M512 900 L430 862 V938 Z M512 900 L594 862 V938 Z"/><circle cx="512" cy="900" r="22" fill="#c1121f"/>`,
}

const upload = process.argv.includes("--upload")
await mkdir(new URL("../public/greetings/", import.meta.url), { recursive: true })
for (const design of Object.values(GREETING_DESIGNS).flat()) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${ART[design]}</svg>\n`
    await Bun.write(new URL(`../public/greetings/${design}.svg`, import.meta.url), svg)
    const avif = await encodeImage(new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer()))
    const image = { hash: mediaHash(avif), type: "avif" as const }
    if (upload) await space.put(mediaKey(image), avif)
    console.log(`${design}: ${image.hash}${image.hash === GREETING_IMAGE_HASHES[design] ? "" : "  <- update GREETING_IMAGE_HASHES"}${upload ? " (uploaded)" : ""}`)
}
process.exit(0)
