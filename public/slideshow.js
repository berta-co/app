// Generic SlideShow player (src/slideshow.tsx). It knows nothing about what a slide shows: each slide carries a timeline
// (data-timeline, JSON) of timed events that this file only executes:
//   view   { at, duration, center: [x, y], zoom }       pan/zoom the screenshot so `center` (0..1 fractions) is framed
//   circle { at, duration, box: [x, y, w, h], seed }    draw a hand-written loop around the box
//   type   { at, duration, box: [x, y, w, h], text, size, color, family, weight, inset, rtl? }  typewriter text overlaid on an input
//   arrow  { at, duration, from: [x, y], to: [x, y], seed }  draw a hand-written arrow
// Each slide plays once when revealed (the first when the carousel scrolls into view); the replay button plays it again.
// When its timeline is over (at once for a still image) the next arrow pulses until a slide is played again.
// The carousel itself has arrows, dots, keyboard and swipe. It never advances by itself. A single slide (`Shot`) has none
// of the controls but its replay button.
const NS = "http://www.w3.org/2000/svg"
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches
const EASE_VIEW = "cubic-bezier(.6,0,.2,1)"
const EASE_DRAW = "cubic-bezier(.5,0,.3,1)"

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
// Deterministic pseudo-random, so a slide always draws the same wobbly marks.
const rng = (seed) => {
    seed = (Math.abs(Math.floor(seed)) % 2147483646) + 1
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}
const d = (pts) => "M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" L")

// One hand-drawn loop: slightly tilted, wobbly radius, overshooting its start point.
function loop(cx, cy, rx, ry, rand) {
    const tilt = (rand() - 0.5) * 0.12
    const start = -Math.PI * (0.55 + rand() * 0.3)
    const sweep = Math.PI * 2 * 1.12
    const n = 64
    const w1 = rand() * 6
    const w2 = rand() * 6
    const pts = []
    for (let i = 0; i <= n; i++) {
        const t = i / n
        const a = start + sweep * t
        const grow = 1 + 0.08 * t + 0.03 * Math.sin(a * 2 + w1) + 0.02 * Math.sin(a * 3 + w2)
        const x = Math.cos(a) * rx * 1.12 * grow
        const y = Math.sin(a) * ry * 1.35 * grow
        pts.push([cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)])
    }
    return d(pts)
}

// The same loop around something wide (an input field, a menu item): level, and nearly rectangular, because a tilted or
// round ellipse of that shape cuts through the text at its ends. `rx`, `ry` reach the box's edges; the line stays `pad` outside.
function band(cx, cy, rx, ry, pad, rand) {
    const start = -Math.PI * (0.55 + rand() * 0.3)
    const sweep = Math.PI * 2 * 1.08
    const n = 120
    const w1 = rand() * 6
    const round = (v) => Math.sign(v) * Math.abs(v) ** 0.25 // a superellipse (exponent 8)
    const pts = []
    for (let i = 0; i <= n; i++) {
        const t = i / n
        const a = start + sweep * t
        // Drifts outwards, so the overshoot does not retrace the start.
        const out = pad * (1 + 0.25 * t + 0.1 * Math.sin(a * 2 + w1))
        pts.push([cx + round(Math.cos(a)) * (rx + out), cy + round(Math.sin(a)) * (ry + out)])
    }
    return d(pts)
}

// A slightly bowed line with an open arrow head: returns the shaft and the head as separate path data.
function arrow([x1, y1], [x2, y2], rand) {
    const dx = x2 - x1
    const dy = y2 - y1
    const len = Math.hypot(dx, dy) || 1
    const bow = (rand() - 0.5) * 0.18 * len
    const mx = (x1 + x2) / 2 - (dy / len) * bow
    const my = (y1 + y2) / 2 + (dx / len) * bow
    const shaft = []
    for (let i = 0; i <= 20; i++) {
        const t = i / 20
        shaft.push([(1 - t) ** 2 * x1 + 2 * (1 - t) * t * mx + t * t * x2, (1 - t) ** 2 * y1 + 2 * (1 - t) * t * my + t * t * y2])
    }
    const ang = Math.atan2(y2 - my, x2 - mx)
    const head = 0.28 * len
    const wing = (s) => [x2 - head * Math.cos(ang + s * 0.5), y2 - head * Math.sin(ang + s * 0.5)]
    return { shaft: d(shaft), head: d([wing(1), [x2, y2], wing(-1)]) }
}

