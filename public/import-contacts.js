// The Google import's picker (src/google-contacts.tsx): filter the list, tick the contacts, import only those.
// The rows live in the page (data-* attributes); they are sent in batches to /api/contacts, which validates them again.
(() => {
    // No permission yet: the button opens Google's consent in a new tab (like the login); that tab announces it and this page reloads.
    const allow = document.querySelector("[data-allow]");
    if (allow) {
        const channel = "BroadcastChannel" in window ? new BroadcastChannel("berta-auth") : null;
        if (channel) channel.onmessage = (e) => e.data?.type === "contacts-allowed" && e.data.status === "ok" && location.reload();
        document.getElementById("pick-google").addEventListener("click", (e) => {
            if (window.open("/login?contacts=1", "berta-import")) e.preventDefault(); // a blocked popup: the plain link
        });
        return;
    }
    const root = document.querySelector("[data-pick]");
    if (!root) return;
    const room = +root.dataset.room;
    const BATCH = 100;
    const $ = (id) => document.getElementById(id);
    const items = [...$("pick-list").children];
    const submit = $("pick-submit");
    const status = $("pick-status");
    const channel = "BroadcastChannel" in window ? new BroadcastChannel("berta-auth") : null;
    const fill = (tpl, v) => tpl.replace(/\{(\w+)\}/g, (_, k) => v[k]);
    const box = (li) => li.querySelector("input");
    const chosen = () => items.filter((li) => box(li).checked);

    const label = submit.textContent;
    const update = () => {
        const n = chosen().length;
        submit.textContent = n ? `${label} (${n})` : label;
        const over = Math.max(0, n - room);
        status.textContent = over ? fill(root.dataset.over, { room, over }) : fill(root.dataset.count, { n, room });
        status.classList.toggle("over", over > 0); // red: more than the contacts limit allows
        submit.disabled = n === 0 || over > 0;
        submit.title = over ? status.textContent : "";
    };

    $("pick-filter").addEventListener("input", (e) => {
        const q = e.target.value.trim().toLowerCase();
        let shown = 0;
        for (const li of items) {
            const match = !q || li.textContent.toLowerCase().includes(q);
            li.hidden = !match;
            if (match) shown++;
        }
        $("pick-empty").hidden = shown > 0;
    });
    $("pick-list").addEventListener("change", update);

    submit.addEventListener("click", async () => {
        const picked = chosen().map((li) => {
            const d = li.dataset;
            return { first_name: d.first, last_name: d.last, phone: d.phone, gender: d.gender === "" ? null : +d.gender };
        });
        submit.disabled = true;
        let created = 0;
        try {
            for (let i = 0; i < picked.length; i += BATCH) {
                const res = await fetch("/api/contacts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contacts: picked.slice(i, i + BATCH) }) });
                if (!res.ok) throw new Error(String(res.status));
                created += (await res.json()).created.length;
            }
        } catch {
            status.textContent = root.dataset.failed;
            submit.disabled = false;
            if (created) channel?.postMessage({ type: "contacts-imported", status: "ok", created, skipped: picked.length - created, found: 0, room });
            return;
        }
        channel?.postMessage({ type: "contacts-imported", status: "ok", created, skipped: picked.length - created, found: 0, room });
        root.querySelector("article").replaceChildren($("pick-done"));
        $("pick-done").hidden = false;
        setTimeout(() => (location.href = $("pick-done").querySelector("a").href), 1500); // back to the dashboard
    });

    update();
})();
