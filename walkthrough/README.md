# Walkthroughs

Auto-generated, annotated screenshot slideshows for the in-app guides. Three parts:

- **Script** (`walkthrough/scripts/<id>.yml`): the instructions for Playwright.
- **Engine** (`walkthrough/run.ts`, with `walkthrough/plan.ts`): runs a script and writes one folder.
- **SlideShow** (`src/slideshow.tsx` + `public/slideshow.js`): a content-agnostic component that renders a `slideshow.json`.

    bun walkthrough/run.ts walkthrough/scripts/add-contact.yml [out-dir] [--lang he]

The engine starts a throwaway PostgreSQL and the dev server (`walkthrough/server.ts`: uploaded images stay in memory, never in the bucket) on random ports, logs in with a dummy
signed `session` cookie (no Google), drives headless Chrome with Playwright (`/usr/bin/google-chrome`, or `CHROME_PATH`),
takes a screenshot per step and measures the target elements. It writes **one folder**, `public/walkthrough/<id>/` (served
at `/walkthrough/<id>/`, committed): `<hash>.avif` images (named by their bytes like user images, so browsers cache them forever) and `slideshow.json`. Only the first run of a script needs a Chrome binary.

## Languages

A script is written in English and describes the steps once. `walkthrough/i18n/<lang>.yml` holds another language's words:
each script's title and captions (by step id), and the sample text typed into the dashboard (English text → the
language's), optionally with a sample phone number and time zone of that market (`phone`, `timezone`). With `--lang <lang>` the engine runs the dashboard in that language and writes
`public/walkthrough/<lang>/<id>/` (`public/tutorial/<lang>/chatgpt/`); a missing or unused translation fails the run and
the tests. So in scripts, dashboard URLs are `/{lang}/dash`, and selectors never use translated text (use `name`, classes,
`data-*`). Text on hand-taken screenshots (and typed over them) and the OAuth consent page stay English. Pages pick their
slideshow in `src/walkthroughs.ts`: a new language adds its imports there. Its first run copies the English folders as
placeholders (the dev server needs every file), so run **every** script for it. Right-to-left is handled by the engine
(typed text and arrows). **After changing a script or the UI, rerun it for every language.**

## Phones