// The stage is laid out at the biggest zoom (S x the slide, so the image is rasterized at full size and stays sharp) and
// every frame only scales it DOWN: the overview starts at 1/S and the biggest zoom ends at exactly 1. Translation is in % of
// the stage and clamped so no edge of the screenshot is exposed.
const OVER = 1.002 // 0.2 % overscan, so sub-pixel rounding never leaves a hairline gap at an edge
function frame([cx, cy], zoom, S) {
    zoom *= OVER
    const tx = Math.min(0, Math.max(1 - zoom, 0.5 - cx * zoom))
    const ty = Math.min(0, Math.max(1 - zoom, 0.5 - cy * zoom))
    return `translate(${(tx / S) * 100}%, ${(ty / S) * 100}%) scale(${zoom / S})`
}

function init(root) {
    const viewport = root.querySelector(".ss-viewport")
    const slides = [...root.querySelectorAll(".ss-slide")]
    const dots = [...root.querySelectorAll(".ss-dot")]
    const prev = root.querySelector(".ss-prev")
    const next = root.querySelector(".ss-next")
    const timers = new WeakMap()
    let index = 0
    let started = false // has the first slide played yet?

    // Reset the slide and run its timeline; hold: only reset, play later.
    function play(slide, hold = false) {
        ;(timers.get(slide) || []).forEach(clearTimeout)
        const T = []
        const at = (ms, fn) => T.push(setTimeout(fn, ms))
        timers.set(slide, T)
        next?.classList.remove("ss-attention")

        const stage = slide.querySelector(".ss-stage")
        const [W, H] = slide.dataset.size.split(",").map(Number)
        const events = JSON.parse(slide.dataset.timeline || "[]")
        const S = Math.max(1, ...events.filter((e) => e.type === "view").map((e) => e.zoom))
        stage.style.width = S * 100 + "%"
        stage.style.transition = "none"
        stage.style.transform = `scale(${OVER / S})` // overview: starts zoomed out
        stage.querySelector("svg")?.remove()
        // Invite the reader on once everything has played (not past the last slide).
        const invite = () => next?.classList.toggle("ss-attention", !next.disabled)
        if (!events.length) {
            if (!hold) invite()
            return
        }

        const svg = document.createElementNS(NS, "svg")
        svg.setAttribute("viewBox", `0 0 ${W} ${H}`)
        const path = (data) => {
            const p = document.createElementNS(NS, "path")
            p.setAttribute("d", data)
            p.style.strokeWidth = 0.0032 * W
            svg.appendChild(p)
            return p
        }
        // Every drawing becomes a list of paths hidden by their dash offset until its event fires.
        const prepared = events.map((e) => {
            if (e.type === "circle") {
                const [x, y, w, h] = e.box
                const pad = 0.006
                const cx = (x + w / 2) * W
                const cy = (y + h / 2) * H
                const data =
                    w * W > 2.5 * h * H
                        ? band(cx, cy, (w * W) / 2, (h * H) / 2, 0.0032 * W, rng(e.seed)) // close: a field's label sits right above it
                        : loop(cx, cy, (w / 2 + pad) * W, (h * H) / 2 + 0.004 * W, rng(e.seed))
                return { e, paths: [path(data)] }
            }
            if (e.type === "arrow") {
                const a = arrow([e.from[0] * W, e.from[1] * H], [e.to[0] * W, e.to[1] * H], rng(e.seed))
                return { e, paths: [path(a.shaft), path(a.head)] }
            }
            if (e.type === "type") {
                // Overlay text fitted to the input's box: vertically centred, starting at the input's padding (its right one
                // for a right-to-left input).
                const t = document.createElementNS(NS, "text")
                const [x, y, w, h] = e.box
                t.setAttribute("x", (e.rtl ? x + w - e.inset : x + e.inset) * W)
                t.setAttribute("direction", e.rtl ? "rtl" : "ltr")
                t.setAttribute("y", (y + h / 2) * H)
                t.setAttribute("dominant-baseline", "central")
                t.setAttribute("fill", e.color)
                t.setAttribute("font-size", e.size * W)
                t.setAttribute("font-family", e.family)
                t.setAttribute("font-weight", e.weight)
                t.textContent = reduce ? e.text : ""
                svg.appendChild(t)
                return { e, paths: [], text: t }
            }
            return { e, paths: [] }
        })
        stage.appendChild(svg)
        // Overlay text that would run past its input (another font on this machine, a long value) shrinks to fit it.
        for (const { e, text } of prepared) {
            if (!text) continue
            const shown = text.textContent
            text.textContent = e.text
            const room = (e.box[2] - 2 * e.inset) * W
            const len = text.getComputedTextLength()
            if (len > room) text.setAttribute("font-size", (e.size * W * room) / len)
            text.textContent = shown
        }
        for (const { paths } of prepared)
            for (const p of paths) {
                const len = p.getTotalLength()
                p.style.strokeDasharray = len
                p.style.strokeDashoffset = reduce ? 0 : len
            }
        if (reduce || hold) {
            const last = events.filter((e) => e.type === "view").at(-1)
            if (reduce && last) stage.style.transform = frame(last.center, last.zoom, S)
            return
        }
        stage.getBoundingClientRect() // commit the hidden state before animating
        at(Math.max(...events.map((e) => e.at + e.duration)), invite)

        for (const { e, paths, text } of prepared) {
            if (text) {
                // Typewriter: one more character every duration / length ms.
                const n = [...e.text].length
                const chars = [...e.text]
                for (let i = 1; i <= n; i++) at(e.at + (e.duration * (i - 1)) / n, () => (text.textContent = chars.slice(0, i).join("")))
                continue
            }
            at(e.at, () => {
                if (e.type === "view") {
                    stage.style.transition = `transform ${e.duration}ms ${EASE_VIEW}`
                    stage.style.transform = frame(e.center, e.zoom, S)
                } else
                    for (const p of paths) {
                        p.style.transition = `stroke-dashoffset ${e.duration}ms ${EASE_DRAW}`
                        p.style.strokeDashoffset = 0
                    }
            })
        }
    }

    function go(i) {
        index = clamp(i, 0, slides.length - 1)
        slides.forEach((s, j) => {
            s.classList.toggle("ss-current", j === index)
            s.inert = j !== index
            if (Math.abs(j - index) <= 1) s.querySelector("img").loading = "eager"
        })
        dots.forEach((d, j) => (j === index ? d.setAttribute("aria-current", "true") : d.removeAttribute("aria-current")))
        if (prev) prev.disabled = index === 0
        if (next) next.disabled = index === slides.length - 1
        // Each slide plays when revealed; the others stop. The first one waits until the carousel is on screen.
        slides.forEach((s, j) => j !== index && (timers.get(s) || []).forEach(clearTimeout))
        play(slides[index], !started)
    }

    prev?.addEventListener("click", () => go(index - 1))
    next?.addEventListener("click", () => go(index + 1))
    dots.forEach((d, j) => d.addEventListener("click", () => go(j)))
    viewport.addEventListener("keydown", (e) => {
        if (e.key === "ArrowLeft") go(index - 1)
        else if (e.key === "ArrowRight") go(index + 1)
    })
    let startX = null
    viewport.addEventListener("touchstart", (e) => (startX = e.touches[0].clientX), { passive: true })
    viewport.addEventListener("touchend", (e) => {
        if (startX === null) return
        const dx = e.changedTouches[0].clientX - startX
        startX = null
        if (Math.abs(dx) > 50) go(index + (dx < 0 ? 1 : -1))
    })
    slides.forEach((s) => s.querySelector(".ss-replay")?.addEventListener("click", () => play(s)))
    // Set up (which lays out the drawings and fetches the next screenshot) only when the carousel is about to be seen.
    // Public pages scroll inside <main>, which must be the root for the margin to count.
    new IntersectionObserver((entries, io) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        go(index)
    }, { root: root.closest("main"), rootMargin: "100% 0px" }).observe(root)
    new IntersectionObserver((entries, io) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        started = true
        play(slides[index])
    }, { threshold: 0.5 }).observe(root)
}

window.initSlideshow = init // the client-rendered dashboard calls this for a carousel it has just mounted
document.querySelectorAll(".slideshow").forEach(init)
