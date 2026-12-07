import { ChevronLeft, ChevronRight, RotateCcw } from "lucide";
import { Icon } from "./icons";
import { captionText, RichText, type Text } from "./rich-text";
import type { TimelineEvent } from "../walkthrough/plan";
import type { Lang } from "./i18n";
import { langs } from "./i18n/langs";

/** What a SlideShow shows. Written by walkthrough/run.ts; the component does not interpret it. */
export type SlideshowData = {
    title: string;
    slides: {
        /** The script's step id: how a blog post names this slide. */
        id: string;
        /** Screenshot file, relative to the `base` the component is given (the folder of the .json). */
        image: string;
        width: number;
        height: number;
        alt: string;
        caption: Text;
        /** Timed events played when the slide is revealed (format in public/slideshow.js); empty = a still image. */
        timeline: TimelineEvent[];
    }[];
};

type Slide = SlideshowData["slides"][number];

/** A slideshow.json as walkthrough/run.ts writes it: its captions (`<b>`, `<code>`) turned into marks. */
export const recordedSlideshow = (json: unknown): SlideshowData => {
    const data = json as SlideshowData;
    return { ...data, slides: data.slides.map((s) => ({ ...s, caption: typeof s.caption === "string" ? captionText(s.caption) : s.caption })) };
};

/** A slide's screenshot: the stage public/slideshow.js draws on, and the replay button when there is something to play. */
const ShotImage = ({ slide: s, base, lang }: { slide: Slide; base: string; lang: Lang }) => (
    <div class="ss-shot" style={`aspect-ratio:${s.width}/${s.height}`}>
        <div class="ss-stage">
            <img src={base + s.image} width={s.width} height={s.height} alt={s.alt} loading="lazy" decoding="async" />
        </div>
        {s.timeline.length > 0 && (
            <button type="button" class="ss-replay" aria-label={langs[lang].slideshow.replay}>
                <Icon icon={RotateCcw} />
            </button>
        )}
    </div>
);

/** One slide on its own, for a page that tells the steps itself: it plays when scrolled into view and can be replayed. */
export const Shot = ({ slide, base, lang = "en" }: { slide: Slide; base: string; lang?: Lang }) => (
    <div class="slideshow ss-single">
        <div class="ss-viewport">
            <div class="ss-track">
                <div class="ss-slide ss-current" data-size={`${slide.width},${slide.height}`} data-timeline={JSON.stringify(slide.timeline)}>
                    <ShotImage slide={slide} base={base} lang={lang} />
                </div>
            </div>
        </div>
    </div>
);

/**
 * Reusable, content-agnostic carousel: it renders what the JSON lists and public/slideshow.js plays each slide's timeline
 * (zoom/pan and hand-drawn marks). Server-rendered; the script (loaded once per page) adds the arrows, dots, keyboard and swipe.
 */
export const Slideshow = ({ data, base = "", lang = "en" }: { data: SlideshowData; base?: string; lang?: Lang }) => {
    const n = data.slides.length;
    const t = langs[lang].slideshow;
    return (
        <section class="slideshow" aria-roledescription="carousel" aria-label={data.title}>
            <div class="ss-viewport" tabindex={0}>
                <div class="ss-track">
                    {data.slides.map((s, i) => (
                        <div
                            class={i === 0 ? "ss-slide ss-current" : "ss-slide"}
                            role="group"
                            aria-roledescription="slide"
                            aria-label={t.position(i + 1, n)}
                            data-size={`${s.width},${s.height}`}
                            data-timeline={JSON.stringify(s.timeline)}
                        >
                            <ShotImage slide={s} base={base} lang={lang} />
                            <p class="ss-caption">
                                <span class="ss-n">{i + 1}</span>
                                <RichText text={s.caption} />
                            </p>
                        </div>
                    ))}
                </div>
            </div>
            <button type="button" class="ss-arrow ss-prev" aria-label={t.previous} disabled><Icon icon={ChevronLeft} size={24} /></button>
            <button type="button" class="ss-arrow ss-next" aria-label={t.next}><Icon icon={ChevronRight} size={24} /></button>
            <div class="ss-dots">
                {data.slides.map((s, i) => (
                    <button type="button" class="ss-dot" aria-label={t.step(i + 1)} aria-current={i === 0 ? "true" : undefined}></button>
                ))}
            </div>
        </section>
    );
};
