# Slideguide: standalone package for annotated screenshot guides (design)

Working name `slideguide` (placeholder, to be decided before the first publish).

## Intent and why

Berta's guides are annotated screenshot slideshows: a picture, a caption, and an animated timeline
(zoom to a spot, circle it, draw an arrow, type text). Today the player (`src/slideshow.tsx`,
`public/slideshow.js`), the timeline planner (`walkthrough/plan.ts`) and the video/PDF export live inside
Berta and are fed by Berta's own Playwright recorder.

Extract the **presentation** into its own open-source package so that:

- other projects can use it (the owner's future projects, and anyone else);
- it can bring traffic to berta.co (README, npm page, a credit line on the project site);
- an ecosystem of extra actions can grow around it.

The package does not know how screenshots are made or what they show. Its input is images plus a `.yml`;
most likely a coding agent writes both. Berta's recorder stays in Berta and becomes one producer of the
format. Other producers (an editor UI, other recorders) can emit the same format.

## Goals

1. A stable, validated **schema** for the `.yml` input and the compiled output.
2. An **open set of actions**: a few built in (zoom, circle, arrow, type), and anyone can register more.
3. A **CLI**: live preview while editing the `.yml`, validate, build.
4. A **React component** and a **plain `.js`** build target.
5. A **coding-agent skill** that writes the `.yml` for a set of screenshots and runs the CLI.
6. Berta ends up consuming the package instead of its own copy.

## Non-goals

- No screenshot capture, browser automation or Playwright dependency.
- No content: no captions, translations or sample data belong to the package. (Caption text is the
  author's; the package only renders it.)
- No visual editor and no click-to-pick tool for target positions. Authors type fractions by hand.
- No video/PDF export in v1 (it needs Chrome and ffmpeg). Berta keeps `walkthrough/video.tsx` for now.

## Anti-goals

- A format only one tool can write. A good `.yml` must be easy for an agent to produce without
  seeing the code.
- Heavy installs for React users: the React build must not pull in dev-server or build tooling.

## Constraints

- Bun and TypeScript. Zod for the schema (JSON Schema is generated from it for editor autocomplete).
- The player core is vanilla DOM (Berta uses `hono/jsx`, not React); the React component is a thin
  wrapper around it.
- Coordinates are fractions 0..1 of the image; times are milliseconds from when a slide is revealed
  (as in Berta's `slideshow.json` today).
- No new cookie, storage or tracker in the player. Any credit link is optional and off by default.
- The repository this design lives in is public: no business notes here.

## Approaches considered

1. **One sibling repo, one package with subpath exports** (`/schema`, `/player`, `/react`, a `bin`). One
   version, one publish. **Chosen** (recommended; the owner agreed once the scope became presentation only).
2. A monorepo of several packages. Cleaner versioning, more publishing work before anything runs.
   Revisit if the ecosystem grows.
3. A `packages/` folder inside berta.co. Easiest dogfooding, but mixes history and issues; harder to treat as its own project.

Target positions: hand-typed fractions (**chosen**) over a click-to-pick tool in `dev` or named regions.

## Design

### Input

A folder with images and one `.yml`:

```yaml
title: Add a contact
slides:
  - image: fill.png
    caption: Fill in the <b>name</b>, then click <b>Add</b>.
    alt: optional, defaults to the caption without markup
    steps:
      - circle: { box: [0.01, 0.19, 0.18, 0.05] }
      - type:   { box: [0.25, 0.39, 0.17, 0.05], text: Dana }
      - arrow:  { from: [0.76, 0.29], to: [0.85, 0.39] }
```

Each step is a one-key object: the key names the action, the value is its parameters. Timing is derived
(zoom to each target, then draw its mark), as `plan.ts` does today; a step may override `at`/`duration`.

### Actions (the extension point)

An action is an object with: a `name`, a zod `params` schema, a `plan(params, context)` that returns timeline
events, and, for the player, a renderer per event type it introduces. Built in: `zoom`, `circle`, `arrow`,
`type`. Users register more in a config file (`slideguide.config.ts`) or from an npm package, which the
CLI and the build load. The compiled output is a `slideshow.json` (the existing shape), so the player only
needs events and renderers, not the `.yml` or the planner.

### Packages exports

- `/schema`: zod schemas and types for the `.yml`, the compiled slideshow and an action definition; JSON Schema file.
- `/player`: `mount(element, slideshow, options)`; returns a controller (play, next, previous, destroy).
- `/react`: `<Guide slideshow={...} />` wrapping the player.
- `bin`: `slideguide dev|validate|build`.

### CLI

- `dev <folder>`: serves a preview and reloads when the `.yml` or an image changes; shows validation
  errors in the page, with the line of the problem.
- `validate <folder>`: checks the `.yml` and that every image exists; non-zero exit on failure.
- `build <folder> --target react|js --out <dir>`: compiles. `react` writes a component plus hashed, optimized
  assets (AVIF/WebP optional). `js` writes one script that mounts into an element and loads its assets
  by relative URL (images are not inlined by default).

### Skill

One skill file that explains the format, the coordinate system and the `dev`/`validate`/`build` loop, so an
agent can: take a list of screenshots, propose captions and boxes, run `validate`, and open `dev`.

### Berta migration (later, separate work)

Berta's `walkthrough/run.ts` emits the package's `.yml` and images instead of its own timeline; its
`src/slideshow.tsx` and `public/slideshow.js` are replaced by the package. Not part of the first build steps.

## Build order

1. Scaffold the folder and a first schema (slides, steps, the four built-in actions) with tests.
2. Move the planner and player core into the package; a fixture folder renders the same as Berta's today.
3. CLI `validate`, then `dev` with live reload.
4. `build --target js`, then `--target react`.
5. Action registration (config file, an example plugin).
6. The skill and README.
7. Berta consumes the package.

## Left to the builder

Package name; directory layout inside the repo; how the dev server watches and reloads; the exact config
file format for registering actions; image optimization details; the license (default MIT unless the
owner says otherwise); whether the first publish waits for step 7.

## Calls made without the owner's confirmation

- Name `slideguide` is a placeholder.
- Video/PDF export is out of v1.
- `js` target references images by URL rather than inlining them.
- MIT license.
