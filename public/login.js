// Popup login, shared by every gated page's logged-out version (and by the /login "done" page).
//  - [data-login] links (LoginButton) open the Google login in a new tab; the page keeps its place.
//  - The "done" page (data-login-done) announces the login on a BroadcastChannel and closes itself.
//  - Every other page that loads this script reloads when a login is announced.
(() => {
    const channel = "BroadcastChannel" in window ? new BroadcastChannel("berta-auth") : null;

    // "Import from Google" finished in this tab: tell the dashboard tab and close.
    const imported = document.querySelector("[data-contacts-done]");
    if (imported) {
        const d = imported.dataset;
        channel?.postMessage({ type: "contacts-imported", status: d.status, created: +d.created, skipped: +d.skipped, found: +d.found, room: +d.room });
        setTimeout(() => window.close(), 150);
        return;
    }

    if (document.querySelector("[data-login-done]")) {
        channel?.postMessage({ type: "logged-in" });
        // Closes only tabs opened by script; otherwise the page keeps its "you can close this tab" text.
        setTimeout(() => window.close(), 150);
        return;
    }

    if (channel) {
        channel.onmessage = (e) => {
            if (e.data?.type === "logged-in") location.reload();
        };
    }

    document.addEventListener("click", (e) => {
        const link = e.target instanceof Element ? e.target.closest("[data-login]") : null;
        if (!link) return;
        // A blocked popup returns null: the link then works as a normal same-tab login.
        if (window.open("/login?popup=1", "berta-login")) e.preventDefault();
    });
})();
