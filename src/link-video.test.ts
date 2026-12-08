import { expect, test } from "bun:test";
import app from "./app";

test("the guide links to WhatsApp's linking video in a new tab, without embedding it", async () => {
    for (const lang of ["en", "he", "es", "pt"]) {
        const html = await (await app.request(`/${lang}/guide`)).text();
        expect(html).toMatch(/<a [^>]*href="https:\/\/www\.youtube\.com\/watch\?v=2PzIAa3M8rM" target="_blank" rel="noopener"/);
        expect(html).not.toContain("<iframe");
        expect(html).not.toContain("{video}");
    }
});
