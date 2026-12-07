// The copy boxes of the guide. A button shows its data-done (or data-failed) text for a moment.
for (const btn of document.querySelectorAll(".snippet button")) {
    const label = btn.textContent // the translated "Copy"; data-done / data-failed hold the other two
    const code = btn.parentElement.querySelector("code")
    let timer
    btn.addEventListener("click", async () => {
        let ok = true
        try {
            await navigator.clipboard.writeText(code.textContent)
        } catch {
            getSelection().selectAllChildren(code)
            ok = document.execCommand("copy")
        }
        clearTimeout(timer)
        btn.textContent = (ok ? btn.dataset.done : btn.dataset.failed) ?? ""
        btn.classList.toggle("copied", ok)
        timer = setTimeout(() => {
            btn.textContent = label
            btn.classList.remove("copied")
        }, 2000)
    })
}
