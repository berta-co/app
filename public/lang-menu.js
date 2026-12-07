// Close the language dropdown when clicking elsewhere or pressing Escape.
const close = (e) => {
    for (const d of document.querySelectorAll("details.lang-menu[open]")) if (!e || !d.contains(e.target)) d.open = false;
};
document.addEventListener("click", close);
document.addEventListener("keydown", (e) => e.key === "Escape" && close());
