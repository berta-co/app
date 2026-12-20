// The funnel of /admin (src/admin.tsx): the sources flow into the steps, and the emails of each step lead back to the start.
// The rows (src/admin-stats.ts) are in the drawing's data-funnel attribute; only numbers from them reach the markup.
{
    const svg = document.getElementById("funnel")
    const rows = JSON.parse(svg.dataset.funnel)
    // [Source (src/funnel.ts), name, color]
    const SOURCES = [[1, "Emails", "#e87ba4"], [2, "Ads", "#2a78d6"], [3, "Search", "#008300"], [4, "Referrals", "#eda100"], [5, "Social", "#1baf7a"], [6, "Direct", "#eb6834"]]
    const STAGES = [["Visited", "#bcd6ee"], ["Clicked sign in", "#b4e0d8"], ["Signed up", "#c5e29a"], ["Paired a phone", "#8fbf66"], ["Created a template", "#f0e08a"], ["Created a schedule", "#f6d183"], ["First message sent", "#f3ad77"], ["Bought", "#ee8682"]]
    // [step the emails leave from, which emails], in the order of each row's `mail`
    const MAIL = [[2, "welcome, invite, questions, pair"], [3, "test, contacts, schedule, logged out"], [5, "connect an app"], [6, "referral, survey, credits"]]
    const num = (n) => n.toLocaleString("en")
    const sum = (list, of) => list.reduce((t, r) => t + of(r), 0)
    let src = null

    function draw() {
        const chosen = src === null ? rows : rows.filter((r) => r.source === src)
        const v = STAGES.map((_, i) => sum(chosen, (r) => r.steps[i]))
        const visits = SOURCES.map(([id]) => sum(rows.filter((r) => r.source === id), (r) => r.steps[0]))
        const total = sum(visits, (n) => n)
        const cx = 420, top = 120, h = 56, full = 800
        const counting = svg.dataset.counting === "yes"
        // A step is as wide as the largest from it on (so the shape stays a funnel), and leaves room for the email paths.
        const most = Math.max(1, ...v)
        const W = v.map((_, i) => Math.min(i < 2 ? full : 500, 220 + (full - 220) * Math.sqrt(Math.max(...v.slice(i)) / most)))
        let at = cx - full / 2
        let out = `<defs><marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z" class="tip"/></marker></defs>`
        out += `<g class="src ${src === null ? "on" : ""}" data-source="all" tabindex="0" role="button" aria-pressed="${src === null}"><rect class="box" x="20" y="-92" width="800" height="32" rx="8"/><text x="420" y="-70" text-anchor="middle" font-size="15" font-weight="600">All sources · ${num(total)}</text></g>`
        SOURCES.forEach(([id, name, hue], i) => {
            const bw = 128, x = 20 + i * (bw + 6.4), w = total ? (full * visits[i]) / total : 0
            if (w > 0) out += `<path class="flow ${src === null || src === id ? "" : "off"}" fill="${hue}" d="M${x} 53 H${x + bw} C${x + bw} 88 ${at + w} 84 ${at + w} ${top - 3} H${at} C${at} 84 ${x} 88 ${x} 53Z"/>`
            out += `<g class="src ${src === id ? "on" : ""}" data-source="${id}" tabindex="0" role="button" aria-pressed="${src === id}" aria-label="${name}: ${num(visits[i])} visitors"><rect class="box" x="${x}" y="2" width="${bw}" height="44" rx="8"/><rect x="${x}" y="48" width="${bw}" height="5" fill="${hue}"/><text x="${x + bw / 2}" y="19" text-anchor="middle" font-size="13">${name}</text><text x="${x + bw / 2}" y="39" text-anchor="middle" font-size="17" font-weight="600">${num(visits[i])}</text></g>`
            at += w
        })
        STAGES.forEach(([name, color], i) => {
            const y = top + i * h, a = W[i] / 2, b = (i < 7 ? W[i + 1] : W[i] * 0.96) / 2
            out += `<path fill="${color}" d="M${cx - a} ${y} H${cx + a} Q${cx + (a + b) / 2 - (a - b) * 0.14} ${y + h / 2} ${cx + b} ${y + h} H${cx - b} Q${cx - (a + b) / 2 + (a - b) * 0.14} ${y + h / 2} ${cx - a} ${y}Z"/>`
            out += `<text class="step" x="${cx}" y="${y + h / 2 + 5}" text-anchor="middle" font-size="16">${name}: ${i < 2 && !counting ? "not counted yet" : num(v[i])}</text>`
        })
        // Lower steps take the outer lanes, so no two lines cross.
        MAIL.forEach(([step, names], k) => {
            const sent = sum(chosen, (r) => r.mail[k][0]), clicked = sum(chosen, (r) => r.mail[k][1])
            const ctr = sent ? Math.round((100 * clicked) / sent) : 0
            const y = top + step * h + h / 2, a = W[step] / 2, b = W[step + 1] / 2
            const edge = cx - (a + b) / 2 + (a - b) * 0.07, lane = -40 - k * 16, up = -16 - k * 12, into = 42 + k * 22, r = 10
            const width = 2.5 + (total ? Math.min(6, (30 * clicked) / total) : 0)
            out += `<g class="back"><title>${STAGES[step][0]}: ${num(sent)} emails sent (${names}), ${num(clicked)} clicked</title><path stroke-width="${width}" marker-end="url(#tip)" d="M${edge} ${y} H${lane + r} Q${lane} ${y} ${lane} ${y - r} V${up + r} Q${lane} ${up} ${lane + r} ${up} H${into - r} Q${into} ${up} ${into} ${up + r} V0"/><text x="${lane + 12}" y="${y - 8}">${sent ? `<tspan font-weight="600">${ctr}% CTR</tspan> · ${num(clicked)} of ${num(sent)}` : "no emails yet"}</text><text class="sub" x="${lane + 12}" y="${y + 18}">${names}</text></g>`
        })
        svg.innerHTML = out
    }

    const pick = (value) => {
        const next = value === "all" ? null : Number(value)
        src = src === next ? null : next
        draw()
    }
    // A click anywhere but on a source, or Esc, goes back to all sources.
    document.addEventListener("click", (e) => {
        const g = e.target.closest(".src")
        if (g) pick(g.dataset.source)
        else if (src !== null) pick("all")
    })
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && src !== null) return pick("all")
        const g = e.target.closest?.(".src")
        if (!g || (e.key !== "Enter" && e.key !== " ")) return
        e.preventDefault()
        pick(g.dataset.source)
        svg.querySelector(`[data-source="${g.dataset.source}"]`).focus()
    })
    draw()
}
