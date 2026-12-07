// Fills the home page's GitHub badge with the star count; without one the badge stays as it is.
fetch("/github/stars")
    .then((res) => res.json())
    .then(({ stars }) => {
        if (typeof stars !== "number") return
        for (const el of document.querySelectorAll("[data-stars]")) {
            el.textContent = new Intl.NumberFormat(document.documentElement.lang, { notation: "compact" }).format(stars)
            el.hidden = false
        }
    })
    .catch(() => {})
