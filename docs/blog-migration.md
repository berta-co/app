# Blog migration: from the repository to the database

**Status: approved 2026-11-28 and built. Not yet live: see "Moving the two posts", steps 3 and 4.**

## Intent

Publish a new post, or change an existing one, without releasing the app. Posts move to PostgreSQL, their pictures to
R2. Posts stay as rich as today's, including animated walkthrough steps.

## Today

- A post is one `.tsx` file in `src/blog/`, with a body per language. The type check requires every language.
- Bodies use plain HTML elements (headings, lists, tables, links), a few local components (example prompts, a
  comparison table, external links, a button), numbers read from `src/limits.ts` (free credits, limits, prices), and
  `Shot`, one slide of a walkthrough that plays its zoom and marks.
- A walkthrough is `slideshow.json` plus AVIF screenshots under `public/`, imported at build time
  (`src/walkthroughs.ts`). The guide uses the same ones. `public/slideshow.js` plays them and knows nothing about the
  blog.
- Pages are rendered once at startup. The list of posts also feeds the sitemap, the language redirects and analytics.

## Goals

- Publish, update and unpublish a post with one command, live within a few minutes.
- Both existing posts move over with the same URLs, text, pictures, animations and search metadata.
- A post cannot run code or inject markup: no `raw()` or `dangerouslySetInnerHTML` for anything from the database.
- A broken post is rejected when publishing, not discovered by a reader.

## Non-goals

A web editor, comments, tags, pagination, RSS, authors, scheduled publishing, renaming a published slug, moving the
guide or other pages to the database.

## Approaches: how a post is stored

| | How | For | Against |
|---|---|---|---|
| A. HTML in the database | Store each body as HTML, output it as is | Simplest to serve, anything is possible | Needs `raw()`; a leaked database password or a bad paste becomes script on berta.co; slideshow markup is frozen into every post and breaks when the player changes; limits and prices go stale |
| B. Markdown with blocks | Store Markdown; fenced blocks name the rich parts; the server turns it into the same JSX components | Easy to write and review; the player can change freely; no raw HTML; no new dependency (`Bun.markdown`) | A new kind of rich part needs a release (once, then every post can use it) |
| **C. JSON blocks (chosen)** | Store a tree of typed blocks | Strictest validation | More work to write by hand in every language; every new kind of rich part needs a release |
| D. TSX or MDX in the database | Compile and run it on the server | Same freedom as today | Whoever writes to the database runs code on the server. Rejected |

The worry about plain HTML is right: B and C store *what* a post shows ("step 2 of this walkthrough"), and the app
decides how it is drawn. **The owner chose C**: strict validation, nothing to parse beyond JSON, no dependence on a
Markdown parser. B was the recommendation, for easier writing.

## Design (approach C)

### Writing a post

A post is a folder in the repository:

    blog/<slug>/
        post.json         date, social picture, the names of the walkthroughs used
        en.json           title, description, blocks
        he.json
        es.json
        social.png        1200×630

Every language is required, unless `post.json` names it in `skip` (never English): the post is then not on that
language's blog, feed or sitemap, and its address there leads to the English one. The folders are edited and committed in git, which is where a post is changed;
the database holds what the site serves (changed 2026-11-28: the folders were first git-ignored). So:

- `publish` refuses a folder, or a walkthrough recording it uses, with anything uncommitted: whatever is on the site is
  also in git. Committing does not publish, and publishing needs no release or push.
- `rollback` changes only the database. Revert the folder in git too, or the next `publish` brings the newer version
  back.
- A folder uses the repository's current recordings, so publishing it again after re-recording changes its screenshots.

The format is `docs/blog-post.schema.json` (JSON Schema). The stored revision follows its root; each language file
follows `$defs/languageText`.

- **Blocks:** `heading`, `paragraph`, `list`, `table`, `shot` (one walkthrough step with its replay button),
  `slideshow` (the carousel), `animation` (a mock-up the app draws, `src/animations`), `image`, `prompt` (an example to type to an assistant), `button`.
- A paragraph that is nothing but one `code` mark is shown as a code box with a copy button (a command to run);
  `code` within a sentence or a list stays inline.
- **Text** is a string, or a list of strings and marks: `{"b": …}`, `{"code": …}`, `{"href": …, "text": …}`,
  `{"ltr": …}` (a phone number or `@berta` in Hebrew), `{"var": "free_credits"}`.
