// The animated mock-ups (src/animations) move by CSS alone; this only holds each one until it is in view, from its
// start, pauses it when scrolled away, and replays it. With reduced motion nothing moves until the button is pressed.
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
for (const figure of document.querySelectorAll("figure.an")) {
    const restart = () => {
        const stage = figure.querySelector(".an-stage")
        stage.replaceWith(stage.cloneNode(true))
    }
    let started = false
    figure.classList.add("an-paused")
    new IntersectionObserver(([entry]) => {
        if (reduced && !started) return
        if (entry.isIntersecting && !started) {
            started = true
            restart()
        }
        figure.classList.toggle("an-paused", !entry.isIntersecting)
    }, { threshold: 0.5 }).observe(figure)
    figure.querySelector(".an-replay").addEventListener("click", () => {
        started = true
        restart()
        figure.classList.remove("an-paused")
    })
}
