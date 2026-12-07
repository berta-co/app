// Guide page: the table of contents highlights the section being read, and the address bar follows it,
// so a copied URL opens the same place.
const main = document.querySelector("main.doc") // public pages scroll inside <main>, not the window (styles.css)
const headings = [...main.querySelectorAll("h2[id]")]
const links = [...main.querySelectorAll(".guide-toc a")]
const target = () => headings.find((h) => "#" + h.id === location.hash)
// The section asked for by a link or the URL; it wins at the bottom of the page until the reader scrolls themselves.
let chosen = target()
let queued = false
// The section at the top of the window; at the very bottom the last one, which may be too short to ever reach the top.
function reading() {
    const view = main.getBoundingClientRect()
    if (main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 2) {
        const top = chosen?.getBoundingClientRect().top
        return top >= view.top - 1 && top < view.bottom ? chosen : headings.at(-1)
    }
    return headings.findLast((h) => h.getBoundingClientRect().top <= view.top + 80)
}
// Above the first section (the intro) the first entry is highlighted.
function highlight(section = headings[0]) {
    for (const a of links) {
        if (a.hash === "#" + section.id) a.setAttribute("aria-current", "location")
        else a.removeAttribute("aria-current")
    }
}
function sync() {
    queued = false
    const current = reading()
    highlight(current)
    const hash = current ? "#" + current.id : ""
    // Replace, not push: Back leaves the guide instead of walking back through its sections.
    if (hash !== location.hash) history.replaceState(history.state, "", location.pathname + location.search + hash)
}
function schedule() {
    if (queued) return
    queued = true
    requestAnimationFrame(sync)
}
function choose(section) {
    chosen = section
    if (section) highlight(section)
    schedule()
}
main.addEventListener("scroll", schedule, { passive: true })
for (const type of ["wheel", "touchstart", "keydown", "pointerdown"])
    addEventListener(
        type,
        // pointerdown only counts on <main> itself: its scrollbar.
        (e) => (type !== "pointerdown" || e.target === main) && (chosen = undefined),
        { passive: true },
    )
// A click covers the link to the section already in the URL, which fires no hashchange.
main.addEventListener("click", (e) => {
    const hash = e.target.closest('a[href^="#"]')?.hash
    if (hash) choose(headings.find((h) => "#" + h.id === hash))
})
addEventListener("hashchange", () => choose(target()))
// A browser only jumps to the URL's section on a fresh visit: on reload and Back it restores the window's scroll position
// instead, and this page scrolls inside <main>. So jump here.
if (chosen) main.scrollTop += chosen.getBoundingClientRect().top - main.getBoundingClientRect().top
// On load only highlight, so the hash stays as it came. After the first paint: asking for positions earlier makes the
// browser lay out the whole page inside this script.
requestAnimationFrame(() => setTimeout(() => highlight(chosen ?? reading())))
