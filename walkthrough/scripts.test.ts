import { expect, test } from "bun:test";
import { Glob } from "bun";
import { mediaHash } from "../src/media";
import { LANGS } from "../src/i18n/langs";
import { outFolder } from "./localize";
type Step = { id: string; only?: "desktop" | "mobile"; caption: string; url?: string; before?: { action: string; el: string }[]; action?: string; el?: string };
type Script = { id: string; title: string; steps: Step[] };

// run.ts executes on import, so only the script files are checked here (the browser run is `bun walkthrough/run.ts`).
test("every walkthrough script is well formed", async () => {
    const files = [...new Glob("*.yml").scanSync(`${import.meta.dir}/scripts`)];
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
        const s = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/scripts/${f}`).text()) as Script;
        expect(s.id).toBe(f.replace(/\.yml$/, ""));
        expect(s.title && s.steps.length).toBeTruthy();
        const ids = s.steps.map((x) => x.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const x of s.steps) {
            expect(x.caption).toBeTruthy();
            if (x.action) expect(x.el).toBeTruthy();
        }
    }
});

// A walkthrough of a dashboard topic starts on that topic: its tab is opened before the first screenshot.
test("a dashboard walkthrough opens its tab before the first screenshot", async () => {
    for (const f of new Glob("*.yml").scanSync(`${import.meta.dir}/scripts`)) {
        const [first] = (Bun.YAML.parse(await Bun.file(`${import.meta.dir}/scripts/${f}`).text()) as Script).steps;
        if (!first!.url?.endsWith("/dash")) continue;
        expect(first!.before?.some((a) => a.action === "click" && a.el.startsWith("nav a[data-tab="))).toBe(true);
    }
});

// Blog posts name a slide by its step's id.
test("every recording's slides carry their script's step ids, in every language", async () => {
    for (const f of new Glob("*.yml").scanSync(`${import.meta.dir}/scripts`)) {
        const script = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/scripts/${f}`).text()) as Script & { out?: string };
        for (const lang of LANGS) {
            // The phone's recording (not of a script with hand-taken screenshots) has its own steps: those not only for computers.
            for (const mobile of script.out ? [false] : [false, true]) {
                const data = (await Bun.file(`${import.meta.dir}/../${outFolder(script, lang, mobile)}/slideshow.json`).json()) as { slides: { id: string }[] };
                expect(data.slides.map((s) => s.id)).toEqual(script.steps.filter((s) => s.only !== (mobile ? "desktop" : "mobile")).map((s) => s.id));
            }
        }
    }
});

test("the generated walkthroughs referenced by the guide have their screenshots", async () => {
    for (const folder of ["walkthrough/add-contact", "walkthrough/add-template", "walkthrough/pair-device", "walkthrough/schedule", "walkthrough/mobile/add-contact", "walkthrough/mobile/add-template", "walkthrough/mobile/pair-device", "walkthrough/mobile/schedule", "tutorial/chatgpt"]) {
        const dir = `${import.meta.dir}/../public/${folder}`;
        const data = (await Bun.file(`${dir}/slideshow.json`).json()) as { slides: { image: string; timeline: { type: string }[] }[] };
        expect(data.slides.length).toBeGreaterThan(0);
        for (const s of data.slides) {
            // Named by its bytes: the server lets such a file be cached forever.
            expect(s.image).toBe(`${mediaHash(await Bun.file(`${dir}/${s.image}`).bytes())}.avif`);
            for (const e of s.timeline) expect(["view", "circle", "arrow", "type"]).toContain(e.type);
        }
    }
});
