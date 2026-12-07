// Turns the elements a slide points at into the SlideShow timeline (see src/slideshow.tsx for the JSON format): for each
// target, zoom + pan to it, then draw its mark. Used by walkthrough/run.ts.
export type Box = [number, number, number, number]; // x, y, w, h as 0..1 fractions of the screenshot
export type Mark = "circle" | "arrow" | "none";
/** Text typed into an input as an overlay (the screenshot shows the empty input). `size`, `inset` are fractions of the screenshot width.
 * `box`: where the text goes when that is not the whole target (a textarea's first line). `rtl`: the input writes from the right,
 * and `inset` is from its right edge. */
export type Typing = { text: string; size: number; color: string; family: string; weight: string; inset: number; box?: Box; rtl?: boolean };
export type Target = { box: Box; mark: Mark; typing?: Typing };

export type TimelineEvent =
    | { type: "view"; at: number; duration: number; center: [number, number]; zoom: number }
    | { type: "circle"; at: number; duration: number; box: Box; seed: number }
    | { type: "type"; at: number; duration: number; box: Box; text: string; size: number; color: string; family: string; weight: string; inset: number; rtl?: boolean }
    | { type: "arrow"; at: number; duration: number; from: [number, number]; to: [number, number]; seed: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** Zoom level that frames one target (1 = the whole screenshot fits the slide). */
export const zoomFor = ([, , w]: Box, mark: Mark) => round(clamp(mark === "none" ? 0.8 / w : 0.45 / (w + 0.012), 1.5, 2.4));

export const VIEW_MS = 1400;
export const DRAW_MS = 800;
export const CHAR_MS = 70; // typewriter speed

/** `rtl`: the screenshot is of a right-to-left page, so arrows come from the right. */
export const plan = (targets: Target[], seed = 1, rtl = false): TimelineEvent[] => {
    const events: TimelineEvent[] = [];
    let t = 300;
    targets.forEach(({ box, mark, typing }, i) => {
        const [x, y, w, h] = box;
        const center: [number, number] = [round(x + w / 2), round(y + h / 2)];
        events.push({ type: "view", at: t, duration: VIEW_MS, center, zoom: zoomFor(box, mark) });
        t += VIEW_MS + 200; // the zoom, then a beat before drawing
        if (mark === "circle") {
            events.push({ type: "circle", at: t, duration: DRAW_MS, box, seed: seed * 7 + i });
            t += DRAW_MS + 350;
        } else if (mark === "arrow") {
            // From up and to the side where reading starts, to the target's corner there.
            const [corner, away] = rtl ? [x + w, x + w + 0.09] : [x, x - 0.09];
            events.push({ type: "arrow", at: t, duration: DRAW_MS, from: [round(clamp(away, 0.01, 0.99)), round(clamp(y - 0.1, 0.01, 0.99))], to: [round(corner), round(y)], seed: seed * 7 + i });
            t += DRAW_MS + 350;
        }
        if (typing) {
            const duration = Math.max(400, typing.text.length * CHAR_MS);
            events.push({ type: "type", at: t, duration, ...typing, box: typing.box ?? box });
            t += duration + 350;
        }
    });
    return events;
};