`--mobile` records the script on a phone (390x844, touch, so the dashboard has its phone layout and pairs by link code) into `public/walkthrough/mobile/[<lang>/]<id>/`. A step with `only: desktop` or `only: mobile` belongs to one recording (pairing: the computer scans a QR code, the phone types a number and a link code; the worker's answers are made by the engine). Scripts with hand-taken screenshots (chatgpt) are computer only. The guide puts both recordings in the page and the stylesheet shows the phone's to phones (`.for-computer` / `.for-phone`, the `PHONE_QUERY` of `src/client/onboarding-api.ts`); blog posts and videos use the computer's. **After a UI change rerun every script in every language, with and without `--mobile`.**

## In blog posts

A post (`docs/blog-migration.md`) names a walkthrough in its `post.json` and a slide by its step `id`. Publishing copies
the pictures and the slideshow into the post, so a new walkthrough needs no release, and a re-recorded one reaches a post
only when it is published again (a pulled folder holds its own copy under `walkthroughs/`: delete it to take the new
recording). Renaming a step's `id` means editing the posts that name it.

## Video


    bun walkthrough/video.tsx tutorial/chatgpt walkthrough/out/chatgpt.mp4 [assets/spring.in.my.step.mp3] [--feed]

Records a slideshow folder under `public/` as a 1920x1080 MP4, or with `--feed` a 1080x1350 (4:5) one for LinkedIn or Facebook posts (silent, or with the given background music, cut and faded out to its length) with its captions, in the language of the folder (`walkthrough/he/schedule`) (system Chrome and `ffmpeg`):
the real player, advanced when each slide is done, then a closing card. The video is not committed.

An output ending in `.pdf` writes the same thing as a document, for a LinkedIn post that shows slides to swipe: one
page per slide, as it looks when its animation is over, then the closing card (silent, no `ffmpeg`):

    bun walkthrough/video.tsx tutorial/chatgpt walkthrough/out/chatgpt.pdf --feed

## Animations

The Claude Code guide and video use drawn mock-ups instead of screenshots (`src/animations`, words in `src/i18n`
`animations`, motion in `public/animation.css`). The guide ({animation:<name>}) and blog posts
(`{"type": "animation", "name": <name>}`) show `connect`, `pair-code`, `pair-qr` and `schedule`.
Each part has its own video, opened by the story's name and the part's number and closed by the outro (below):

    bun walkthrough/animation-video.tsx connect|pair-code|pair-qr|schedule walkthrough/out/claude-code.mp4 [assets/spring.in.my.step.mp3] [--feed] [--lang he]

1920x1080 for YouTube, `--feed` 1080x1350 for Facebook and LinkedIn. Each lasts 30 seconds with the outro (`--speed` sets how much faster than on the site it plays instead);
`--at 3,12 <folder>` saves stills of the part instead.

Emoji are drawn with Google's Noto Color Emoji in its vector (COLRv1) build, which stays sharp at any size. Fetch it once (not committed, SIL Open Font License):

    curl -fLo assets/Noto-COLRv1.ttf https://raw.githubusercontent.com/googlefonts/noto-emoji/v2.047/fonts/Noto-COLRv1.ttf

## Link pictures

The picture shared links show (Open Graph, 1200×630, committed), one per language: the logo, berta.co and the home page's
headline. Blog posts bring their own. Run it again after changing the logo or the headline:

    bun walkthrough/og.tsx

## Script (.yml)

`id` (the file name), `title`, optional `viewport`, `device` (the phone number of a paired device the account starts with: the dashboard tabs other than Setup are locked without one), `out` (folder to write, default `public/walkthrough/<id>`), and `steps`. A step has `id`, `caption` (may use `<b>`, `<code>`)
and optionally: `alt`; `url` (opened first); `wait` (selector to wait for); `before` (a list of actions done before the screenshot, e.g. open a tab, or `scroll` to centre an element); `targets` (selectors, or `{ el, mark }` with `mark`
= `circle` (default) | `arrow` | `none` = zoom only; `type: "text"` adds a typewriter overlay: the text is drawn over the input in its own font and size, the screenshot shows the input empty, without its placeholder, and the engine then really types it so the following steps show it; in a textarea it is drawn on the first line, so keep it to one line); and an `action` (`click` | `type` | `select` | `upload`, whose `value` is a file in the repository) on `el` (with `value`)
performed *after* the screenshot, so the next step shows its result. A `before` action can also be `pair` (the
open pairing dialog's device is paired with the number `value` once `el` shows). There is no worker: the pairing dialog gets a fake QR code, and a step with
`paired: "<phone number>"` pairs that device before its screenshot. A dashboard walkthrough's first screenshot shows the tab of its topic selected: open it in the
first step's `before`.

A step can also be a hand-taken picture of another product: `screenshot` (a PNG in the repository, exactly the viewport at 2x) with
`targets` of `{ name, box: [x, y, w, h], mark, type }` (0..1 fractions); no browser is used for it. `type` paints over
the text the picture has in that input and types it on the slide, in the step's `font` (`size`, `inset` in CSS pixels, `color`,
`family`, `weight`). `consent: <app name>` opens berta's
OAuth consent page for an app of that name.
`scripts/chatgpt.yml` uses them; its screenshots are described in `assets/chatgpt/README.md`.

## slideshow.json

    { "title": "...", "slides": [ { "id": "<step id>", "image": "<hash>.avif", "width": 2560, "height": 1600, "alt": "...", "caption": "<b>..</b>",
        "timeline": [ { "type": "view", "at": 300, "duration": 1400, "center": [0.1, 0.2], "zoom": 2.4 },
                      { "type": "circle", "at": 1900, "duration": 800, "box": [x, y, w, h], "seed": 3 },
                      { "type": "type", "at": 1900, "duration": 420, "box": [x, y, w, h], "text": "Dana", "size": 0.0125, "color": "rgb(13, 13, 13)", "family": "...", "weight": "400", "inset": 0.0125 },
                      { "type": "arrow", "at": 1900, "duration": 800, "from": [x, y], "to": [x, y], "seed": 3 } ] } ] }

Coordinates are 0..1 fractions of the screenshot, times are ms from when the slide is revealed. The engine derives the
timeline from the targets (`plan.ts`: zoom to each target, then draw its mark); the component only plays it. Render with
`<Slideshow data={json} base="/walkthrough/<id>/" />` and load `/slideshow.js` once per page.

## Outro

The card that closes every video (not committed, silent: a video's music runs over it):

    bun walkthrough/outro.tsx walkthrough/out/outro.mp4 [--feed] [--lang he]