- **Variables** are a fixed list filled from `src/limits.ts` at render time, so a price change reaches old posts. A
  string is never searched for placeholders: `{{first_name}}` is just text.
- External links open in a new tab; tables scroll sideways and the first cell of a row is its header, as today.
- In a folder, `image.src`, the social picture and the walkthrough names refer to files and recordings; `publish`
  uploads them and stores their hashed names and data.

### Rendering

A zod schema in `src/blog/schema.ts` is the one definition: it validates when publishing and when loading, and the JSON
Schema file is generated from it (a test compares them). `src/blog/render.tsx` maps each block and mark to our own JSX.
There is no HTML in the data and no `raw()`: a string always shows as text.

Walkthrough captions are today trusted HTML output with `raw()`. Since they would now come from the database,
they are turned into marks when read (only `<b>` and `<code>`, anything else stays text), and `Slideshow` draws marks. The
guide uses the same component.

### Database

    blog_posts      slug (PK), published_revision (NULL = unpublished), created_at
    blog_revisions  revision_id, slug, content jsonb, created_at

`content` holds one whole version: date, social image, per language the title, description and blocks, and a copy of
the `slideshow.json` of each walkthrough used, per language. Revisions are only added, so going back is repointing
`published_revision`. No `user_id`: these are not user data.

### Pictures

- In the existing bucket under `blog/<hash>.<ext>`, served by `media.berta.co` (already allowed by the CSP), cached
  forever. The media sweeper only matches names without a folder, so it leaves them alone (a test will check).
- Blog pictures are never deleted automatically: old revisions and shared links keep working.
- A post **carries its own copy** of its walkthroughs. A new walkthrough therefore needs no release: record it with
  `walkthrough/run.ts`, publish the post. The price: after re-recording, a post shows the old pictures until it is
  published again. The guide keeps using the copies shipped with the app.
- `walkthrough/run.ts` will write each step's `id` into `slideshow.json`, so a post names a step by id rather than by
  position.

### Publishing

`bun scripts/blog.ts`, run by the owner (or Claude Code) with the credentials already in `.env`, like
`scripts/grant.ts`. It adds no public endpoint, API or MCP tool.

| Command | Does |
|---|---|
| `check <slug>` | Validates the folder: every language, the schema, that each `shot` names an existing step, that table rows are as long as the head, picture sizes and types |
| `preview <slug>` | Serves the folder locally with the real layout, nothing uploaded |
| `publish <slug>` | `check`, see that all it reads is committed, upload the pictures, add a revision, make it live |
| `unpublish <slug>` | The post answers 404 and leaves the list and sitemap |
| `pull <slug>` | Recovery: writes the live version back to a folder (move the existing one away first) |
| `history <slug>`, `rollback <slug> <revision>` | Lists and restores earlier versions |

The alternative, an editor in the admin panel, was set aside: much more to build (uploads, preview, every language in
text boxes) and a way to change the public site from a stolen session. It can be added later on the same tables.

### Serving

- `web` keeps the published posts in memory and reloads them at most once a minute. If the database is unreachable it
  serves the last copy.
- Blog pages are sent with `max-age=300` (now 3600): an update is visible within about six minutes.
- The list, post pages, sitemap, `/blog/<slug>` language redirect, `isPublicPage` (analytics) and JSON-LD read from
  that copy instead of the fixed `POSTS` list. A published post with something the running app does not know (a newer
  block) is skipped with a Discord alert; the other posts still show.

### Moving the two posts

1. Build the renderer, tables and script; write both posts as folders.
2. A temporary test compares each old and new page in every language: same text, links, headings and slides.
3. Apply the SQL migration to the live database, then publish both posts. The running app ignores them.
4. Release the version that reads from the database and delete the `.tsx` posts and their tests. `public/blog-images/`
   stays, for links already shared.

Steps 3 and 4 touch production and happen only when you say so.

### Tests and docs

Schema and renderer (every block, hostile input rejected or shown as text), publish and check failures, revisions and rollback, pages and
sitemap from the database, the sweeper keeping `blog/` objects. `CLAUDE.md` and `walkthrough/README.md` are updated,
and `/translate` learns to translate the post folders.
